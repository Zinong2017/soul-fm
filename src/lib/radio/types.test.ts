import { describe, expect, it } from "vitest";
import type {
  MemoryCandidate,
  MusicIntent,
  RadioStreamEvent,
} from "./types";

const musicIntent: MusicIntent = {
  query: "late-night soul",
  reason: "Matches the current program",
  tags: ["soul", "night"],
};

const memoryCandidate: MemoryCandidate = {
  text: "The listener prefers quiet music at night.",
  reason: "The listener stated this preference directly.",
};

const events = [
  { type: "text_delta", delta: "晚安" },
  { type: "segment_end", text: "晚安，今晚慢一点。" },
  { type: "music_intent", value: musicIntent },
  { type: "memory_candidate", value: memoryCandidate },
  { type: "done" },
  { type: "error", code: "STREAM_FAILED", message: "Stream failed" },
] satisfies RadioStreamEvent[];

function assertNever(value: never): never {
  throw new Error(`Unhandled radio stream event: ${JSON.stringify(value)}`);
}

function assertEventPayload(event: RadioStreamEvent) {
  switch (event.type) {
    case "text_delta":
      expect(event.delta).toBe("晚安");
      return;
    case "segment_end":
      expect(event.text).toBe("晚安，今晚慢一点。");
      return;
    case "music_intent":
      expect(event.value.query).toBe("late-night soul");
      expect(event.value.reason).toBe("Matches the current program");
      expect(event.value.tags).toEqual(["soul", "night"]);
      return;
    case "memory_candidate":
      expect(event.value.text).toBe(
        "The listener prefers quiet music at night.",
      );
      expect(event.value.reason).toBe(
        "The listener stated this preference directly.",
      );
      return;
    case "done":
      expect(Object.keys(event)).toEqual(["type"]);
      return;
    case "error":
      expect(event.code).toBe("STREAM_FAILED");
      expect(event.message).toBe("Stream failed");
      return;
    default:
      return assertNever(event);
  }
}

describe("RadioStreamEvent", () => {
  it("defines every event discriminant in order", () => {
    expect(events.map((event) => event.type)).toEqual([
      "text_delta",
      "segment_end",
      "music_intent",
      "memory_candidate",
      "done",
      "error",
    ]);
  });

  it("exhaustively narrows every event and exposes its payload", () => {
    events.forEach(assertEventPayload);
  });
});
