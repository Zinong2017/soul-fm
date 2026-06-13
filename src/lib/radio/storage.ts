import { DEFAULT_SETTINGS } from "./defaults";
import type {
  ConfirmedMemory,
  ProgramSlot,
  RadioSettings,
} from "./types";

const STORAGE_VERSION = 1 as const;

export const RADIO_STORAGE_KEY = "soul-fm:radio-state";

export interface PersistentRadioState {
  settings: RadioSettings;
  memories: ConfirmedMemory[];
}

interface StoredRadioState extends PersistentRadioState {
  version: typeof STORAGE_VERSION;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function isProgramSlot(value: unknown): value is ProgramSlot {
  if (!isRecord(value)) {
    return false;
  }

  return (
    ["morning", "commute", "daytime", "late-night"].includes(
      value.id as string,
    ) &&
    typeof value.title === "string" &&
    typeof value.startHour === "number" &&
    Number.isFinite(value.startHour) &&
    typeof value.endHour === "number" &&
    Number.isFinite(value.endHour) &&
    typeof value.tone === "string"
  );
}

function isRadioSettings(value: unknown): value is RadioSettings {
  if (!isRecord(value)) {
    return false;
  }

  return (
    value.version === 1 &&
    typeof value.djName === "string" &&
    typeof value.personaPrompt === "string" &&
    (value.responseLength === "short" || value.responseLength === "medium") &&
    (value.initiative === "quiet" ||
      value.initiative === "balanced" ||
      value.initiative === "active") &&
    isStringArray(value.musicGenres) &&
    isStringArray(value.musicLanguages) &&
    isStringArray(value.blockedGenres) &&
    Array.isArray(value.schedule) &&
    value.schedule.every(isProgramSlot) &&
    typeof value.ttsEnabled === "boolean" &&
    typeof value.ttsRate === "number" &&
    Number.isFinite(value.ttsRate) &&
    typeof value.ttsVoiceURI === "string"
  );
}

function isConfirmedMemory(value: unknown): value is ConfirmedMemory {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.text === "string" &&
    typeof value.createdAt === "string"
  );
}

function cloneDefaultSettings(): RadioSettings {
  return {
    ...DEFAULT_SETTINGS,
    musicGenres: [...DEFAULT_SETTINGS.musicGenres],
    musicLanguages: [...DEFAULT_SETTINGS.musicLanguages],
    blockedGenres: [...DEFAULT_SETTINGS.blockedGenres],
    schedule: DEFAULT_SETTINGS.schedule.map((slot) => ({ ...slot })),
  };
}

function defaultState(): PersistentRadioState {
  return { settings: cloneDefaultSettings(), memories: [] };
}

function isPersistentRadioState(value: unknown): value is PersistentRadioState {
  return (
    isRecord(value) &&
    isRadioSettings(value.settings) &&
    Array.isArray(value.memories) &&
    value.memories.every(isConfirmedMemory)
  );
}

export function parseStoredState(raw: string | null): PersistentRadioState {
  if (raw === null) {
    return defaultState();
  }

  try {
    const stored: unknown = JSON.parse(raw);

    if (
      !isRecord(stored) ||
      stored.version !== STORAGE_VERSION ||
      !isPersistentRadioState(stored)
    ) {
      return defaultState();
    }

    return { settings: stored.settings, memories: stored.memories };
  } catch {
    return defaultState();
  }
}

export function serializeStoredState(state: PersistentRadioState): string {
  try {
    const stored: StoredRadioState = { version: STORAGE_VERSION, ...state };
    return JSON.stringify(stored);
  } catch {
    return JSON.stringify({ version: STORAGE_VERSION, ...defaultState() });
  }
}
