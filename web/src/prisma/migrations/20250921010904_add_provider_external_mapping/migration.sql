-- CreateEnum
CREATE TYPE "public"."ProviderType" AS ENUM ('GEO_SEED', 'INVENTORY', 'PRICE', 'META', 'OTHER');

-- DropIndex
DROP INDEX "public"."Listing_lat_lon_status_idx";

-- CreateTable
CREATE TABLE "public"."Provider" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" "public"."ProviderType" NOT NULL,
    "baseUrl" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Provider_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."ExternalMapping" (
    "providerId" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "listingId" TEXT NOT NULL,
    "confidence" DOUBLE PRECISION,
    "notes" TEXT,

    CONSTRAINT "ExternalMapping_pkey" PRIMARY KEY ("providerId","externalId")
);

-- CreateIndex
CREATE UNIQUE INDEX "Provider_name_key" ON "public"."Provider"("name");

-- CreateIndex
CREATE INDEX "ExternalMapping_listingId_idx" ON "public"."ExternalMapping"("listingId");

-- AddForeignKey
ALTER TABLE "public"."ExternalMapping" ADD CONSTRAINT "ExternalMapping_providerId_fkey" FOREIGN KEY ("providerId") REFERENCES "public"."Provider"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."ExternalMapping" ADD CONSTRAINT "ExternalMapping_listingId_fkey" FOREIGN KEY ("listingId") REFERENCES "public"."Listing"("id") ON DELETE CASCADE ON UPDATE CASCADE;
