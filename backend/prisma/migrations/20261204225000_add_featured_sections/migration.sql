CREATE TABLE "FeaturedSection" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "FeaturedSection_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "FeaturedProduct" (
    "id" TEXT NOT NULL,
    "sectionId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "FeaturedProduct_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "FeaturedProduct_sectionId_productId_key"
ON "FeaturedProduct"("sectionId", "productId");

CREATE INDEX "FeaturedProduct_sectionId_sortOrder_idx"
ON "FeaturedProduct"("sectionId", "sortOrder");

ALTER TABLE "FeaturedProduct"
ADD CONSTRAINT "FeaturedProduct_sectionId_fkey"
FOREIGN KEY ("sectionId") REFERENCES "FeaturedSection"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "FeaturedProduct"
ADD CONSTRAINT "FeaturedProduct_productId_fkey"
FOREIGN KEY ("productId") REFERENCES "Product"("id")
ON DELETE CASCADE ON UPDATE CASCADE;
