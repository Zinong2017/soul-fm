import type { Track } from "@/lib/radio/types";
import { MusicProviderError, type MusicProvider } from "./provider";

const DEFAULT_BASE_URL = "http://localhost:3000";
const REQUEST_TIMEOUT_MS = 6_000;
const MAX_QUERY_LENGTH = 120;
const MAX_TRACKS = 5;

interface SearchSong {
  id: string;
  name: string;
  artist: string;
  coverUrl: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function normalizeId(value: unknown): string | null {
  if (typeof value === "number") {
    return Number.isFinite(value) ? String(value) : null;
  }

  if (typeof value === "string" && value.trim()) {
    return value;
  }

  return null;
}

function mapSong(value: unknown): SearchSong | null {
  if (!isRecord(value)) {
    return null;
  }

  const id = normalizeId(value.id);
  const name = typeof value.name === "string" ? value.name.trim() : "";
  const artists = Array.isArray(value.ar) ? value.ar : [];
  const firstArtist = artists[0];
  const artist =
    isRecord(firstArtist) && typeof firstArtist.name === "string"
      ? firstArtist.name.trim()
      : "";

  if (!id || !name || !artist) {
    return null;
  }

  const album = isRecord(value.al) ? value.al : null;
  const coverUrl =
    album && typeof album.picUrl === "string" ? album.picUrl : "";

  return { id, name, artist, coverUrl };
}

async function readJson(response: Response): Promise<unknown> {
  if (!response.ok) {
    throw new MusicProviderError();
  }

  return response.json();
}

function endpoint(baseUrl: string, pathname: string): URL {
  const normalizedBaseUrl = `${baseUrl.replace(/\/+$/, "")}/`;
  return new URL(pathname.replace(/^\/+/, ""), normalizedBaseUrl);
}

export class NeteaseMusicProvider implements MusicProvider {
  async searchTracks(
    query: string,
    signal?: AbortSignal,
  ): Promise<Track[]> {
    const controller = new AbortController();
    const abortFromCaller = () => controller.abort(signal?.reason);
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    if (signal?.aborted) {
      controller.abort(signal.reason);
    } else {
      signal?.addEventListener("abort", abortFromCaller, { once: true });
    }

    try {
      signal?.throwIfAborted();
      const normalizedQuery = query.trim().slice(0, MAX_QUERY_LENGTH);
      const baseUrl = process.env.NETEASE_API_BASE_URL || DEFAULT_BASE_URL;
      const searchUrl = endpoint(baseUrl, "/cloudsearch");
      searchUrl.searchParams.set("keywords", normalizedQuery);
      searchUrl.searchParams.set("limit", String(MAX_TRACKS));

      const searchPayload = await fetch(searchUrl, {
        signal: controller.signal,
      }).then(readJson);

      if (
        !isRecord(searchPayload) ||
        !isRecord(searchPayload.result) ||
        !Array.isArray(searchPayload.result.songs)
      ) {
        throw new MusicProviderError();
      }

      const songs = searchPayload.result.songs
        .map(mapSong)
        .filter((song): song is SearchSong => song !== null)
        .slice(0, MAX_TRACKS);

      if (songs.length === 0) {
        return [];
      }

      const audioUrl = endpoint(baseUrl, "/song/url/v1");
      audioUrl.searchParams.set("id", songs.map((song) => song.id).join(","));
      audioUrl.searchParams.set("level", "standard");

      const audioPayload = await fetch(audioUrl, {
        signal: controller.signal,
      }).then(readJson);

      if (!isRecord(audioPayload) || !Array.isArray(audioPayload.data)) {
        throw new MusicProviderError();
      }

      const audioById = new Map<string, string>();
      for (const value of audioPayload.data) {
        if (!isRecord(value)) {
          continue;
        }

        const id = normalizeId(value.id);
        if (id && typeof value.url === "string" && value.url) {
          audioById.set(id, value.url);
        }
      }

      return songs.map((song) => ({
        id: song.id,
        name: song.name,
        artist: song.artist,
        coverUrl: song.coverUrl,
        audioUrl: audioById.get(song.id) ?? null,
        externalUrl: `https://music.163.com/#/song?id=${encodeURIComponent(song.id)}`,
      }));
    } catch (error) {
      if (signal?.aborted) {
        throw signal.reason ?? error;
      }

      throw new MusicProviderError();
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener("abort", abortFromCaller);
    }
  }
}

export const neteaseMusicProvider: MusicProvider = new NeteaseMusicProvider();
