import { BadRequestException } from "@nestjs/common";

export const CLOTHING_SIZES = {
  LETTER: ["S", "M", "L", "XL", "XXL"],
  NUMERIC: ["36", "38", "40", "42", "44"],
} as const;
export const SIZED_CATEGORY_SLUGS = ["mens-collection", "dresses"] as const;

export type ClothingSizeSystem = keyof typeof CLOTHING_SIZES;
export type ClothingSize = (typeof CLOTHING_SIZES)[ClothingSizeSystem][number];
export type SizeInventory = { size: ClothingSize; stockQuantity: number };

export function isSizedCategory(categorySlug: string) {
  return (SIZED_CATEGORY_SLUGS as readonly string[]).includes(categorySlug);
}

export function parseSizeSystem(value: unknown): ClothingSizeSystem {
  if (value !== "LETTER" && value !== "NUMERIC") {
    throw new BadRequestException("Choose letter sizes or numeric sizes.");
  }
  return value;
}

export function sizeSystemForValue(value: string): ClothingSizeSystem | undefined {
  if ((CLOTHING_SIZES.LETTER as readonly string[]).includes(value)) return "LETTER";
  if ((CLOTHING_SIZES.NUMERIC as readonly string[]).includes(value)) return "NUMERIC";
  return undefined;
}

export function parseSizeInventory(value: unknown, sizeSystem: ClothingSizeSystem): SizeInventory[] {
  const allowedSizes = CLOTHING_SIZES[sizeSystem];
  if (!Array.isArray(value) || value.length === 0 || value.length > allowedSizes.length) {
    throw new BadRequestException("Choose at least one valid clothing size and set its stock quantity.");
  }

  const seenSizes = new Set<ClothingSize>();
  const inventory = value.map((entry) => {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry) ||
        !("size" in entry) || !("stockQuantity" in entry)) {
      throw new BadRequestException("Each clothing size needs a stock quantity.");
    }

    const { size, stockQuantity } = entry;
    const selectedSize = typeof size === "string"
      ? allowedSizes.find((option) => option === size)
      : undefined;
    if (!selectedSize || seenSizes.has(selectedSize)) {
      throw new BadRequestException(
        sizeSystem === "LETTER"
          ? "Choose unique letter sizes from S, M, L, XL, or XXL."
          : "Choose unique numeric sizes from 36, 38, 40, 42, or 44.",
      );
    }
    seenSizes.add(selectedSize);

    const text = typeof stockQuantity === "number"
      ? String(stockQuantity)
      : typeof stockQuantity === "string" ? stockQuantity.trim() : "";
    if (!/^\d+$/.test(text)) {
      throw new BadRequestException(`Enter a whole number for size ${selectedSize} stock.`);
    }
    const quantity = Number(text);
    if (!Number.isSafeInteger(quantity) || quantity > 2147483647) {
      throw new BadRequestException(`Size ${selectedSize} stock is outside the supported range.`);
    }
    return { size: selectedSize, stockQuantity: quantity };
  });

  if (inventory.reduce((total, item) => total + item.stockQuantity, 0) > 2147483647) {
    throw new BadRequestException("The total product stock is outside the supported range.");
  }
  return inventory;
}
