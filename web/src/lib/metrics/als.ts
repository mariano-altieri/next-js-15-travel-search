import { AsyncLocalStorage } from "node:async_hooks";
export type TraceCtx = { traceId: string };
export const als = new AsyncLocalStorage<TraceCtx>();
export const withTrace = <T>(traceId: string, fn: () => Promise<T> | T) =>
  als.run({ traceId }, fn);
export const getTraceId = () => als.getStore()?.traceId;
