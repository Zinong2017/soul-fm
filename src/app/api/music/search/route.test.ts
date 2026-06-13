import { afterEach, describe, expect, it, vi } from "vitest";
import type { Track } from "@/lib/radio/types";
import { MusicProviderError } from "@/lib/music/provider";

const { searchTracksMock } = vi.hoisted(() => ({
  searchTracksMock: vi.fn(),
}));

vi.mock("@/lib/music/netease", () => ({
  neteaseMusicProvider: { searchTracks: searchTracksMock },
}));

import { GET, runtime } from "./route";

const RECOVERABLE_BODY = {
  tracks: [],
  status: "music_unavailable",
  message: "音乐服务暂时不可用，可以继续与 DJ 对话。",
};

function request(query = "", signal?: AbortSignal) {
  return new Request(`http://localhost/api/music/search${query}`, { signal });
}

afterEach(() => {
  searchTracksMock.mockReset();
  vi.restoreAllMocks();
});

describe("GET /api/music/search", () => {
  it("uses the Node.js runtime", () => {
    expect(runtime).toBe("nodejs");
  });

  it("returns the exact success body with no-store JSON", async () => {
    const tracks: Track[] = [
      {
        id: "1",
        name: "Song",
        artist: "Artist",
        coverUrl: "https://img.example/1.jpg",
        audioUrl: "https://audio.example/1.mp3",
        externalUrl: "https://music.163.com/#/song?id=1",
      },
    ];
    searchTracksMock.mockResolvedValue(tracks);

    const response = await GET(request("?q=soul"));

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("Content-Type")).toContain("application/json");
    expect(await response.json()).toEqual({ tracks, status: "ok" });
  });

  it("trims and caps the query at 120 characters", async () => {
    searchTracksMock.mockResolvedValue([]);
    const longQuery = `  ${"音".repeat(130)}  `;

    await GET(request(`?q=${encodeURIComponent(longQuery)}`));

    expect(searchTracksMock).toHaveBeenCalledOnce();
    expect(searchTracksMock).toHaveBeenCalledWith(
      "音".repeat(120),
      expect.any(AbortSignal),
    );
  });

  it.each(["", "?q=", "?q=%20%20%20"])(
    "rejects an empty query with HTTP 400: %s",
    async (query) => {
      const response = await GET(request(query));

      expect(response.status).toBe(400);
      expect(response.headers.get("Cache-Control")).toBe("no-store");
      expect(await response.json()).toMatchObject({
        tracks: [],
        status: "invalid_request",
      });
      expect(searchTracksMock).not.toHaveBeenCalled();
    },
  );

  it.each([
    new MusicProviderError(),
    new Error("private upstream detail"),
  ])("returns the exact recoverable body for any provider failure", async (error) => {
    searchTracksMock.mockRejectedValue(error);

    const response = await GET(request("?q=soul"));
    const body = await response.json();

    expect(response.status).toBe(503);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(body).toEqual(RECOVERABLE_BODY);
    expect(JSON.stringify(body)).not.toContain("private upstream detail");
  });

  it("returns the exact aborted body when the request is cancelled", async () => {
    const caller = new AbortController();
    const reason = new DOMException("private cancellation detail", "AbortError");
    const cancelledRequest = request("?q=soul", caller.signal);
    searchTracksMock.mockRejectedValue(reason);
    caller.abort(reason);

    const response = await GET(cancelledRequest);
    const body = await response.json();

    expect(searchTracksMock).toHaveBeenCalledWith(
      "soul",
      cancelledRequest.signal,
    );
    expect(response.status).toBe(499);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(body).toEqual({ tracks: [], status: "aborted" });
    expect(JSON.stringify(body)).not.toContain("private cancellation detail");
  });
});
