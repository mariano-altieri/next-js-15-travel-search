import { CanonicalDest } from "./canonical";
import { choosePrecision, coverBBox } from "@/lib/geo/geohash";

export type TileSelection = { precision: number; tiles: string[] };

export function destToTiles(dest: CanonicalDest, zoomHint?: number): TileSelection {
    const precision = zoomHint ?? choosePrecision(dest.bbox);
    const tiles = coverBBox(dest.bbox, precision, /*limit*/ 400); // was 2000
    return { precision, tiles };
}  
