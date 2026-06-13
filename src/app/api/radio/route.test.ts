import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS } from "@/lib/radio/defaults";
import type { RadioStreamEvent } from "@/lib/radio/types";
import { POST, runtime } from "./route";

function validPayload() {
  return {
    program: {
      id: "late-night",
      title: "Late Night",
      startHour: 22,
      endHour: 6,
      tone: "Quiet",
    },
    settings: {
      ...DEFAULT_SETTINGS,
      musicGenres: [...DEFAULT_SETTINGS.musicGenres],
      musicLanguages: [...DEFAULT_SETTINGS.musicLanguages],
      blockedGenres: [...DEFAULT_SETTINGS.blockedGenres],
      schedule: DEFAULT_SETTINGS.schedule.map((slot) => ({ ...slot })),
    },
    memories: [],
    messages: [{ id: "message-1", role: "user", content: "晚安" }],
  };
}

function request(body: unknown) {
  return new Request("http://localhost/api/radio", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function sseResponse(parts: string[]) {
  const encoder = new TextEncoder();
  const chunks = [...parts];
  return new Response(
    new ReadableStream<Uint8Array>({
      pull(controller) {
        const chunk = chunks.shift();
        if (chunk === undefined) {
          controller.close();
        } else {
          controller.enqueue(encoder.encode(chunk));
        }
      },
    }),
  );
}

async function readEvents(response: Response): Promise<RadioStreamEvent[]> {
  const text = await response.text();
  return text
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as RadioStreamEvent);
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("POST /api/radio", () => {
  it("uses the Node.js runtime", () => {
    expect(runtime).toBe("nodejs");
  });

  it("returns an NDJSON missing_configuration error without an API key", async () => {
    vi.stubEnv("DEEPSEEK_API_KEY", "");
    const fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", fetchMock);

    const response = await POST(request(validPayload()));
    const events = await readEvents(response);

    expect(response.headers.get("Content-Type")).toBe("application/x-ndjson");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(events).toEqual([
      {
        type: "error",
        code: "missing_configuration",
        message: "DeepSeek API key is not configured.",
      },
    ]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    {
      name: "malformed JSON",
      input: new Request("http://localhost/api/radio", {
        method: "POST",
        body: "{not-json",
      }),
    },
    { name: "invalid payload", input: request({ messages: [] }) },
  ])("returns HTTP 400 for $name", async ({ input }) => {
    vi.stubEnv("DEEPSEEK_API_KEY", "secret-key");

    const response = await POST(input);
    const events = await readEvents(response);

    expect(response.status).toBe(400);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ type: "error", code: "invalid_request" });
  });

  it("streams deltas, sentence segments, bounded metadata, and done", async () => {
    vi.stubEnv("DEEPSEEK_API_KEY", "secret-key");
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        sseResponse([
          'data: {"choices":[{"delta":{"reasoning_content":"hidden"}}]}\n\n',
          'data: {"choices":[{"delta":{"content":"晚安。"}}]}\n\n',
          'data: {"choices":[{"delta":{"content":"Take it slow! "}}]}\n\n',
          'data: {"choices":[{"delta":{"content":"还有一点"}}]}\n\n',
          "data: [DONE]\n\n",
        ]),
      )
      .mockResolvedValueOnce(
        Response.json({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  music_intent: {
                    query: "late-night soul",
                    reason: "Fits the quiet mood.",
                    tags: ["soul", "night"],
                  },
                  memory_candidate: {
                    text: "The listener likes quiet late-night music.",
                    reason: "They asked for a quiet selection.",
                  },
                }),
              },
            },
          ],
        }),
      );
    vi.stubGlobal("fetch", fetchMock);

    const response = await POST(request(validPayload()));
    const events = await readEvents(response);

    expect(events).toEqual([
      { type: "text_delta", delta: "晚安。" },
      { type: "segment_end", text: "晚安。" },
      { type: "text_delta", delta: "Take it slow! " },
      { type: "segment_end", text: "Take it slow!" },
      { type: "text_delta", delta: "还有一点" },
      { type: "segment_end", text: "还有一点" },
      {
        type: "music_intent",
        value: {
          query: "late-night soul",
          reason: "Fits the quiet mood.",
          tags: ["soul", "night"],
        },
      },
      {
        type: "memory_candidate",
        value: {
          text: "The listener likes quiet late-night music.",
          reason: "They asked for a quiet selection.",
        },
      },
      { type: "done" },
    ]);
    expect(JSON.stringify(events)).not.toContain("hidden");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const metadataBody = JSON.parse(
      String(fetchMock.mock.calls[1][1]?.body),
    );
    expect(metadataBody.messages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          role: "assistant",
          content: "晚安。Take it slow! 还有一点",
        }),
      ]),
    );
  });

  it("recovers from metadata failure and still emits done", async () => {
    vi.stubEnv("DEEPSEEK_API_KEY", "secret-key");
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        sseResponse([
          'data: {"choices":[{"delta":{"content":"Still here."}}]}\n\n',
          "data: [DONE]\n\n",
        ]),
      )
      .mockRejectedValueOnce(new Error("metadata-private-detail"));
    vi.stubGlobal("fetch", fetchMock);

    const response = await POST(request(validPayload()));
    const events = await readEvents(response);

    expect(events).toEqual([
      { type: "text_delta", delta: "Still here." },
      { type: "segment_end", text: "Still here." },
      { type: "done" },
    ]);
    expect(JSON.stringify(events)).not.toContain("metadata-private-detail");
  });

  it.each([
    {
      name: "non-ok upstream response",
      response: () =>
        new Response("upstream-private-body", {
          status: 401,
          statusText: "secret-key",
        }),
    },
    {
      name: "missing upstream body",
      response: () => new Response(null, { status: 200 }),
    },
  ])("sanitizes $name", async ({ response: createResponse }) => {
    vi.stubEnv("DEEPSEEK_API_KEY", "secret-key");
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockResolvedValue(createResponse()),
    );

    const response = await POST(request(validPayload()));
    const text = await response.text();

    expect(text).toBe(
      JSON.stringify({
        type: "error",
        code: "upstream_error",
        message: "The radio service is temporarily unavailable.",
      }) + "\n",
    );
    expect(text).not.toContain("upstream-private-body");
    expect(text).not.toContain("secret-key");
  });

  it("sanitizes network and stream reader errors", async () => {
    vi.stubEnv("DEEPSEEK_API_KEY", "secret-key");
    const networkFetch = vi
      .fn<typeof fetch>()
      .mockRejectedValue(new Error("network-private-detail"));
    vi.stubGlobal("fetch", networkFetch);

    const networkResponse = await POST(request(validPayload()));
    const networkText = await networkResponse.text();
    expect(networkText).toContain('"code":"upstream_error"');
    expect(networkText).not.toContain("network-private-detail");

    const encoder = new TextEncoder();
    let reads = 0;
    const failingStream = new ReadableStream<Uint8Array>({
      pull(controller) {
        reads += 1;
        if (reads === 1) {
          controller.enqueue(
            encoder.encode(
              'data: {"choices":[{"delta":{"content":"Before."}}]}\n\n',
            ),
          );
        } else {
          controller.error(new Error("reader-private-detail"));
        }
      },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockResolvedValue(new Response(failingStream)),
    );

    const streamResponse = await POST(request(validPayload()));
    const streamText = await streamResponse.text();
    expect(streamText).toContain('"delta":"Before."');
    expect(streamText).toContain('"code":"upstream_error"');
    expect(streamText).not.toContain("reader-private-detail");
  });

  it("aborts the shared upstream signal when the response stream is canceled", async () => {
    vi.stubEnv("DEEPSEEK_API_KEY", "secret-key");
    const upstreamCancel = vi.fn();
    let fetchSignal: AbortSignal | null = null;
    const upstreamBody = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          new TextEncoder().encode(
            'data: {"choices":[{"delta":{"content":"Before."}}]}\n\n',
          ),
        );
      },
      cancel: upstreamCancel,
    });
    const fetchMock = vi.fn<typeof fetch>((_input, init) => {
      fetchSignal = init?.signal ?? null;
      return Promise.resolve(new Response(upstreamBody));
    });
    vi.stubGlobal("fetch", fetchMock);

    const response = await POST(request(validPayload()));
    const reader = response.body?.getReader();
    expect(reader).toBeDefined();
    const firstRead = await reader!.read();
    expect(new TextDecoder().decode(firstRead.value)).toContain(
      '"type":"text_delta"',
    );
    expect(fetchSignal).not.toBeNull();

    await reader!.cancel("private client cancellation");
    await vi.waitFor(() => {
      expect(fetchSignal?.aborted).toBe(true);
      expect(upstreamCancel).toHaveBeenCalledOnce();
    });
  });
});
