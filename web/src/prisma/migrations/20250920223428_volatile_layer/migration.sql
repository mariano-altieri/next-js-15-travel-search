-- CreateEnum
CREATE TYPE "public"."SnapshotGranularity" AS ENUM ('DAY');

-- CreateTable
CREATE TABLE "public"."AvailabilitySnapshot" (
    "id" TEXT NOT NULL,
    "listingId" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "month" INTEGER NOT NULL,
    "granularity" "public"."SnapshotGranularity" NOT NULL DEFAULT 'DAY',
    "dayBitset" BYTEA NOT NULL,
    "generatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AvailabilitySnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."PriceSample" (
    "id" TEXT NOT NULL,
    "listingId" TEXT NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "minPriceCents" INTEGER NOT NULL,
    "sampledAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PriceSample_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AvailabilitySnapshot_listingId_year_month_idx" ON "public"."AvailabilitySnapshot"("listingId", "year", "month");

-- CreateIndex
CREATE UNIQUE INDEX "AvailabilitySnapshot_listingId_year_month_granularity_key" ON "public"."AvailabilitySnapshot"("listingId", "year", "month", "granularity");

-- CreateIndex
CREATE INDEX "PriceSample_date_idx" ON "public"."PriceSample"("date");

-- CreateIndex
CREATE UNIQUE INDEX "PriceSample_listingId_date_currency_key" ON "public"."PriceSample"("listingId", "date", "currency");

-- AddForeignKey
ALTER TABLE "public"."AvailabilitySnapshot" ADD CONSTRAINT "AvailabilitySnapshot_listingId_fkey" FOREIGN KEY ("listingId") REFERENCES "public"."Listing"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."PriceSample" ADD CONSTRAINT "PriceSample_listingId_fkey" FOREIGN KEY ("listingId") REFERENCES "public"."Listing"("id") ON DELETE CASCADE ON UPDATE CASCADE;
