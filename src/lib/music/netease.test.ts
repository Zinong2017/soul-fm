import { afterEach, describe, expect, it, vi } from "vitest";
import { MusicProviderError } from "./provider";
import { NeteaseMusicProvider } from "./netease";

async function expectMusicUnavailable(promise: Promise<unknown>) {
  try {
    await promise;
    throw new Error("Expected music provider request to fail");
  } catch (error) {
    expect(error).toBeInstanceOf(MusicProviderError);
    expect(error).toMatchObject({ code: "music_unavailable" });
  }
}

function validSearchResponse() {
  return Response.json({
    result: {
      songs: [
        {
          id: 101,
          name: "First Song",
          ar: [{ name: "First Artist" }, { name: "Ignored Artist" }],
          al: { picUrl: "https://img.example/101.jpg" },
        },
        {
          id: "song/102",
          name: "Second Song",
          ar: [{ name: "Second Artist" }],
          al: {},
        },
      ],
    },
  });
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("NeteaseMusicProvider", () => {
  it("maps valid search results and joins audio URLs by song id", async () => {
    vi.useFakeTimers();
    vi.stubEnv("NETEASE_API_BASE_URL", "https://netease.example/");
    const songs = Array.from({ length: 6 }, (_, index) => ({
      id: index + 1,
      name: `Song ${index + 1}`,
      ar: [{ name: `Artist ${index + 1}` }, { name: "Other" }],
      al: index === 1 ? {} : { picUrl: `https://img.example/${index + 1}.jpg` },
    }));
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ result: { songs } }))
      .mockResolvedValueOnce(
        Response.json({
          data: [
            { id: 3, url: "https://audio.example/3.mp3" },
            { id: 1, url: "https://audio.example/1.mp3" },
            { id: 5, url: "https://audio.example/5.mp3" },
            { id: 2, url: "https://audio.example/2.mp3" },
            { id: 4, url: "https://audio.example/4.mp3" },
          ],
        }),
      );
    vi.stubGlobal("fetch", fetchMock);

    const tracks = await new NeteaseMusicProvider().searchTracks("neo soul");

    expect(tracks).toHaveLength(5);
    expect(tracks[0]).toEqual({
      id: "1",
      name: "Song 1",
      artist: "Artist 1",
      coverUrl: "https://img.example/1.jpg",
      audioUrl: "https://audio.example/1.mp3",
      externalUrl: "https://music.163.com/#/song?id=1",
    });
    expect(tracks[1]).toMatchObject({
      id: "2",
      artist: "Artist 2",
      coverUrl: "",
      audioUrl: "https://audio.example/2.mp3",
    });

    const searchUrl = new URL(String(fetchMock.mock.calls[0][0]));
    expect(searchUrl.origin).toBe("https://netease.example");
    expect(searchUrl.pathname).toBe("/cloudsearch");
    expect(searchUrl.searchParams.get("keywords")).toBe("neo soul");
    expect(searchUrl.searchParams.get("limit")).toBe("5");

    const audioUrl = new URL(String(fetchMock.mock.calls[1][0]));
    expect(audioUrl.pathname).toBe("/song/url/v1");
    expect(audioUrl.searchParams.get("id")).toBe("1,2,3,4,5");
    expect(audioUrl.searchParams.get("level")).toBe("standard");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("preserves a base URL pathname prefix for both endpoints", async () => {
    vi.stubEnv("NETEASE_API_BASE_URL", "https://host.example/api/");
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(validSearchResponse())
      .mockResolvedValueOnce(Response.json({ data: [] }));
    vi.stubGlobal("fetch", fetchMock);

    await new NeteaseMusicProvider().searchTracks("prefix");

    expect(new URL(String(fetchMock.mock.calls[0][0])).pathname).toBe(
      "/api/cloudsearch",
    );
    expect(new URL(String(fetchMock.mock.calls[1][0])).pathname).toBe(
      "/api/song/url/v1",
    );
  });

  it("uses the default base URL and returns null for missing or blocked audio", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(validSearchResponse())
      .mockResolvedValueOnce(
        Response.json({
          data: [
            { id: "song/102", url: null, code: 404 },
            { id: 101, url: "" },
          ],
        }),
      );
    vi.stubGlobal("fetch", fetchMock);

    const tracks = await new NeteaseMusicProvider().searchTracks("quiet");

    expect(
      String(fetchMock.mock.calls[0][0]).startsWith(
        "http://localhost:3000/cloudsearch?",
      ),
    ).toBe(true);
    expect(tracks).toEqual([
      {
        id: "101",
        name: "First Song",
        artist: "First Artist",
        coverUrl: "https://img.example/101.jpg",
        audioUrl: null,
        externalUrl: "https://music.163.com/#/song?id=101",
      },
      {
        id: "song/102",
        name: "Second Song",
        artist: "Second Artist",
        coverUrl: "",
        audioUrl: null,
        externalUrl: "https://music.163.com/#/song?id=song%2F102",
      },
    ]);
  });

  it("skips malformed songs while allowing a missing album cover", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json({
          result: {
            songs: [
              null,
              { id: 1, name: "", ar: [{ name: "Artist" }], al: {} },
              { id: 2, name: "No Artist", ar: [], al: {} },
              { id: Number.NaN, name: "Bad Id", ar: [{ name: "Artist" }] },
              {
                id: "valid",
                name: "Valid Song",
                ar: [{ name: "Valid Artist" }],
              },
            ],
          },
        }),
      )
      .mockResolvedValueOnce(
        Response.json({ data: [{ id: "valid", url: null }] }),
      );
    vi.stubGlobal("fetch", fetchMock);

    const tracks = await new NeteaseMusicProvider().searchTracks("valid");

    expect(tracks).toEqual([
      {
        id: "valid",
        name: "Valid Song",
        artist: "Valid Artist",
        coverUrl: "",
        audioUrl: null,
        externalUrl: "https://music.163.com/#/song?id=valid",
      },
    ]);
  });

  it.each([
    {
      name: "network failure",
      response: () => Promise.reject(new Error("private network detail")),
    },
    {
      name: "malformed JSON",
      response: () =>
        Promise.resolve(
          new Response("{not-json", {
            headers: { "Content-Type": "application/json" },
          }),
        ),
    },
    {
      name: "malformed payload",
      response: () => Promise.resolve(Response.json({ result: { songs: null } })),
    },
    {
      name: "non-ok response",
      response: () =>
        Promise.resolve(new Response("private upstream detail", { status: 502 })),
    },
  ])("normalizes $name to music_unavailable", async ({ response }) => {
    vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockImplementation(response));

    await expectMusicUnavailable(
      new NeteaseMusicProvider().searchTracks("unavailable"),
    );
  });

  it("normalizes a non-ok audio URL response to music_unavailable", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(validSearchResponse())
        .mockResolvedValueOnce(new Response(null, { status: 503 })),
    );

    await expectMusicUnavailable(
      new NeteaseMusicProvider().searchTracks("unavailable"),
    );
  });

  it("aborts after six seconds and returns music_unavailable", async () => {
    vi.useFakeTimers();
    let fetchSignal: AbortSignal | undefined;
    const fetchMock = vi.fn<typeof fetch>((_input, init) => {
      fetchSignal = init?.signal ?? undefined;
      return new Promise((_resolve, reject) => {
        fetchSignal?.addEventListener(
          "abort",
          () => reject(fetchSignal?.reason ?? new Error("aborted")),
          { once: true },
        );
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = expectMusicUnavailable(
      new NeteaseMusicProvider().searchTracks("timeout"),
    );
    await vi.advanceTimersByTimeAsync(6_000);

    await result;
    expect(fetchSignal?.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("preserves a pre-aborted caller signal", async () => {
    vi.useFakeTimers();
    const caller = new AbortController();
    const reason = new DOMException("caller stopped", "AbortError");
    const fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", fetchMock);
    caller.abort(reason);

    await expect(
      new NeteaseMusicProvider().searchTracks("pre-aborted", caller.signal),
    ).rejects.toBe(reason);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("preserves a caller abort during the request", async () => {
    const caller = new AbortController();
    const reason = new DOMException("caller stopped", "AbortError");
    let fetchSignal: AbortSignal | undefined;
    const fetchMock = vi.fn<typeof fetch>((_input, init) => {
      fetchSignal = init?.signal ?? undefined;
      return new Promise((_resolve, reject) => {
        fetchSignal?.addEventListener(
          "abort",
          () => reject(fetchSignal?.reason ?? new Error("aborted")),
          { once: true },
        );
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = new NeteaseMusicProvider().searchTracks(
      "caller abort",
      caller.signal,
    );
    const rejection = expect(result).rejects.toBe(reason);
    caller.abort(reason);

    await rejection;
    expect(fetchSignal).not.toBe(caller.signal);
    expect(fetchSignal?.aborted).toBe(true);
  });
});
