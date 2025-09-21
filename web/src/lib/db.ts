/* eslint-disable @typescript-eslint/no-explicit-any */
// Node.js runtime (recommended for Prisma with Postgres)
import { PrismaClient } from "@prisma/client";
import { getTraceId } from "@/lib/metrics/als";
import { setField } from "@/lib/metrics/tracer";

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

// Base client (singleton in dev)
const base =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["query", "error", "warn"] : ["error"],
  });

// ---- Trace-aware query extension (counts queries/time per request) ----
const dbWithMetrics = base.$extends({
  query: {
    $allModels: {
      async $allOperations({ model, operation, args, query }) {
        const t0 = performance.now();
        const result = await query(args);
        const dt = performance.now() - t0;

        const traceId = getTraceId();
        if (traceId) {
          const f = "db.metrics";
          const cur =
            (global as any)[f] ??
            {
              queries: 0,
              timeMs: 0,
              models: {} as Record<string, number>,
              actions: {} as Record<string, number>,
            };

          cur.queries += 1;
          cur.timeMs += dt;
          cur.models[model ?? "RAW"] = (cur.models[model ?? "RAW"] ?? 0) + 1;
          cur.actions[operation ?? "unknown"] = (cur.actions[operation ?? "unknown"] ?? 0) + 1;

          (global as any)[f] = cur;
          setField(traceId, f, cur);
        }

        return result;
      },
    },
  },
}) as PrismaClient; // keep PrismaClient shape for callers

export const db = dbWithMetrics;

// In dev, keep a single instance across hot reloads
if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = base;
