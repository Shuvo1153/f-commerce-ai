import { BadRequestException, Body, ConflictException, Controller, Get, Headers, Post, UnauthorizedException } from "@nestjs/common";
import { BirthdayDiscountUsageStatus, Prisma } from "@prisma/client";
import { randomUUID } from "crypto";
import { getUserIdFromAuthorization } from "../auth/access-token";
import { PrismaService } from "../prisma.service";
import { SslcommerzService } from "../payments/sslcommerz.service";
import { releaseReservedStock } from "./inventory";
import {
  BirthdayDiscountService,
  calculateBirthdayDiscount,
  isBirthdayToday,
} from "../birthday/birthday-discount.service";

type ShippingAddress = {
  fullName: string;
  phone: string;
  addressLine: string;
  city: string;
  postalCode: string;
  country: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseShippingAddress(value: unknown): ShippingAddress {
  if (!isRecord(value)) {
    throw new BadRequestException("A delivery address is required.");
  }
  const fields = ["fullName", "phone", "addressLine", "city", "postalCode"] as const;
  const address = Object.fromEntries(
    fields.map((field) => [field, typeof value[field] === "string" ? value[field].trim() : ""]),
  ) as Record<(typeof fields)[number], string>;
  if (fields.some((field) => !address[field])) {
    throw new BadRequestException("Name, phone, street address, city, and postal code are required.");
  }
  if (address.fullName.length > 100 || address.phone.length > 30 ||
      address.addressLine.length > 300 || address.city.length > 100 ||
      address.postalCode.length > 20) {
    throw new BadRequestException("One or more delivery address fields are too long.");
  }
  const country = typeof value.country === "string" ? value.country.trim() : "Bangladesh";
  if (!country || country.length > 100) {
    throw new BadRequestException("Enter a valid delivery country.");
  }
  return { ...address, country };
}

@Controller("orders")
export class OrdersController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sslcommerz: SslcommerzService,
    private readonly birthdayDiscount: BirthdayDiscountService,
  ) {}

  @Get("mine")
  async purchaseHistory(@Headers("authorization") authorization?: string) {
    const customerId = getUserIdFromAuthorization(authorization);
    const orders = await this.prisma.order.findMany({
      where: { customerId },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        orderNumber: true,
        orderStatus: true,
        subtotal: true,
        discountAmount: true,
        paymentStatus: true,
        totalAmount: true,
        birthdayDiscountUsage: { select: { discountPercent: true } },
        createdAt: true,
        payments: {
          select: { paymentMethod: true, paymentStatus: true },
        },
        sellerOrders: {
          orderBy: { createdAt: "asc" },
          select: {
            id: true,
            status: true,
            subtotal: true,
            seller: { select: { businessName: true } },
            items: {
              select: {
                productNameSnapshot: true,
                quantity: true,
                unitPrice: true,
                subtotal: true,
                variant: { select: { variantName: true, variantValue: true } },
              },
            },
          },
        },
      },
    });
    return { orders };
  }

  @Post()
  async placeOrder(
    @Headers("authorization") authorization: string | undefined,
    @Body() body: unknown,
  ) {
    const customerId = getUserIdFromAuthorization(authorization, "Sign in to place an order.");
    if (!isRecord(body) || !Array.isArray(body.items) || body.items.length === 0 || body.items.length > 50) {
      throw new BadRequestException("Your cart is empty or invalid.");
    }

    const quantities = new Map<string, { productId: string; variantId?: string; quantity: number }>();
    for (const item of body.items) {
      const requestedQuantity = isRecord(item) ? item.quantity : undefined;
      if (!isRecord(item) || typeof item.productId !== "string" ||
          !item.productId.trim() || typeof requestedQuantity !== "number" ||
          !Number.isSafeInteger(requestedQuantity) || requestedQuantity < 1 || requestedQuantity > 99) {
        throw new BadRequestException("The cart contains an invalid product or quantity.");
      }
      const productId = item.productId.trim();
      if (item.variantId !== undefined && item.variantId !== null &&
          (typeof item.variantId !== "string" || !item.variantId.trim())) {
        throw new BadRequestException("The cart contains an invalid product size.");
      }
      const variantId = typeof item.variantId === "string" ? item.variantId.trim() : undefined;
      const key = `${productId}:${variantId || ""}`;
      const quantity = (quantities.get(key)?.quantity || 0) + requestedQuantity;
      if (quantity > 99) {
        throw new BadRequestException("Product quantities cannot exceed 99.");
      }
      quantities.set(key, { productId, variantId, quantity });
    }
    const shippingAddress = parseShippingAddress(body.shippingAddress);
    const paymentMethod = body.paymentMethod === undefined ? "CASH_ON_DELIVERY" : body.paymentMethod;
    if (paymentMethod !== "CASH_ON_DELIVERY" && paymentMethod !== "SSLCOMMERZ") {
      throw new BadRequestException("Choose cash on delivery or online payment.");
    }
    const products = await this.prisma.product.findMany({
      where: { id: { in: Array.from(new Set(Array.from(quantities.values(), (item) => item.productId))) }, status: "ACTIVE" },
      select: {
        id: true,
        name: true,
        sellerId: true,
        price: true,
        discountPrice: true,
        stockQuantity: true,
        variants: {
          where: { variantName: "Size" },
          select: { id: true, variantValue: true, priceAdjustment: true, stockQuantity: true },
        },
      },
    });
    const productIds = new Set(products.map((product) => product.id));
    if (Array.from(quantities.values()).some((item) => !productIds.has(item.productId))) {
      throw new BadRequestException("One or more products in your cart are no longer available.");
    }

    const productById = new Map(products.map((product) => [product.id, product]));
    const productQuantities = new Map<string, number>();
    const lineItems = Array.from(quantities.values(), ({ productId, variantId, quantity }) => {
      const product = productById.get(productId);
      if (!product) throw new BadRequestException("A product in your cart is no longer available.");
      productQuantities.set(productId, (productQuantities.get(productId) || 0) + quantity);
      const sizeVariants = product.variants;
      if (sizeVariants.length > 0 && !variantId) {
        throw new BadRequestException(`Choose a size for ${product.name} before placing your order.`);
      }
      const variant = variantId ? sizeVariants.find((item) => item.id === variantId) : undefined;
      if (variantId && !variant) {
        throw new BadRequestException(`The selected size for ${product.name} is no longer available.`);
      }
      if (variant && quantity > variant.stockQuantity) {
        throw new BadRequestException(
          `${product.name} in size ${variant.variantValue} does not have enough stock; reduce the quantity and try again.`,
        );
      }
      const unitPrice = (product.discountPrice ?? product.price).add(variant?.priceAdjustment ?? 0);
      if (unitPrice.lte(0)) {
        throw new BadRequestException(`${product.name} has an invalid price for the selected size.`);
      }
      return { product, variant, quantity, unitPrice, subtotal: unitPrice.mul(quantity) };
    });
    for (const [productId, quantity] of productQuantities) {
      const product = productById.get(productId);
      if (product && quantity > product.stockQuantity) {
        throw new BadRequestException(
          `${product.name} does not have enough total stock; reduce the quantity and try again.`,
        );
      }
    }
    const subtotal = lineItems.reduce(
      (total, item) => total.add(item.subtotal),
      new Prisma.Decimal(0),
    );
    if (paymentMethod === "SSLCOMMERZ") {
      this.sslcommerz.assertConfigured();
    }
    const orderNumber = `FC-${randomUUID().replace(/-/g, "").slice(0, 12).toUpperCase()}`;
    const transactionId = `FC-${randomUUID().replace(/-/g, "").slice(0, 24)}`;

    let hasBirthdayRedemption = false;
    let transactionResult: {
      order: {
        id: string;
        orderNumber: string;
        orderStatus: string;
        paymentStatus: string;
        subtotal: Prisma.Decimal;
        discountAmount: Prisma.Decimal;
        totalAmount: Prisma.Decimal;
      };
      customer: { id: string; name: string; email: string };
      birthdayDiscountPercent: string;
    };
    try {
      transactionResult = await this.prisma.$transaction(async (transaction) => {
        const customer = await transaction.user.findUnique({
          where: { id: customerId },
          select: { id: true, name: true, email: true, dateOfBirth: true },
        });
        if (!customer) throw new UnauthorizedException("Your session is no longer valid. Please sign in again.");
        if (paymentMethod === "SSLCOMMERZ" && customer.email.length > 50) {
          throw new BadRequestException("SSLCommerz requires a customer email address of 50 characters or fewer.");
        }

        const settings = await this.birthdayDiscount.getSettings(transaction);
        const now = new Date();
        const today = this.birthdayDiscount.getToday(now);
        const hasExistingUsage = await transaction.birthdayDiscountUsage.findFirst({
          where: {
            customerId,
            birthdayYear: today.year,
            status: { in: [BirthdayDiscountUsageStatus.RESERVED, BirthdayDiscountUsageStatus.USED] },
          },
          select: { id: true },
        });
        const isEligibleBirthday = Boolean(
          settings.enabled &&
          customer.dateOfBirth &&
          isBirthdayToday(customer.dateOfBirth, today) &&
          subtotal.gte(settings.minimumSubtotal) &&
          !hasExistingUsage,
        );
        const eligibleSubtotal = isEligibleBirthday ? subtotal : new Prisma.Decimal(0);
        const discountAmount = calculateBirthdayDiscount(eligibleSubtotal, settings.percentage);
        const orderTotal = subtotal.sub(discountAmount);

        if (paymentMethod === "SSLCOMMERZ") {
          if (orderTotal.lt(10) || orderTotal.gt(500000)) {
            throw new BadRequestException("Online payments must be between ৳10.00 and ৳500,000.00.");
          }
        }

        for (const [productId, quantity] of Array.from(productQuantities).sort(([left], [right]) => left.localeCompare(right))) {
          const reserved = await transaction.product.updateMany({
            where: {
              id: productId,
              status: "ACTIVE",
              stockQuantity: { gte: quantity },
            },
            data: { stockQuantity: { decrement: quantity } },
          });
          if (reserved.count !== 1) {
            const product = productById.get(productId);
            throw new BadRequestException(
              `${product?.name || "A product"} no longer has enough stock; refresh your cart and try again.`,
            );
          }
        }
        for (const productId of productQuantities.keys()) {
          const currentSizes = await transaction.productVariant.findMany({
            where: { productId, variantName: "Size" },
            select: { id: true, variantValue: true, stockQuantity: true },
          });
          const currentSizeById = new Map(currentSizes.map((variant) => [variant.id, variant]));
          for (const item of lineItems.filter((lineItem) => lineItem.product.id === productId)) {
            if (currentSizes.length > 0 && !item.variant) {
              throw new BadRequestException(`Choose a size for ${item.product.name} before placing your order.`);
            }
            if (item.variant && !currentSizeById.has(item.variant.id)) {
              throw new BadRequestException(`The selected size for ${item.product.name} is no longer available.`);
            }
            const currentVariant = item.variant ? currentSizeById.get(item.variant.id) : undefined;
            if (currentVariant && currentVariant.stockQuantity < item.quantity) {
              throw new BadRequestException(
                `${item.product.name} in size ${currentVariant.variantValue} no longer has enough stock.`,
              );
            }
          }
        }
        for (const item of [...lineItems].sort((left, right) =>
          left.product.id.localeCompare(right.product.id) ||
          (left.variant?.id || "").localeCompare(right.variant?.id || ""))) {
          if (!item.variant) continue;
          const reserved = await transaction.productVariant.updateMany({
            where: {
              id: item.variant.id,
              productId: item.product.id,
              stockQuantity: { gte: item.quantity },
            },
            data: { stockQuantity: { decrement: item.quantity } },
          });
          if (reserved.count !== 1) {
            throw new BadRequestException(
              `${item.product.name} in size ${item.variant.variantValue} no longer has enough stock; refresh your cart and try again.`,
            );
          }
        }

        const createdOrder = await transaction.order.create({
          data: {
            orderNumber,
            customerId,
            shippingAddressSnapshot: shippingAddress,
            subtotal,
            discountAmount,
            totalAmount: orderTotal,
          },
        });

        const itemsBySeller = new Map<string, typeof lineItems>();
        for (const item of lineItems) {
          const sellerItems = itemsBySeller.get(item.product.sellerId) || [];
          sellerItems.push(item);
          itemsBySeller.set(item.product.sellerId, sellerItems);
        }
        for (const [sellerId, sellerItems] of itemsBySeller) {
          const sellerSubtotal = sellerItems.reduce(
            (total, item) => total.add(item.subtotal),
            new Prisma.Decimal(0),
          );
          await transaction.sellerOrder.create({
            data: {
              orderId: createdOrder.id,
              sellerId,
              subtotal: sellerSubtotal,
              items: {
                create: sellerItems.map(({ product, variant, quantity, unitPrice, subtotal: itemSubtotal }) => ({
                  productId: product.id,
                  variantId: variant?.id,
                  productNameSnapshot: product.name,
                  unitPrice,
                  quantity,
                  subtotal: itemSubtotal,
                })),
              },
            },
          });
        }
        await transaction.payment.create({
          data: {
            orderId: createdOrder.id,
            paymentMethod,
            transactionId: paymentMethod === "SSLCOMMERZ" ? transactionId : `COD-${createdOrder.id}`,
            amount: orderTotal,
            paymentStatus: "PENDING",
          },
        });
        if (discountAmount.gt(0)) {
          hasBirthdayRedemption = true;
          await transaction.birthdayDiscountUsage.create({
            data: {
              customerId,
              birthdayYear: today.year,
              orderId: createdOrder.id,
              discountPercent: settings.percentage,
              discountAmount,
              status: paymentMethod === "CASH_ON_DELIVERY"
                ? BirthdayDiscountUsageStatus.USED
                : BirthdayDiscountUsageStatus.RESERVED,
              usedAt: paymentMethod === "CASH_ON_DELIVERY" ? now : null,
            },
          });
        }
        return {
          order: createdOrder,
          customer,
          birthdayDiscountPercent: discountAmount.gt(0) ? settings.percentage.toString() : "0",
        };
      });
    } catch (error) {
      if (hasBirthdayRedemption &&
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === "P2002") {
        throw new ConflictException("Your birthday discount is already reserved or has been used this year.");
      }
      throw error;
    }
    const { order, customer, birthdayDiscountPercent } = transactionResult;

    if (paymentMethod === "SSLCOMMERZ") {
      try {
        const gatewayUrl = await this.sslcommerz.createHostedSession({
          transactionId,
          amount: order.totalAmount,
          contact: { name: customer.name, email: customer.email },
          address: shippingAddress,
          itemCount: lineItems.reduce((total, item) => total + item.quantity, 0),
        });
        return {
          orderNumber: order.orderNumber,
          orderStatus: order.orderStatus,
          paymentMethod,
          paymentStatus: order.paymentStatus,
          subtotal: order.subtotal.toString(),
          discountAmount: order.discountAmount.toString(),
          birthdayDiscountPercent,
          totalAmount: order.totalAmount.toString(),
          gatewayUrl,
        };
      } catch (error) {
        await this.prisma.$transaction(async (transaction) => {
          const failed = await transaction.payment.updateMany({
            where: { transactionId, paymentStatus: "PENDING" },
            data: { paymentStatus: "FAILED" },
          });
          if (failed.count === 0) return;
          await transaction.order.update({
            where: { id: order.id },
            data: {
              paymentStatus: "FAILED",
              orderStatus: "CANCELLED",
              discountAmount: new Prisma.Decimal(0),
              totalAmount: order.subtotal,
            },
          });
          await transaction.sellerOrder.updateMany({
            where: { orderId: order.id, status: "PENDING" },
            data: { status: "CANCELLED" },
          });
          await transaction.birthdayDiscountUsage.updateMany({
            where: { orderId: order.id, status: BirthdayDiscountUsageStatus.RESERVED },
            data: { status: BirthdayDiscountUsageStatus.RELEASED },
          });
          await releaseReservedStock(transaction, order.id);
        });
        throw error;
      }
    }

    return {
      orderNumber: order.orderNumber,
      orderStatus: order.orderStatus,
      paymentMethod,
      paymentStatus: order.paymentStatus,
      subtotal: order.subtotal.toString(),
      discountAmount: order.discountAmount.toString(),
      birthdayDiscountPercent,
      totalAmount: order.totalAmount.toString(),
    };
  }
}
