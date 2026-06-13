import type {
  ChatMessage,
  ConfirmedMemory,
  ProgramId,
  ProgramSlot,
  RadioSettings,
} from "../radio/types";

export const MAX_RADIO_MESSAGES = 12;
export const MAX_PERSONA_LENGTH = 2_000;
export const MAX_MESSAGE_LENGTH = 4_000;
export const MAX_CONFIRMED_MEMORIES = 20;

const PROGRAM_IDS: readonly ProgramId[] = [
  "morning",
  "commute",
  "daytime",
  "late-night",
];

export interface RadioRequest {
  program: ProgramSlot;
  settings: RadioSettings;
  memories: ConfirmedMemory[];
  messages: ChatMessage[];
}

export type ValidationResult =
  | { ok: true; value: RadioRequest }
  | { ok: false; code: "invalid_request"; message: string };

function invalid(message: string): ValidationResult {
  return { ok: false, code: "invalid_request", message };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isProgramId(value: unknown): value is ProgramId {
  return typeof value === "string" && PROGRAM_IDS.includes(value as ProgramId);
}

function isHour(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 0 &&
    value < 24
  );
}

function isProgramSlot(value: unknown): value is ProgramSlot {
  return (
    isRecord(value) &&
    isProgramId(value.id) &&
    typeof value.title === "string" &&
    isHour(value.startHour) &&
    isHour(value.endHour) &&
    typeof value.tone === "string"
  );
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function isRadioSettingsShape(value: unknown): value is RadioSettings {
  return (
    isRecord(value) &&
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

function isChatMessage(value: unknown): value is ChatMessage {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    (value.role === "user" || value.role === "assistant") &&
    typeof value.content === "string"
  );
}

export function validateRadioRequest(value: unknown): ValidationResult {
  if (!isRecord(value)) {
    return invalid("Request must be an object.");
  }

  if (!isProgramSlot(value.program)) {
    return invalid("Request program is invalid.");
  }

  if (!isRadioSettingsShape(value.settings)) {
    return invalid("Request settings are invalid.");
  }

  if (value.settings.personaPrompt.length > MAX_PERSONA_LENGTH) {
    return invalid(`Persona must not exceed ${MAX_PERSONA_LENGTH} characters.`);
  }

  if (!Array.isArray(value.memories)) {
    return invalid("Request memories must be an array.");
  }

  if (value.memories.length > MAX_CONFIRMED_MEMORIES) {
    return invalid(
      `Request must not contain more than ${MAX_CONFIRMED_MEMORIES} memories.`,
    );
  }

  if (!value.memories.every(isConfirmedMemory)) {
    return invalid("Request contains an invalid confirmed memory.");
  }

  if (!Array.isArray(value.messages)) {
    return invalid("Request messages must be an array.");
  }

  if (value.messages.length > MAX_RADIO_MESSAGES) {
    return invalid(
      `Request must not contain more than ${MAX_RADIO_MESSAGES} messages.`,
    );
  }

  if (!value.messages.every(isChatMessage)) {
    return invalid("Request contains an invalid chat message.");
  }

  if (
    value.messages.some(
      (message) => message.content.length > MAX_MESSAGE_LENGTH,
    )
  ) {
    return invalid(
      `Message content must not exceed ${MAX_MESSAGE_LENGTH} characters.`,
    );
  }

  return { ok: true, value: value as unknown as RadioRequest };
}
