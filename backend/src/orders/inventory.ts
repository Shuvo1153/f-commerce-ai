import { Prisma } from "@prisma/client";

export async function releaseReservedStock(
  transaction: Prisma.TransactionClient,
  orderId: string,
) {
  const sellerOrders = await transaction.sellerOrder.findMany({
    where: { orderId },
    select: {
      items: {
        select: { productId: true, variantId: true, quantity: true },
      },
    },
  });
  const productQuantities = new Map<string, number>();
  const variantQuantities = new Map<string, number>();
  for (const item of sellerOrders.flatMap((sellerOrder) => sellerOrder.items)) {
    productQuantities.set(item.productId, (productQuantities.get(item.productId) || 0) + item.quantity);
    if (item.variantId) {
      variantQuantities.set(item.variantId, (variantQuantities.get(item.variantId) || 0) + item.quantity);
    }
  }
  for (const [productId, quantity] of productQuantities) {
    await transaction.product.update({
      where: { id: productId },
      data: { stockQuantity: { increment: quantity } },
    });
  }
  for (const [variantId, quantity] of variantQuantities) {
    await transaction.productVariant.update({
      where: { id: variantId },
      data: { stockQuantity: { increment: quantity } },
    });
  }
}
