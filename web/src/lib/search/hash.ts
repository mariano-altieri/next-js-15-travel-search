import { createHash } from "crypto";

/** Stable short hash (hex, 12 chars) */
export function shortHash(input: string): string {
  const hex = createHash("sha256").update(input).digest("hex");
  return hex.slice(0, 12).toUpperCase(); // e.g., "9F32A1B0C4D2"
}
