ALTER TYPE "ProductStatus" ADD VALUE 'PENDING';
ALTER TYPE "ProductStatus" ADD VALUE 'REJECTED';

ALTER TABLE "Product"
ADD COLUMN "approvedAt" TIMESTAMP(3);

UPDATE "Product"
SET "approvedAt" = "createdAt"
WHERE "status" IN ('ACTIVE', 'INACTIVE');

CREATE INDEX "Product_status_approvedAt_createdAt_idx"
ON "Product"("status", "approvedAt", "createdAt");
