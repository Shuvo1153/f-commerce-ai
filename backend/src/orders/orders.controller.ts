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

    const quantities = new Map<string, number>();
    for (const item of body.items) {
      const requestedQuantity = isRecord(item) ? item.quantity : undefined;
      if (!isRecord(item) || typeof item.productId !== "string" ||
          !item.productId.trim() || typeof requestedQuantity !== "number" ||
          !Number.isSafeInteger(requestedQuantity) || requestedQuantity < 1 || requestedQuantity > 99) {
        throw new BadRequestException("The cart contains an invalid product or quantity.");
      }
      const productId = item.productId.trim();
      const quantity = (quantities.get(productId) || 0) + requestedQuantity;
      if (quantity > 99) {
        throw new BadRequestException("Product quantities cannot exceed 99.");
      }
      quantities.set(productId, quantity);
    }
    const shippingAddress = parseShippingAddress(body.shippingAddress);
    const paymentMethod = body.paymentMethod === undefined ? "CASH_ON_DELIVERY" : body.paymentMethod;
    if (paymentMethod !== "CASH_ON_DELIVERY" && paymentMethod !== "SSLCOMMERZ") {
      throw new BadRequestException("Choose cash on delivery or online payment.");
    }
    const products = await this.prisma.product.findMany({
      where: { id: { in: Array.from(quantities.keys()) }, status: "ACTIVE" },
      select: { id: true, name: true, sellerId: true, price: true, discountPrice: true, stockQuantity: true },
    });
    if (products.length !== quantities.size) {
      throw new BadRequestException("One or more products in your cart are no longer available.");
    }

    const productById = new Map(products.map((product) => [product.id, product]));
    const lineItems = Array.from(quantities, ([productId, quantity]) => {
      const product = productById.get(productId);
      if (!product) throw new BadRequestException("A product in your cart is no longer available.");
      if (quantity > product.stockQuantity) {
        throw new BadRequestException(
          `${product.name} does not have enough stock for this quantity; reduce the quantity and try again.`,
        );
      }
      const unitPrice = product.discountPrice ?? product.price;
      return { product, quantity, unitPrice, subtotal: unitPrice.mul(quantity) };
    });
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

        for (const item of [...lineItems].sort((left, right) => left.product.id.localeCompare(right.product.id))) {
          const reserved = await transaction.product.updateMany({
            where: {
              id: item.product.id,
              status: "ACTIVE",
              stockQuantity: { gte: item.quantity },
            },
            data: { stockQuantity: { decrement: item.quantity } },
          });
          if (reserved.count !== 1) {
            throw new BadRequestException(
              `${item.product.name} no longer has enough stock; refresh your cart and try again.`,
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
                create: sellerItems.map(({ product, quantity, unitPrice, subtotal: itemSubtotal }) => ({
                  productId: product.id,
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
