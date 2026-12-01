import { revalidateTag } from "next/cache";

import { ApiError, BARS_TAG, uploadData } from "@/lib/api";

/** Forwards an uploaded CSV to the API (server actions cap bodies at 1 MB; the source file is ~60 MB). */
export async function POST(request: Request): Promise<Response> {
  const body = await request.blob();
  if (body.size === 0) return Response.json({ detail: "Empty file." }, { status: 422 });
  try {
    const result = await uploadData(body);
    if (result.rows_added > 0) revalidateTag(BARS_TAG, { expire: 0 });
    return Response.json(result);
  } catch (err) {
    const status = err instanceof ApiError ? err.status : 502;
    const detail = err instanceof Error ? err.message : "The API isn't reachable.";
    return Response.json({ detail }, { status });
  }
}
