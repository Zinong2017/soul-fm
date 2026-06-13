import type { Track } from "@/lib/radio/types";

export interface MusicProvider {
  searchTracks(query: string, signal?: AbortSignal): Promise<Track[]>;
}

export class MusicProviderError extends Error {
  readonly code = "music_unavailable" as const;

  constructor() {
    super("Music service unavailable");
    this.name = "MusicProviderError";
  }
}
