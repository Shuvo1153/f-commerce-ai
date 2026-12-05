export const clothingSizeOptions = {
  LETTER: ["S", "M", "L", "XL", "XXL"],
  NUMERIC: ["36", "38", "40", "42", "44"],
} as const;

export type ClothingSizeSystem = keyof typeof clothingSizeOptions;

const clothingSizes = Object.values(clothingSizeOptions).flat();
const clothingSizeOrder = new Map<string, number>(clothingSizes.map((size, index) => [size, index]));

export function sizesForSystem(system: ClothingSizeSystem) {
  return clothingSizeOptions[system];
}

export function sizeSystemForValue(value: string): ClothingSizeSystem | undefined {
  if ((clothingSizeOptions.LETTER as readonly string[]).includes(value)) return "LETTER";
  if ((clothingSizeOptions.NUMERIC as readonly string[]).includes(value)) return "NUMERIC";
  return undefined;
}

export function sortClothingSizes<T extends { variantValue: string }>(variants: T[]) {
  return [...variants].sort(
    (left, right) =>
      (clothingSizeOrder.get(left.variantValue) ?? Number.MAX_SAFE_INTEGER) -
      (clothingSizeOrder.get(right.variantValue) ?? Number.MAX_SAFE_INTEGER),
  );
}
