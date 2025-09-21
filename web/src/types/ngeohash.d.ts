declare module "ngeohash" {
    export function encode(lat: number, lon: number, precision?: number): string;
    export function decode_bbox(hash: string): [number, number, number, number];
  }