import { buildRadioMessages } from "@/lib/ai/prompts";
import {
  extractDeepSeekMetadata,
  streamDeepSeekContent,
} from "@/lib/ai/deepseek";
import { validateRadioRequest } from "@/lib/ai/validation";
import type { RadioStreamEvent } from "@/lib/radio/types";

export const runtime = "nodejs";

const RESPONSE_HEADERS = {
  "Content-Type": "application/x-ndjson",
  "Cache-Control": "no-store",
};

function encodeEvent(event: RadioStreamEvent) {
  return new TextEncoder().encode(`${JSON.stringify(event)}\n`);
}

function eventResponse(event: RadioStreamEvent, status = 200): Response {
  return new Response(encodeEvent(event), {
    status,
    headers: RESPONSE_HEADERS,
  });
}

function takeCompleteSegments(buffer: string): {
  segments: string[];
  remainder: string;
} {
  const segments: string[] = [];
  let remainder = buffer;
  let punctuationIndex = remainder.search(/[。！？.!?]/);

  while (punctuationIndex >= 0) {
    const segment = remainder.slice(0, punctuationIndex + 1).trim();
    if (segment) {
      segments.push(segment);
    }
    remainder = remainder.slice(punctuationIndex + 1);
    punctuationIndex = remainder.search(/[。！？.!?]/);
  }

  return { segments, remainder };
}

export async function POST(request: Request): Promise<Response> {
  const apiKey = process.env.DEEPSEEK_API_KEY;
  if (!apiKey) {
    return eventResponse(
      {
        type: "error",
        code: "missing_configuration",
        message: "DeepSeek API key is not configured.",
      },
      500,
    );
  }

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return eventResponse(
      {
        type: "error",
        code: "invalid_request",
        message: "Request body must be valid JSON.",
      },
      400,
    );
  }

  const validation = validateRadioRequest(payload);
  if (!validation.ok) {
    return eventResponse(
      {
        type: "error",
        code: validation.code,
        message: validation.message,
      },
      400,
    );
  }

  const messages = buildRadioMessages(validation.value);
  const abortController = new AbortController();
  let canceled = false;
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      let fullResponse = "";
      let segmentBuffer = "";

      const emit = (event: RadioStreamEvent) => {
        if (!canceled) {
          controller.enqueue(encodeEvent(event));
        }
      };

      try {
        for await (const delta of streamDeepSeekContent(messages, {
          apiKey,
          signal: abortController.signal,
        })) {
          fullResponse += delta;
          segmentBuffer += delta;
          emit({ type: "text_delta", delta });

          const completed = takeCompleteSegments(segmentBuffer);
          segmentBuffer = completed.remainder;
          for (const segment of completed.segments) {
            emit({ type: "segment_end", text: segment });
          }
        }

        if (canceled) {
          return;
        }

        const remainder = segmentBuffer.trim();
        if (remainder) {
          emit({ type: "segment_end", text: remainder });
        }

        const metadata = await extractDeepSeekMetadata(
          messages,
          fullResponse,
          { apiKey, signal: abortController.signal },
        );
        if (metadata) {
          emit({ type: "music_intent", value: metadata.music_intent });
          if (metadata.memory_candidate) {
            emit({
              type: "memory_candidate",
              value: metadata.memory_candidate,
            });
          }
        }

        emit({ type: "done" });
      } catch {
        if (!canceled) {
          emit({
            type: "error",
            code: "upstream_error",
            message: "The radio service is temporarily unavailable.",
          });
        }
      } finally {
        if (!canceled) {
          controller.close();
        }
      }
    },
    cancel() {
      canceled = true;
      abortController.abort();
    },
  });

  return new Response(body, { headers: RESPONSE_HEADERS });
}
