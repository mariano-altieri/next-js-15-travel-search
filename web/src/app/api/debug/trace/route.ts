export const runtime = "nodejs";
export const revalidate = 0;           // no static cache
export const dynamic = "force-dynamic";

import { getTrace } from "@/lib/metrics/tracer";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const id = url.searchParams.get("id");

  if (!id) {
    return new Response("id required", { status: 400, headers: { "Content-Type": "text/plain" } });
  }
  const t = getTrace(id);
  if (!t) {
    return Response.json({ ok: false, error: "not found" }, { status: 404 });
  }
  return Response.json({ ok: true, trace: t });
}
