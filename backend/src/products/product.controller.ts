import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Headers,
  NotFoundException,
  Param,
  Patch,
  Query,
} from "@nestjs/common";
import { requireAdminUser } from "../auth/admin-access";
import { PrismaService } from "../prisma.service";

@Controller("products")
export class ProductController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  list(@Query("search") search?: string) {
    return this.prisma.product.findMany({
      where: search
        ? {
          status: "ACTIVE",
          OR: [
            { name: { contains: search, mode: "insensitive" } },
            { brand: { contains: search, mode: "insensitive" } },
          ],
        }
        : { status: "ACTIVE" },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        name: true,
        brand: true,
        description: true,
        price: true,
        discountPrice: true,
        stockQuantity: true,
        images: { select: { id: true, imageUrl: true, isPrimary: true, sortOrder: true } },
        variants: {
          select: { id: true, variantName: true, variantValue: true, priceAdjustment: true, stockQuantity: true },
        },
        category: { select: { name: true } },
        seller: { select: { businessName: true } },
      },
    }).then((products) => products.map(({ stockQuantity, ...product }) => ({
      ...product,
      inStock: stockQuantity > 0,
      variants: product.variants.map(({ stockQuantity: variantStock, ...variant }) => ({
        ...variant,
        inStock: variantStock > 0,
      })),
    })));
  }

  @Get("new-arrivals")
  listNewArrivals() {
    return this.prisma.product.findMany({
      where: {
        status: "ACTIVE",
        approvedAt: { not: null },
        stockQuantity: { gt: 0 },
        images: { some: {} },
      },
      orderBy: [{ approvedAt: "desc" }, { createdAt: "desc" }],
      take: 12,
      select: {
        id: true,
        name: true,
        brand: true,
        description: true,
        price: true,
        discountPrice: true,
        stockQuantity: true,
        approvedAt: true,
        images: {
          orderBy: [{ isPrimary: "desc" }, { sortOrder: "asc" }],
          select: { id: true, imageUrl: true, isPrimary: true, sortOrder: true },
        },
        variants: {
          where: { variantName: "Size" },
          orderBy: { variantValue: "asc" },
          select: { id: true, variantName: true, variantValue: true, stockQuantity: true },
        },
        category: { select: { name: true } },
        seller: { select: { businessName: true } },
      },
    }).then((products) => products.map(({ stockQuantity, ...product }) => ({
      ...product,
      inStock: stockQuantity > 0,
      variants: product.variants.map(({ stockQuantity: variantStock, ...variant }) => ({
        ...variant,
        inStock: variantStock > 0,
      })),
    })));
  }

  @Get("admin/review")
  async listProductsForReview(@Headers("authorization") authorization?: string) {
    await requireAdminUser(this.prisma, authorization);
    return this.prisma.product.findMany({
      where: { status: { in: ["PENDING", "REJECTED"] } },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        name: true,
        brand: true,
        description: true,
        price: true,
        discountPrice: true,
        stockQuantity: true,
        status: true,
        createdAt: true,
        images: {
          orderBy: [{ isPrimary: "desc" }, { sortOrder: "asc" }],
          select: { id: true, imageUrl: true, isPrimary: true, sortOrder: true },
        },
        variants: {
          where: { variantName: "Size" },
          orderBy: { variantValue: "asc" },
          select: { id: true, variantValue: true, stockQuantity: true },
        },
        category: { select: { name: true } },
        seller: { select: { businessName: true } },
      },
    });
  }

  @Patch("admin/:id/review")
  async reviewProduct(
    @Headers("authorization") authorization: string | undefined,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    await requireAdminUser(this.prisma, authorization);
    if (typeof body !== "object" || body === null || Array.isArray(body) ||
        !("decision" in body) || (body.decision !== "APPROVE" && body.decision !== "REJECT")) {
      throw new BadRequestException("Choose whether to approve or reject the product.");
    }

    const approved = body.decision === "APPROVE";
    const result = await this.prisma.product.updateMany({
      where: { id, status: { in: ["PENDING", "REJECTED"] } },
      data: {
        status: approved ? "ACTIVE" : "REJECTED",
        approvedAt: approved ? new Date() : null,
      },
    });
    if (result.count === 0) {
      const product = await this.prisma.product.findUnique({ where: { id }, select: { id: true } });
      if (!product) throw new NotFoundException("Product not found.");
      throw new ConflictException("Only pending or rejected products can be reviewed.");
    }
    return this.prisma.product.findUniqueOrThrow({
      where: { id },
      select: { id: true, status: true, approvedAt: true },
    });
  }

  @Get(":id")
  async detail(@Param("id") id: string) {
    const product = await this.prisma.product.findFirst({
      where: { id, status: "ACTIVE" },
      select: {
        id: true,
        name: true,
        brand: true,
        description: true,
        price: true,
        discountPrice: true,
        stockQuantity: true,
        images: { select: { id: true, imageUrl: true, isPrimary: true, sortOrder: true }, orderBy: { sortOrder: "asc" } },
        variants: {
          orderBy: { variantValue: "asc" },
          select: { id: true, variantName: true, variantValue: true, priceAdjustment: true, stockQuantity: true },
        },
        category: { select: { name: true, slug: true } },
        seller: { select: { businessName: true } },
        reviews: {
          select: { id: true, rating: true, comment: true, createdAt: true },
          orderBy: { createdAt: "desc" },
        },
      },
    });
    if (!product) throw new NotFoundException("Product not found.");
    const { stockQuantity, ...publicProduct } = product;
    return {
      ...publicProduct,
      inStock: stockQuantity > 0,
      variants: publicProduct.variants.map(({ stockQuantity: variantStock, ...variant }) => ({
        ...variant,
        inStock: variantStock > 0,
      })),
    };
  }
}
