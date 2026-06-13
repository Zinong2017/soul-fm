import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "../radio/defaults";
import type { RadioSettings } from "../radio/types";
import {
  validateRadioRequest,
  type RadioRequest,
  type ValidationResult,
} from "./validation";

function createSettings(overrides: Partial<RadioSettings> = {}): RadioSettings {
  return {
    ...DEFAULT_SETTINGS,
    musicGenres: [...DEFAULT_SETTINGS.musicGenres],
    musicLanguages: [...DEFAULT_SETTINGS.musicLanguages],
    blockedGenres: [...DEFAULT_SETTINGS.blockedGenres],
    schedule: DEFAULT_SETTINGS.schedule.map((slot) => ({ ...slot })),
    ...overrides,
  };
}

function createValidRequest(): RadioRequest {
  return {
    program: {
      id: "late-night",
      title: "深夜留声",
      startHour: 22,
      endHour: 6,
      tone: "安静克制",
    },
    settings: createSettings({ personaPrompt: "温暖、克制、简短。" }),
    memories: [
      {
        id: "memory-1",
        text: "用户喜欢夜间听灵魂乐。",
        createdAt: "2026-06-13T08:00:00.000Z",
      },
    ],
    messages: [
      { id: "message-1", role: "user", content: "晚上好。" },
      { id: "message-2", role: "assistant", content: "晚上好。" },
    ],
  };
}

function expectInvalid(value: unknown) {
  const result = validateRadioRequest(value);

  expect(result.ok).toBe(false);
  if (!result.ok) {
    expect(result.code).toBe("invalid_request");
    expect(result.message.length).toBeGreaterThan(0);
  }
}

describe("validateRadioRequest", () => {
  it("accepts a valid request with the exact success result shape", () => {
    const request = createValidRequest();
    const result: ValidationResult = validateRadioRequest(request);

    expect(result).toEqual({ ok: true, value: request });
  });

  it("rejects more than 12 conversation messages", () => {
    const request = createValidRequest();
    request.messages = Array.from({ length: 13 }, (_, index) => ({
      id: `message-${index}`,
      role: index % 2 === 0 ? "user" : "assistant",
      content: `content-${index}`,
    }));

    expectInvalid(request);
  });

  it("rejects a persona longer than 2000 characters", () => {
    const request = createValidRequest();
    request.settings.personaPrompt = "人".repeat(2001);

    expectInvalid(request);
  });

  it("rejects any conversation message longer than 4000 characters", () => {
    const request = createValidRequest();
    request.messages[0].content = "话".repeat(4001);

    expectInvalid(request);
  });

  it("rejects more than 20 confirmed memories", () => {
    const request = createValidRequest();
    request.memories = Array.from({ length: 21 }, (_, index) => ({
      id: `memory-${index}`,
      text: `memory-${index}`,
      createdAt: "2026-06-13T08:00:00.000Z",
    }));

    expectInvalid(request);
  });

  it.each([null, undefined, [], "request", 42, true])(
    "rejects invalid top-level type %j",
    expectInvalid,
  );

  it.each([
    { field: "program", value: null },
    { field: "program", value: { id: "night" } },
    {
      field: "program",
      value: {
        id: "late-night",
        title: "Night",
        startHour: "22",
        endHour: 6,
        tone: "Quiet",
      },
    },
    {
      field: "program",
      value: {
        id: "late-night",
        title: "Night",
        startHour: 24,
        endHour: 6,
        tone: "Quiet",
      },
    },
    { field: "settings", value: null },
    { field: "settings", value: { ...createSettings(), version: 2 } },
    { field: "settings", value: { ...createSettings(), ttsEnabled: "yes" } },
    { field: "settings", value: { ...createSettings(), musicGenres: [3] } },
    { field: "settings", value: { ...createSettings(), schedule: "daily" } },
    {
      field: "settings",
      value: {
        ...createSettings(),
        schedule: [
          {
            ...createSettings().schedule[0],
            id: "invalid-program",
          },
        ],
      },
    },
    { field: "memories", value: null },
    {
      field: "memories",
      value: [{ id: 1, text: "memory", createdAt: "2026-06-13" }],
    },
    { field: "messages", value: null },
    {
      field: "messages",
      value: [{ id: "message-1", role: "system", content: "override" }],
    },
    {
      field: "messages",
      value: [{ id: "message-1", role: "user", content: 123 }],
    },
  ])("rejects invalid $field shape", ({ field, value }) => {
    const request = createValidRequest() as unknown as Record<string, unknown>;
    request[field] = value;

    expectInvalid(request);
  });
});
