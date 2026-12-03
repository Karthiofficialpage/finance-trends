import { ApiError, getLive } from "@/lib/api";

/** The live page polls this; it forwards the strategy options to the API, which asks Yahoo. */
export async function GET(request: Request): Promise<Response> {
  const query = new URL(request.url).searchParams.toString();
  try {
    return Response.json(await getLive(query), { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    const status = err instanceof ApiError ? err.status : 502;
    const detail = err instanceof Error ? err.message : "The API isn't reachable.";
    return Response.json({ detail }, { status });
  }
}
