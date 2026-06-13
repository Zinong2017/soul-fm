import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "./defaults";
import {
  parseStoredState,
  serializeStoredState,
  type PersistentRadioState,
} from "./storage";

const validState: PersistentRadioState = {
  settings: {
    ...DEFAULT_SETTINGS,
    musicGenres: [...DEFAULT_SETTINGS.musicGenres],
    musicLanguages: [...DEFAULT_SETTINGS.musicLanguages],
    blockedGenres: [...DEFAULT_SETTINGS.blockedGenres],
    schedule: DEFAULT_SETTINGS.schedule.map((slot) => ({ ...slot })),
  },
  memories: [
    {
      id: "memory-1",
      text: "The listener prefers quiet music at night.",
      createdAt: "2026-06-13T08:00:00.000Z",
    },
  ],
};

function storedJson(overrides: Record<string, unknown> = {}) {
  return JSON.stringify({ version: 1, ...validState, ...overrides });
}

function expectFreshDefaults(result: PersistentRadioState) {
  expect(result).toEqual({ settings: DEFAULT_SETTINGS, memories: [] });
  expect(result.settings).not.toBe(DEFAULT_SETTINGS);
  expect(result.settings.musicGenres).not.toBe(DEFAULT_SETTINGS.musicGenres);
  expect(result.settings.schedule).not.toBe(DEFAULT_SETTINGS.schedule);
  expect(result.settings.schedule[0]).not.toBe(DEFAULT_SETTINGS.schedule[0]);
}

describe("parseStoredState", () => {
  it("returns fresh defaults for malformed JSON", () => {
    expectFreshDefaults(parseStoredState("{not-json"));
  });

  it("returns fresh defaults for an unsupported storage version", () => {
    expectFreshDefaults(parseStoredState(storedJson({ version: 2 })));
  });

  it("preserves a valid confirmed memory", () => {
    expect(parseStoredState(storedJson())).toEqual(validState);
  });

  it.each([null, [], "state", 42])(
    "returns defaults for invalid top-level shape %j",
    (value) => {
      expectFreshDefaults(parseStoredState(JSON.stringify(value)));
    },
  );

  it.each([
    null,
    [],
    { ...validState.settings, djName: 3 },
    { ...validState.settings, ttsEnabled: "yes" },
    { ...validState.settings, musicGenres: ["soul", 3] },
    { ...validState.settings, schedule: "morning" },
    {
      ...validState.settings,
      schedule: [{ ...validState.settings.schedule[0], startHour: "6" }],
    },
  ])("returns defaults for invalid settings shape %#", (settings) => {
    expectFreshDefaults(parseStoredState(storedJson({ settings })));
  });

  it.each([
    null,
    {},
    [{ id: 1, text: "Preference", createdAt: "2026-06-13" }],
    [{ id: "1", text: 2, createdAt: "2026-06-13" }],
    [{ id: "1", text: "Preference", createdAt: 3 }],
  ])("returns defaults for invalid memories shape %#", (memories) => {
    expectFreshDefaults(parseStoredState(storedJson({ memories })));
  });
});

describe("serializeStoredState", () => {
  it("round-trips a valid state through versioned JSON", () => {
    const serialized = serializeStoredState(validState);

    expect(JSON.parse(serialized)).toEqual({ version: 1, ...validState });
    expect(parseStoredState(serialized)).toEqual(validState);
  });
});
