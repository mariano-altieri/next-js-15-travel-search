export type CityInfo = {
    slug: string; // "miami-us"
    center: [number, number];
    bbox: [number, number, number, number]; // [minLat, minLon, maxLat, maxLon]
    regionTag?: string;
    countryCode?: string; // ISO-2
    cityName?: string;
  };
  
  const CITIES: Record<string, CityInfo> = {
    "miami-us": {
      slug: "miami-us",
      center: [25.7617, -80.1918],
      bbox: [25.45, -80.55, 26.10, -80.00], // Greater Miami-ish
      regionTag: "MIA",
      countryCode: "US",
      cityName: "Miami",
    },
    "buenos-aires-ar": {
      slug: "buenos-aires-ar",
      center: [-34.6037, -58.3816],
      bbox: [-34.85, -58.65, -34.45, -58.20], // widened metro area
      regionTag: "BUE",
      countryCode: "AR",
      cityName: "Buenos Aires",
    },
  };
  
  export function getCity(slug: string): CityInfo | null {
    return CITIES[slug.toLowerCase()] ?? null;
  }
  