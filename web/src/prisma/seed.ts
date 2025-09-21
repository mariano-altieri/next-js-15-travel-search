import { db } from "@/lib/db";
import { PropertyType } from "@prisma/client";

async function main() {
  const wifi = await db.amenity.upsert({
    where: { code: "WIFI" },
    update: {},
    create: { code: "WIFI", name: "Wi-Fi" },
  });

  const pool = await db.amenity.upsert({
    where: { code: "POOL" },
    update: {},
    create: { code: "POOL", name: "Pool" },
  });

  const listings = [
    {
      slug: "sunny-bay-resort",
      name: "Sunny Bay Resort",
      propertyType: PropertyType.RESORT,
      latitude: 25.79065,
      longitude: -80.13005,
      geohash: "dhw4", // coarse ok for now
      city: "Miami Beach",
      countryCode: "US",
      reviewRating: 4.5,
      listingAmenities: { create: [{ amenityId: wifi.id }, { amenityId: pool.id }] },
      media: {
        create: [
          { url: "https://example.com/sunny-bay-1.jpg", sortOrder: 0 },
          { url: "https://example.com/sunny-bay-2.jpg", sortOrder: 1 },
        ],
      },
    },
    {
      slug: "palmeras-hotel",
      name: "Palmeras Hotel",
      propertyType: PropertyType.HOTEL,
      latitude: -34.6037,
      longitude: -58.3816,
      geohash: "69y7",
      city: "Buenos Aires",
      countryCode: "AR",
      reviewRating: 4.2,
      listingAmenities: { create: [{ amenityId: wifi.id }] },
      media: {
        create: [
          { url: "https://example.com/palmeras-1.jpg", sortOrder: 0 },
        ],
      },
    },
  ];

  for (const l of listings) {
    await db.listing.upsert({
      where: { slug: l.slug },
      update: {},
      create: l,
    });
  }
}

main().then(() => db.$disconnect());
