import type { MemoryCandidate, MusicIntent } from "../radio/types";
import type { DeepSeekMessage } from "./prompts";

const DEFAULT_BASE_URL = "https://api.deepseek.com";
const DEFAULT_MODEL = "deepseek-v4-flash";
const MAX_METADATA_JSON_LENGTH = 10_000;
const MAX_MUSIC_QUERY_LENGTH = 200;
const MAX_METADATA_REASON_LENGTH = 500;
const MAX_MUSIC_TAGS = 10;
const MAX_MUSIC_TAG_LENGTH = 50;
const MAX_MEMORY_TEXT_LENGTH = 500;
const DEFAULT_METADATA_TIMEOUT_MS = 8_000;

export interface DeepSeekOptions {
  apiKey: string;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  metadataTimeoutMs?: number;
}

export interface DeepSeekMetadata {
  music_intent: MusicIntent;
  memory_candidate: MemoryCandidate | null;
}

function getEndpoint(): string {
  const baseUrl = process.env.DEEPSEEK_BASE_URL || DEFAULT_BASE_URL;
  return `${baseUrl.replace(/\/$/, "")}/chat/completions`;
}

function getModel(): string {
  return process.env.DEEPSEEK_MODEL || DEFAULT_MODEL;
}

function requestHeaders(apiKey: string) {
  return {
    Authorization: `Bearer ${apiKey}`,
    "Content-Type": "application/json",
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExactKeys(
  value: Record<string, unknown>,
  expectedKeys: readonly string[],
): boolean {
  const actualKeys = Object.keys(value);
  return (
    actualKeys.length === expectedKeys.length &&
    expectedKeys.every((key) => Object.hasOwn(value, key))
  );
}

function isBoundedString(
  value: unknown,
  maximum: number,
): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= maximum;
}

function parseContentEvent(event: string): string | "done" | null {
  const data = event
    .split(/\r?\n/)
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice(5).trimStart())
    .join("\n")
    .trim();

  if (!data) {
    return null;
  }
  if (data === "[DONE]") {
    return "done";
  }

  try {
    const payload: unknown = JSON.parse(data);
    if (!isRecord(payload) || !Array.isArray(payload.choices)) {
      return null;
    }

    const firstChoice = payload.choices[0];
    if (!isRecord(firstChoice) || !isRecord(firstChoice.delta)) {
      return null;
    }

    return typeof firstChoice.delta.content === "string"
      ? firstChoice.delta.content
      : null;
  } catch {
    return null;
  }
}

export async function* parseDeepSeekSseContent(
  stream: ReadableStream<Uint8Array>,
  signal?: AbortSignal,
): AsyncGenerator<string> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let aborted = signal?.aborted ?? false;
  const abortReader = () => {
    aborted = true;
    void reader.cancel().catch(() => undefined);
  };

  if (signal?.aborted) {
    abortReader();
  } else {
    signal?.addEventListener("abort", abortReader, { once: true });
  }

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }

      buffer += decoder.decode(value, { stream: true });
      let boundary = buffer.search(/\r?\n\r?\n/);

      while (boundary >= 0) {
        const event = buffer.slice(0, boundary);
        const separator = buffer.slice(boundary).match(/^\r?\n\r?\n/)?.[0] ?? "\n\n";
        buffer = buffer.slice(boundary + separator.length);

        const content = parseContentEvent(event);
        if (content === "done") {
          return;
        }
        if (content !== null) {
          yield content;
        }

        boundary = buffer.search(/\r?\n\r?\n/);
      }
    }
  } catch (error) {
    if (!aborted) {
      throw error;
    }
  } finally {
    signal?.removeEventListener("abort", abortReader);
    try {
      await reader.cancel();
    } catch {
      // Cancellation errors are not user-facing stream content.
    }
    reader.releaseLock();
  }
}

export async function* streamDeepSeekContent(
  messages: DeepSeekMessage[],
  options: DeepSeekOptions,
): AsyncGenerator<string> {
  const fetchImpl = options.fetchImpl ?? fetch;
  let response: Response;

  try {
    response = await fetchImpl(getEndpoint(), {
      method: "POST",
      headers: requestHeaders(options.apiKey),
      signal: options.signal,
      body: JSON.stringify({
        model: getModel(),
        messages,
        stream: true,
        thinking: { type: "disabled" },
        max_tokens: 900,
      }),
    });
  } catch {
    throw new Error("DeepSeek upstream request failed.");
  }

  if (!response.ok || !response.body) {
    throw new Error("DeepSeek upstream request failed.");
  }

  try {
    yield* parseDeepSeekSseContent(response.body, options.signal);
  } catch {
    throw new Error("DeepSeek upstream stream failed.");
  }
}

function createMetadataAbort(
  callerSignal: AbortSignal | undefined,
  timeoutMs: number,
) {
  const controller = new AbortController();
  const abortFromCaller = () => controller.abort();

  if (callerSignal?.aborted) {
    controller.abort();
  } else {
    callerSignal?.addEventListener("abort", abortFromCaller, { once: true });
  }

  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return {
    signal: controller.signal,
    cleanup() {
      clearTimeout(timer);
      callerSignal?.removeEventListener("abort", abortFromCaller);
    },
  };
}

function waitForAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    return Promise.reject(new DOMException("Aborted", "AbortError"));
  }

  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new DOMException("Aborted", "AbortError"));
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(resolve, reject).finally(() => {
      signal.removeEventListener("abort", onAbort);
    });
  });
}

function parseMusicIntent(value: unknown): MusicIntent | null {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, ["query", "reason", "tags"]) ||
    !isBoundedString(value.query, MAX_MUSIC_QUERY_LENGTH) ||
    !isBoundedString(value.reason, MAX_METADATA_REASON_LENGTH) ||
    !Array.isArray(value.tags) ||
    value.tags.length > MAX_MUSIC_TAGS ||
    !value.tags.every((tag) => isBoundedString(tag, MAX_MUSIC_TAG_LENGTH))
  ) {
    return null;
  }

  return {
    query: value.query,
    reason: value.reason,
    tags: value.tags,
  };
}

function parseMemoryCandidate(value: unknown): MemoryCandidate | null | false {
  if (value === null) {
    return null;
  }
  if (
    !isRecord(value) ||
    !hasExactKeys(value, ["text", "reason"]) ||
    !isBoundedString(value.text, MAX_MEMORY_TEXT_LENGTH) ||
    !isBoundedString(value.reason, MAX_METADATA_REASON_LENGTH)
  ) {
    return false;
  }

  return { text: value.text, reason: value.reason };
}

function parseMetadata(value: unknown): DeepSeekMetadata | null {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, ["music_intent", "memory_candidate"])
  ) {
    return null;
  }

  const musicIntent = parseMusicIntent(value.music_intent);
  const memoryCandidate = parseMemoryCandidate(value.memory_candidate);
  if (!musicIntent || memoryCandidate === false) {
    return null;
  }

  return {
    music_intent: musicIntent,
    memory_candidate: memoryCandidate,
  };
}

function metadataMessages(
  messages: DeepSeekMessage[],
  assistantResponse: string,
): DeepSeekMessage[] {
  return [
    ...messages,
    { role: "assistant", content: assistantResponse },
    {
      role: "user",
      content: [
        "Return JSON metadata for the assistant response.",
        "Required shape:",
        '{"music_intent":{"query":"...","reason":"...","tags":["..."]},"memory_candidate":null}',
        "memory_candidate may instead be an object with string text and reason.",
      ].join("\n"),
    },
  ];
}

export async function extractDeepSeekMetadata(
  messages: DeepSeekMessage[],
  assistantResponse: string,
  options: DeepSeekOptions,
): Promise<DeepSeekMetadata | null> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const boundedAbort = createMetadataAbort(
    options.signal,
    options.metadataTimeoutMs ?? DEFAULT_METADATA_TIMEOUT_MS,
  );

  try {
    const response = await waitForAbort(
      fetchImpl(getEndpoint(), {
        method: "POST",
        headers: requestHeaders(options.apiKey),
        signal: boundedAbort.signal,
        body: JSON.stringify({
          model: getModel(),
          messages: metadataMessages(messages, assistantResponse),
          stream: false,
          thinking: { type: "disabled" },
          response_format: { type: "json_object" },
          max_tokens: 350,
        }),
      }),
      boundedAbort.signal,
    );

    if (!response.ok) {
      return null;
    }

    const payload: unknown = await response.json();
    if (!isRecord(payload) || !Array.isArray(payload.choices)) {
      return null;
    }

    const firstChoice = payload.choices[0];
    if (!isRecord(firstChoice) || !isRecord(firstChoice.message)) {
      return null;
    }

    const content = firstChoice.message.content;
    if (
      typeof content !== "string" ||
      content.length === 0 ||
      content.length > MAX_METADATA_JSON_LENGTH
    ) {
      return null;
    }

    return parseMetadata(JSON.parse(content));
  } catch {
    return null;
  } finally {
    boundedAbort.cleanup();
  }
}
