import { z } from "zod";

export const SortEnum = z.enum(["relevance", "price_asc", "price_desc", "rating_desc", "distance_asc"]);

export const RawQuerySchema = z.object({
  dest: z.string().min(3),                               // "city:miami-us" | "bbox:minLat,minLon,maxLat,maxLon" | "ll:lat,lon"
  dates: z.string().regex(/^\d{4}-\d{2}-\d{2}\.\.\d{4}-\d{2}-\d{2}$/), // "YYYY-MM-DD..YYYY-MM-DD"
  guests: z.coerce.number().int().positive().max(16).optional(),
  currency: z.string().length(3).optional(),
  locale: z.string().min(2).max(10).optional(),
  sort: SortEnum.optional(),
  // filters: amenity codes, property types, etc.
  filters: z
    .object({
      amenities: z.array(z.string()).optional(),
      propertyType: z.array(z.string()).optional(),
      stars: z.string().regex(/^(1\+|2\+|3\+|4\+|5)$/).optional(),
      priceMin: z.coerce.number().nonnegative().optional(),
      priceMax: z.coerce.number().nonnegative().optional(),
      nonRefundable: z.boolean().optional(),
    })
    .passthrough()
    .optional(),
});

export type RawQuery = z.infer<typeof RawQuerySchema>;
