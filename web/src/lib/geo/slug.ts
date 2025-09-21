export function slugToCityCountry(slug: string): { cityName: string; countryCode?: string } {
    const parts = slug.toLowerCase().split("-");
    let countryCode: string | undefined;
    if (parts.length >= 2 && parts.at(-1)!.length === 2) {
      countryCode = parts.pop()!.toUpperCase();
    }
    const cityName = parts.map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
    return { cityName, countryCode };
  }
  