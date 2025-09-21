export const runtime = "nodejs";
import { getTrace } from "@/lib/metrics/tracer";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const id = url.searchParams.get("id");
  if (!id) return new Response("id required", { status: 400 });
  const t = getTrace(id);
  if (!t) return new Response("not found", { status: 404 });
  return Response.json({ ok: true, trace: t });
}
