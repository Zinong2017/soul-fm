export type ProgramId = "morning" | "commute" | "daytime" | "late-night";

export type ChatRole = "user" | "assistant";

export interface ProgramSlot {
  id: ProgramId;
  title: string;
  startHour: number;
  endHour: number;
  tone: string;
}

export interface RadioSettings {
  version: 1;
  djName: string;
  personaPrompt: string;
  responseLength: "short" | "medium";
  initiative: "quiet" | "balanced" | "active";
  musicGenres: string[];
  musicLanguages: string[];
  blockedGenres: string[];
  schedule: ProgramSlot[];
  ttsEnabled: boolean;
  ttsRate: number;
  ttsVoiceURI: string;
}

export interface ConfirmedMemory {
  id: string;
  text: string;
  createdAt: string;
}

export interface MemoryCandidate {
  text: string;
  reason: string;
}

export interface ChatMessage {
  id: string;
  role: ChatRole;
  content: string;
}

export interface MusicIntent {
  query: string;
  reason: string;
  tags: string[];
}

export interface Track {
  id: string;
  name: string;
  artist: string;
  coverUrl: string;
  audioUrl: string | null;
  externalUrl: string;
}

export type RadioStreamEvent =
  | { type: "text_delta"; delta: string }
  | { type: "segment_end"; text: string }
  | { type: "music_intent"; value: MusicIntent }
  | { type: "memory_candidate"; value: MemoryCandidate }
  | { type: "done" }
  | { type: "error"; code: string; message: string };
