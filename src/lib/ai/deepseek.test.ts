import { afterEach, describe, expect, it, vi } from "vitest";
import type { DeepSeekMessage } from "./prompts";
import {
  extractDeepSeekMetadata,
  parseDeepSeekSseContent,
  streamDeepSeekContent,
} from "./deepseek";

const messages: DeepSeekMessage[] = [
  { role: "system", content: "You are a radio DJ." },
  { role: "user", content: "Play something quiet." },
];

function chunkedBody(source: string, splitPoints: number[]) {
  const bytes = new TextEncoder().encode(source);
  const chunks: Uint8Array[] = [];
  let start = 0;

  for (const end of splitPoints) {
    chunks.push(bytes.slice(start, end));
    start = end;
  }
  chunks.push(bytes.slice(start));

  return new ReadableStream<Uint8Array>({
    pull(controller) {
      const chunk = chunks.shift();
      if (chunk) {
        controller.enqueue(chunk);
      } else {
        controller.close();
      }
    },
  });
}

async function collect(source: AsyncIterable<string>) {
  const values: string[] = [];
  for await (const value of source) {
    values.push(value);
  }
  return values;
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("parseDeepSeekSseContent", () => {
  it("emits only choices[0].delta.content across split reads", async () => {
    const fixture = [
      ": keepalive\r\n\r\n",
      'data: {"choices":[{"delta":{"reasoning_content":"private chain of thought"}}]}\r\n\r\n',
      'data: {"choices":[{"delta":{"content":"晚"}}]}\r\n\r\n',
      "data: definitely-not-json\r\n\r\n",
      'data: {"choices":[{"delta":{"content":"安。","reasoning_content":"hidden"}}]}\r\n\r\n',
      'data: {"choices":[{"delta":{"content":42}}]}\r\n\r\n',
      "data: [DONE]\r\n\r\n",
      'data: {"choices":[{"delta":{"content":"must not emit"}}]}',
    ].join("");
    const stream = chunkedBody(fixture, [1, 17, 53, 91, 149, 227]);

    await expect(collect(parseDeepSeekSseContent(stream))).resolves.toEqual([
      "晚",
      "安。",
    ]);
  });

  it("ignores an incomplete trailing SSE event", async () => {
    const stream = chunkedBody(
      'data: {"choices":[{"delta":{"content":"完整。"}}]}\n\n' +
        'data: {"choices":[{"delta":{"content":"不完整"}}]',
      [3, 11, 37],
    );

    await expect(collect(parseDeepSeekSseContent(stream))).resolves.toEqual([
      "完整。",
    ]);
  });
});

describe("streamDeepSeekContent", () => {
  it("posts the required streaming body and yields parsed content", async () => {
    vi.stubEnv("DEEPSEEK_MODEL", "deepseek-test-model");
    vi.stubEnv("DEEPSEEK_BASE_URL", "https://deepseek.example/v1/");
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        chunkedBody(
          'data: {"choices":[{"delta":{"content":"Hello."}}]}\n\n' +
            "data: [DONE]\n\n",
          [9, 31],
        ),
        { status: 200 },
      ),
    );

    await expect(
      collect(
        streamDeepSeekContent(messages, {
          apiKey: "secret-key",
          fetchImpl: fetchMock,
        }),
      ),
    ).resolves.toEqual(["Hello."]);

    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://deepseek.example/v1/chat/completions");
    expect(init?.headers).toEqual({
      Authorization: "Bearer secret-key",
      "Content-Type": "application/json",
    });
    expect(JSON.parse(String(init?.body))).toEqual({
      model: "deepseek-test-model",
      messages,
      stream: true,
      thinking: { type: "disabled" },
      max_tokens: 900,
    });
  });

  it("passes the caller signal and cancels the upstream reader on abort", async () => {
    const upstreamCancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          new TextEncoder().encode(
            'data: {"choices":[{"delta":{"content":"Before."}}]}\n\n',
          ),
        );
      },
      cancel: upstreamCancel,
    });
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(body));
    const abortController = new AbortController();
    const iterator = streamDeepSeekContent(messages, {
      apiKey: "secret-key",
      fetchImpl: fetchMock,
      signal: abortController.signal,
    });

    await expect(iterator.next()).resolves.toEqual({
      done: false,
      value: "Before.",
    });
    expect(fetchMock.mock.calls[0][1]?.signal).toBe(abortController.signal);

    abortController.abort(new Error("private abort detail"));
    const completion = await Promise.race([
      iterator.next(),
      new Promise<"timed-out">((resolve) =>
        setTimeout(() => resolve("timed-out"), 100),
      ),
    ]);

    expect(completion).toEqual({ done: true, value: undefined });
    expect(upstreamCancel).toHaveBeenCalledOnce();
    expect(JSON.stringify(completion)).not.toContain("private abort detail");
  });
});

describe("extractDeepSeekMetadata", () => {
  it("returns strictly validated metadata from a non-stream response", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      Response.json({
        choices: [
          {
            message: {
              content: JSON.stringify({
                music_intent: {
                  query: "quiet late-night soul",
                  reason: "Matches the listener's request.",
                  tags: ["soul", "quiet"],
                },
                memory_candidate: {
                  text: "The listener prefers quiet music.",
                  reason: "They directly requested it.",
                },
              }),
            },
          },
        ],
      }),
    );

    await expect(
      extractDeepSeekMetadata(messages, "Here is something quiet.", {
        apiKey: "secret-key",
        fetchImpl: fetchMock,
      }),
    ).resolves.toEqual({
      music_intent: {
        query: "quiet late-night soul",
        reason: "Matches the listener's request.",
        tags: ["soul", "quiet"],
      },
      memory_candidate: {
        text: "The listener prefers quiet music.",
        reason: "They directly requested it.",
      },
    });

    const [, init] = fetchMock.mock.calls[0];
    const body = JSON.parse(String(init?.body));
    expect(body).toMatchObject({
      model: "deepseek-v4-flash",
      stream: false,
      thinking: { type: "disabled" },
      response_format: { type: "json_object" },
      max_tokens: 350,
    });
    expect(body.messages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          role: "assistant",
          content: "Here is something quiet.",
        }),
      ]),
    );
  });

  it.each([
    { music_intent: null, memory_candidate: null },
    {
      music_intent: { query: "", reason: "reason", tags: [] },
      memory_candidate: null,
    },
    {
      music_intent: { query: "q", reason: "r", tags: ["x".repeat(51)] },
      memory_candidate: null,
    },
    {
      music_intent: { query: "q", reason: "r", tags: [] },
      memory_candidate: { text: 123, reason: "reason" },
    },
    {
      music_intent: { query: "q".repeat(201), reason: "r", tags: [] },
      memory_candidate: null,
    },
    {
      music_intent: { query: "q", reason: "r", tags: [] },
      memory_candidate: null,
      extra: true,
    },
    {
      music_intent: { query: "q", reason: "r", tags: [], extra: true },
      memory_candidate: null,
    },
    {
      music_intent: { query: "q", reason: "r", tags: [] },
      memory_candidate: { text: "memory", reason: "reason", extra: true },
    },
    {
      music_intent: { query: "q", reason: "r", tags: [] },
    },
  ])("ignores invalid metadata shape %#", async (metadata) => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      Response.json({
        choices: [{ message: { content: JSON.stringify(metadata) } }],
      }),
    );

    await expect(
      extractDeepSeekMetadata(messages, "response", {
        apiKey: "secret-key",
        fetchImpl: fetchMock,
      }),
    ).resolves.toBeNull();
  });

  it("returns null when the metadata request exceeds its configured timeout", async () => {
    let fetchSignal: AbortSignal | null = null;
    const fetchMock = vi.fn<typeof fetch>((_input, init) => {
      fetchSignal = init?.signal ?? null;
      return new Promise<Response>((_resolve, reject) => {
        fetchSignal?.addEventListener(
          "abort",
          () => reject(new DOMException("private timeout detail", "AbortError")),
          { once: true },
        );
      });
    });

    const result = await Promise.race([
      extractDeepSeekMetadata(messages, "response", {
        apiKey: "secret-key",
        fetchImpl: fetchMock,
        metadataTimeoutMs: 10,
      }),
      new Promise<"timed-out">((resolve) =>
        setTimeout(() => resolve("timed-out"), 100),
      ),
    ]);

    expect(result).toBeNull();
    expect(fetchSignal?.aborted).toBe(true);
    expect(JSON.stringify(result)).not.toContain("private timeout detail");
  });
});
