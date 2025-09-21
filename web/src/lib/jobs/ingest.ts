type JobFn = () => Promise<void>;

const inflight = new Map<string, Promise<void>>();
const status  = new Map<string, { state: "idle"|"running"|"done"|"error"; message?: string; startedAt?: number; endedAt?: number }>();

export function enqueueOnce(key: string, fn: JobFn) {
  if (inflight.has(key)) return inflight.get(key)!;
  status.set(key, { state: "running", startedAt: Date.now() });
  const p = fn()
    .then(() => { status.set(key, { state: "done", startedAt: status.get(key)?.startedAt, endedAt: Date.now() }); })
    .catch((e) => { status.set(key, { state: "error", message: String(e?.message || e), startedAt: status.get(key)?.startedAt, endedAt: Date.now() }); })
    .finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

export function getJobStatus(key: string) {
  return status.get(key) ?? { state: "idle" as const };
}
