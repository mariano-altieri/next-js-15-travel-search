// Node.js runtime (recommended for Prisma with Postgres)
import { PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

export const db =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["query", "error", "warn"] : ["error"],
  });

// In dev, keep a single instance across hot reloads
if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = db;
