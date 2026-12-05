const variantSeparator = "::";

export function cartItemKey(productId: string, variantId?: string) {
  return variantId ? `${productId}${variantSeparator}${variantId}` : productId;
}

export function parseCartItemKey(key: string) {
  const separatorIndex = key.indexOf(variantSeparator);
  if (separatorIndex < 0) return { productId: key, variantId: undefined };
  const productId = key.slice(0, separatorIndex);
  const variantId = key.slice(separatorIndex + variantSeparator.length);
  return productId && variantId ? { productId, variantId } : { productId: "", variantId: undefined };
}
