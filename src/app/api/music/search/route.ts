import { neteaseMusicProvider } from "@/lib/music/netease";

export const runtime = "nodejs";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

const RECOVERABLE_BODY = {
  tracks: [],
  status: "music_unavailable",
  message: "音乐服务暂时不可用，可以继续与 DJ 对话。",
};

function isAbortError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    error.name === "AbortError"
  );
}

export async function GET(request: Request): Promise<Response> {
  const query = (new URL(request.url).searchParams.get("q") ?? "")
    .trim()
    .slice(0, 120);

  if (!query) {
    return Response.json(
      { tracks: [], status: "invalid_request" },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  try {
    const tracks = await neteaseMusicProvider.searchTracks(
      query,
      request.signal,
    );

    return Response.json(
      { tracks, status: "ok" },
      { status: 200, headers: NO_STORE_HEADERS },
    );
  } catch (error) {
    if (request.signal.aborted || isAbortError(error)) {
      return Response.json(
        { tracks: [], status: "aborted" },
        { status: 499, headers: NO_STORE_HEADERS },
      );
    }

    return Response.json(RECOVERABLE_BODY, {
      status: 503,
      headers: NO_STORE_HEADERS,
    });
  }
}
