-- AlterTable
ALTER TABLE "public"."Listing" ADD COLUMN     "reviewRating" DOUBLE PRECISION;

-- CreateTable
CREATE TABLE "public"."ListingMedia" (
    "id" TEXT NOT NULL,
    "listingId" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ListingMedia_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ListingMedia_listingId_sortOrder_idx" ON "public"."ListingMedia"("listingId", "sortOrder");

-- CreateIndex
CREATE INDEX "Listing_reviewRating_idx" ON "public"."Listing"("reviewRating");

-- CreateIndex
CREATE INDEX "Listing_lat_lon_status_idx" ON "public"."Listing"("status", "latitude", "longitude");

-- AddForeignKey
ALTER TABLE "public"."ListingMedia" ADD CONSTRAINT "ListingMedia_listingId_fkey" FOREIGN KEY ("listingId") REFERENCES "public"."Listing"("id") ON DELETE CASCADE ON UPDATE CASCADE;
