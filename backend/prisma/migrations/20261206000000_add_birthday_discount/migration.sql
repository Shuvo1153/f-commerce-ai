CREATE TYPE "BirthdayDiscountUsageStatus" AS ENUM ('RESERVED', 'USED', 'RELEASED');

ALTER TABLE "User"
ADD COLUMN "dateOfBirth" DATE;

CREATE TABLE "BirthdayDiscountSettings" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "percentage" DECIMAL(5,2) NOT NULL DEFAULT 10.00,
    "minimumSubtotal" DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "BirthdayDiscountSettings_pkey" PRIMARY KEY ("id")
);

INSERT INTO "BirthdayDiscountSettings" ("id", "updatedAt")
VALUES ('default', CURRENT_TIMESTAMP);

CREATE TABLE "BirthdayDiscountUsage" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "birthdayYear" INTEGER NOT NULL,
    "orderId" TEXT NOT NULL,
    "discountPercent" DECIMAL(5,2) NOT NULL,
    "discountAmount" DECIMAL(12,2) NOT NULL,
    "status" "BirthdayDiscountUsageStatus" NOT NULL DEFAULT 'RESERVED',
    "reservedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "usedAt" TIMESTAMP(3),
    CONSTRAINT "BirthdayDiscountUsage_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "BirthdayDiscountUsage_orderId_key" ON "BirthdayDiscountUsage"("orderId");
CREATE INDEX "BirthdayDiscountUsage_customerId_birthdayYear_status_idx"
    ON "BirthdayDiscountUsage"("customerId", "birthdayYear", "status");
CREATE INDEX "BirthdayDiscountUsage_status_usedAt_idx"
    ON "BirthdayDiscountUsage"("status", "usedAt");
CREATE UNIQUE INDEX "BirthdayDiscountUsage_one_active_per_customer_year"
    ON "BirthdayDiscountUsage"("customerId", "birthdayYear")
    WHERE "status" IN ('RESERVED', 'USED');

ALTER TABLE "BirthdayDiscountUsage"
ADD CONSTRAINT "BirthdayDiscountUsage_customerId_fkey"
FOREIGN KEY ("customerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "BirthdayDiscountUsage"
ADD CONSTRAINT "BirthdayDiscountUsage_orderId_fkey"
FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
