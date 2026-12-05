import {
  BadRequestException,
  ConflictException,
  Controller,
  Delete,
  Get,
  Header,
  Headers,
  NotFoundException,
  Param,
  Patch,
  Post,
  Body,
  UnauthorizedException,
  UploadedFiles,
  UseInterceptors,
  StreamableFile,
} from "@nestjs/common";
import { FilesInterceptor } from "@nestjs/platform-express";
import { Prisma } from "@prisma/client";
import { randomUUID } from "crypto";
import { readFile } from "fs/promises";
import { getUserIdFromAuthorization } from "../auth/access-token";
import {
  isSizedCategory,
  parseSizeInventory,
  parseSizeSystem,
  sizeSystemForValue,
} from "../products/product-sizes";
import { PrismaService } from "../prisma.service";
import { ImageStorageService, StoredImage } from "../storage/image-storage.service";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requiredText(value: unknown, field: string, maximumLength: number): string {
  if (typeof value !== "string") throw new BadRequestException(`${field} is required.`);
  const text = value.trim();
  if (!text || text.length > maximumLength) {
    throw new BadRequestException(`${field} must contain between 1 and ${maximumLength} characters.`);
  }
  return text;
}

function parsePrice(value: unknown, field: string): Prisma.Decimal {
  if ((typeof value !== "string" && typeof value !== "number") ||
      !/^\d{1,10}(?:\.\d{1,2})?$/.test(String(value).trim())) {
    throw new BadRequestException(`${field} must be a positive amount with up to two decimal places.`);
  }
  const price = new Prisma.Decimal(String(value).trim());
  if (price.lte(0)) throw new BadRequestException(`${field} must be greater than zero.`);
  return price;
}

function parseStockQuantity(value: unknown): number {
  const text = typeof value === "number" ? String(value) : typeof value === "string" ? value.trim() : "";
  if (!/^\d+$/.test(text)) {
    throw new BadRequestException("Stock quantity must be a non-negative whole number.");
  }
  const quantity = Number(text);
  if (!Number.isSafeInteger(quantity) || quantity > 2147483647) {
    throw new BadRequestException("Stock quantity is outside the supported range.");
  }
  return quantity;
}

function createSlug(value: string): string {
  const base = value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 100) || "product";
  return `${base}-${randomUUID().slice(0, 8)}`;
}

@Controller("seller")
export class SellerController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly imageStorage: ImageStorageService,
  ) {}

  @Get("me")
  async getSellerProfile(@Headers("authorization") authorization?: string) {
    const userId = getUserIdFromAuthorization(authorization);
    const [sellerProfile, categories] = await Promise.all([
      this.prisma.sellerProfile.findUnique({
        where: { userId },
        include: {
          products: {
            where: { status: { not: "ARCHIVED" } },
            orderBy: { createdAt: "desc" },
            include: {
              category: true,
              images: { orderBy: { sortOrder: "asc" } },
              variants: { orderBy: { variantValue: "asc" } },
            },
          },
        },
      }),
      this.prisma.category.findMany({ select: { id: true, name: true, slug: true }, orderBy: { name: "asc" } }),
    ]);
    return { sellerProfile, categories };
  }

  @Get("dashboard")
  async getDashboard(@Headers("authorization") authorization?: string) {
    const userId = getUserIdFromAuthorization(authorization);
    const seller = await this.prisma.sellerProfile.findUnique({
      where: { userId },
      select: { id: true, businessName: true, businessEmail: true, businessPhone: true, verificationStatus: true },
    });
    if (!seller) throw new NotFoundException("Create a business profile to access the seller dashboard.");

    const now = new Date();
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const firstChartMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 5, 1));
    const [products, categories, orders, sales, monthlyOrders, pendingOrders] = await Promise.all([
      this.prisma.product.findMany({
        where: { sellerId: seller.id, status: { not: "ARCHIVED" } },
        orderBy: { createdAt: "desc" },
        include: {
          category: true,
          images: { orderBy: { sortOrder: "asc" } },
          variants: { orderBy: { variantValue: "asc" } },
        },
      }),
      this.prisma.category.findMany({ select: { id: true, name: true, slug: true }, orderBy: { name: "asc" } }),
      this.prisma.sellerOrder.findMany({
        where: { sellerId: seller.id },
        orderBy: { createdAt: "desc" },
        take: 100,
        include: {
          order: {
            select: {
              orderNumber: true,
              shippingAddressSnapshot: true,
              paymentStatus: true,
              payments: { select: { paymentMethod: true }, take: 1 },
            },
          },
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
      }),
      this.prisma.sellerOrder.aggregate({
        where: { sellerId: seller.id, status: { not: "CANCELLED" } },
        _sum: { subtotal: true },
        _count: { _all: true },
      }),
      this.prisma.sellerOrder.findMany({
        where: { sellerId: seller.id, status: { not: "CANCELLED" }, createdAt: { gte: firstChartMonth } },
        select: { subtotal: true, createdAt: true },
      }),
      this.prisma.sellerOrder.count({ where: { sellerId: seller.id, status: "PENDING" } }),
    ]);

    const monthlySales = Array.from({ length: 6 }, (_, index) => {
      const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 5 + index, 1));
      const key = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
      const amount = monthlyOrders
        .filter((order) => `${order.createdAt.getUTCFullYear()}-${String(order.createdAt.getUTCMonth() + 1).padStart(2, "0")}` === key)
        .reduce((total, order) => total + Number(order.subtotal), 0);
      return {
        month: date.toLocaleDateString("en-BD", { month: "short", timeZone: "UTC" }),
        total: amount.toFixed(2),
      };
    });
    const currentMonthSales = Number(monthlySales[5].total);
    const previousMonthSales = Number(monthlySales[4].total);
    const growthPercent = previousMonthSales === 0
      ? (currentMonthSales === 0 ? 0 : null)
      : Number((((currentMonthSales - previousMonthSales) / previousMonthSales) * 100).toFixed(1));

    return {
      seller,
      products,
      categories,
      orders,
      metrics: {
        totalSales: (sales._sum.subtotal || new Prisma.Decimal(0)).toString(),
        totalOrders: sales._count._all,
        pendingOrders,
        activeProducts: products.filter((product) => product.status === "ACTIVE").length,
        currentMonthSales: currentMonthSales.toFixed(2),
        growthPercent,
        monthlySales,
      },
    };
  }

  @Post("register")
  async registerSeller(
    @Headers("authorization") authorization: string | undefined,
    @Body() body: unknown,
  ) {
    const userId = getUserIdFromAuthorization(authorization);
    if (!isRecord(body)) throw new BadRequestException("Business details are required.");

    const businessName = requiredText(body.businessName, "Business name", 120);
    const businessEmail = requiredText(body.businessEmail, "Business email", 254).toLowerCase();
    const businessPhone = requiredText(body.businessPhone, "Business phone", 30);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(businessEmail)) {
      throw new BadRequestException("Enter a valid business email address.");
    }

    if (await this.prisma.sellerProfile.findUnique({ where: { userId }, select: { id: true } })) {
      throw new ConflictException("This account already has a business profile.");
    }
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { id: true } });
    if (!user) throw new UnauthorizedException("Your session is no longer valid. Please sign in again.");

    try {
      return await this.prisma.$transaction(async (transaction) => {
        const sellerProfile = await transaction.sellerProfile.create({
          data: {
            userId,
            businessName,
            businessEmail,
            businessPhone,
            verificationStatus: "VERIFIED",
          },
        });
        await transaction.userRole.createMany({
          data: { userId, role: "SELLER" },
          skipDuplicates: true,
        });
        return sellerProfile;
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        throw new ConflictException("This account already has a business profile.");
      }
      throw error;
    }
  }

  @Post("products")
  @UseInterceptors(FilesInterceptor("images", 8, {
    limits: { fileSize: 5 * 1024 * 1024, files: 8 },
    fileFilter: (_request, file, callback) => {
      if (!["image/jpeg", "image/png", "image/webp"].includes(file.mimetype)) {
        callback(new BadRequestException("Upload a JPEG, PNG, or WebP product image."), false);
        return;
      }
      callback(null, true);
    },
  }))
  async createProduct(
    @Headers("authorization") authorization: string | undefined,
    @Body() body: unknown,
    @UploadedFiles() files?: { buffer: Buffer; mimetype: string }[],
  ) {
    const userId = getUserIdFromAuthorization(authorization);
    if (!isRecord(body)) throw new BadRequestException("Product details are required.");

    const seller = await this.prisma.sellerProfile.findUnique({
      where: { userId },
      select: { id: true, verificationStatus: true },
    });
    if (!seller || seller.verificationStatus !== "VERIFIED") {
      throw new ConflictException("Create and verify your business profile before listing products.");
    }

    const name = requiredText(body.name, "Product name", 160);
    const brand = requiredText(body.brand, "Brand", 100);
    const description = requiredText(body.description, "Description", 2000);
    const categoryId = requiredText(body.categoryId, "Category", 100);
    const price = parsePrice(body.price, "Price");
    const discountPrice = body.discountPrice === undefined || body.discountPrice === null ||
      body.discountPrice === "" ? null : parsePrice(body.discountPrice, "Discount price");
    if (discountPrice && discountPrice.gte(price)) {
      throw new BadRequestException("Discount price must be less than the regular price.");
    }
    const category = await this.prisma.category.findUnique({
      where: { id: categoryId },
      select: { id: true, slug: true },
    });
    if (!category) throw new BadRequestException("Choose a valid product category.");
    let sizeInventory: ReturnType<typeof parseSizeInventory> = [];
    let stockQuantity: number;
    if (isSizedCategory(category.slug)) {
      const sizeSystem = parseSizeSystem(body.sizeSystem);
      let rawSizeInventory: unknown;
      try {
        rawSizeInventory = typeof body.sizeInventory === "string"
          ? JSON.parse(body.sizeInventory)
          : body.sizeInventory;
      } catch {
        throw new BadRequestException("Clothing size inventory must be valid JSON.");
      }
      sizeInventory = parseSizeInventory(rawSizeInventory, sizeSystem);
      stockQuantity = sizeInventory.reduce((total, item) => total + item.stockQuantity, 0);
    } else {
      const noSizeInventory = body.sizeInventory === undefined || body.sizeInventory === null ||
        (typeof body.sizeInventory === "string" && ["", "[]"].includes(body.sizeInventory.trim())) ||
        (Array.isArray(body.sizeInventory) && body.sizeInventory.length === 0);
      if (!noSizeInventory) {
        throw new BadRequestException("Sizes are only available for men's and women's collection products.");
      }
      stockQuantity = parseStockQuantity(body.stockQuantity);
    }

    const savedImages: StoredImage[] = [];
    try {
      for (const file of files || []) {
        savedImages.push(await this.imageStorage.saveImage(file, "/api/v1/seller/product-images"));
      }
      return await this.prisma.product.create({
        data: {
          sellerId: seller.id,
          categoryId,
          name,
          slug: createSlug(name),
          brand,
          description,
          price,
          discountPrice,
          stockQuantity,
          status: "PENDING",
          ...(sizeInventory.length > 0 ? {
            variants: {
              create: sizeInventory.map(({ size, stockQuantity: variantStock }) => ({
                variantName: "Size",
                variantValue: size,
                priceAdjustment: new Prisma.Decimal(0),
                stockQuantity: variantStock,
                sku: randomUUID(),
              })),
            },
          } : {}),
          ...(savedImages.length > 0 ? {
            images: {
              create: savedImages.map((image, sortOrder) => ({
                imageUrl: image.url,
                isPrimary: sortOrder === 0,
                sortOrder,
              })),
            },
          } : {}),
        },
        include: { category: true, images: true },
      });
    } catch (error) {
      await Promise.all(savedImages.map((image) => this.imageStorage.removeImage(image)));
      throw error;
    }
  }

  @Post("products/:id/sizes")
  async addProductSizes(
    @Headers("authorization") authorization: string | undefined,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const userId = getUserIdFromAuthorization(authorization);
    if (!isRecord(body)) throw new BadRequestException("Choose the new product sizes and quantities.");
    const sizeSystem = parseSizeSystem(body.sizeSystem);
    const sizeInventory = parseSizeInventory(body.sizes, sizeSystem);
    const addedStock = sizeInventory.reduce((total, item) => total + item.stockQuantity, 0);
    const seller = await this.prisma.sellerProfile.findUnique({
      where: { userId },
      select: { id: true, verificationStatus: true },
    });
    if (!seller || seller.verificationStatus !== "VERIFIED") {
      throw new ConflictException("An active business profile is required to add product sizes.");
    }

    return this.prisma.$transaction(async (transaction) => {
      const currentProduct = await transaction.product.findFirst({
        where: { id, sellerId: seller.id },
        select: {
          id: true,
          status: true,
          updatedAt: true,
        },
      });
      if (!currentProduct) throw new NotFoundException("Product not found for this business.");
      if (currentProduct.status === "ARCHIVED") throw new ConflictException("Removed products cannot be changed.");
      const lockedProduct = await transaction.product.updateMany({
        where: {
          id: currentProduct.id,
          status: { not: "ARCHIVED" },
          updatedAt: currentProduct.updatedAt,
        },
        data: { updatedAt: new Date(currentProduct.updatedAt.getTime() + 1) },
      });
      if (lockedProduct.count !== 1) {
        throw new ConflictException("Product changed. Refresh the dashboard and try again.");
      }
      const product = await transaction.product.findUniqueOrThrow({
        where: { id: currentProduct.id },
        select: {
          id: true,
          stockQuantity: true,
          category: { select: { slug: true } },
          variants: {
            where: { variantName: "Size" },
            select: { variantValue: true },
          },
        },
      });
      if (!isSizedCategory(product.category.slug)) {
        throw new BadRequestException("Sizes are only available for men's and women's collection products.");
      }

      const existingSystems = new Set(
        product.variants.map((variant) => sizeSystemForValue(variant.variantValue)),
      );
      if (existingSystems.has(undefined) || existingSystems.size > 1) {
        throw new ConflictException("This listing has incompatible existing size options and cannot accept more sizes.");
      }
      const existingSystem = existingSystems.values().next().value;
      if (existingSystem && existingSystem !== sizeSystem) {
        throw new BadRequestException("Use the same size system already assigned to this product.");
      }
      const existingSizes = new Set(product.variants.map((variant) => variant.variantValue));
      if (sizeInventory.some((item) => existingSizes.has(item.size))) {
        throw new ConflictException("One or more selected sizes are already listed. Update their stock instead.");
      }

      const nextStockQuantity = product.variants.length > 0
        ? product.stockQuantity + addedStock
        : addedStock;
      if (nextStockQuantity > 2147483647) {
        throw new BadRequestException("The total product stock is outside the supported range.");
      }
      await transaction.product.update({
        where: { id: product.id },
        data: { stockQuantity: nextStockQuantity },
      });
      await transaction.productVariant.createMany({
        data: sizeInventory.map(({ size, stockQuantity }) => ({
          productId: product.id,
          variantName: "Size",
          variantValue: size,
          priceAdjustment: new Prisma.Decimal(0),
          stockQuantity,
          sku: randomUUID(),
        })),
      });
      return {
        addedSizes: sizeInventory.map(({ size }) => size),
        stockQuantity: nextStockQuantity,
      };
    });
  }

  @Post("products/:id/images")
  @UseInterceptors(FilesInterceptor("images", 8, {
    limits: { fileSize: 5 * 1024 * 1024, files: 8 },
    fileFilter: (_request, file, callback) => {
      if (!["image/jpeg", "image/png", "image/webp"].includes(file.mimetype)) {
        callback(new BadRequestException("Upload JPEG, PNG, or WebP product images."), false);
        return;
      }
      callback(null, true);
    },
  }))
  async addProductImages(
    @Headers("authorization") authorization: string | undefined,
    @Param("id") id: string,
    @UploadedFiles() files?: { buffer: Buffer; mimetype: string }[],
  ) {
    const userId = getUserIdFromAuthorization(authorization);
    if (!files || files.length === 0) throw new BadRequestException("Choose at least one product image.");
    const seller = await this.prisma.sellerProfile.findUnique({
      where: { userId },
      select: { id: true, verificationStatus: true },
    });
    if (!seller || seller.verificationStatus !== "VERIFIED") {
      throw new ConflictException("An active business profile is required to add product images.");
    }
    const product = await this.prisma.product.findFirst({
      where: { id, sellerId: seller.id },
      select: { id: true, status: true, _count: { select: { images: true } } },
    });
    if (!product) throw new NotFoundException("Product not found for this business.");
    if (product.status === "ARCHIVED") throw new ConflictException("Removed products cannot be changed.");

    const savedImages: StoredImage[] = [];
    try {
      for (const file of files) {
        savedImages.push(await this.imageStorage.saveImage(file, "/api/v1/seller/product-images"));
      }
      const lastImage = await this.prisma.productImage.aggregate({
        where: { productId: product.id },
        _max: { sortOrder: true },
      });
      await this.prisma.productImage.createMany({
        data: savedImages.map((image, index) => ({
          productId: product.id,
          imageUrl: image.url,
          isPrimary: product._count.images === 0 && index === 0,
          sortOrder: (lastImage._max.sortOrder ?? -1) + index + 1,
        })),
      });
      return { success: true, added: savedImages.length };
    } catch (error) {
      await Promise.all(savedImages.map((image) => this.imageStorage.removeImage(image)));
      throw error;
    }
  }

  @Patch("products/:id/stock")
  async updateProductStock(
    @Headers("authorization") authorization: string | undefined,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const userId = getUserIdFromAuthorization(authorization);
    if (!isRecord(body) || !("stockQuantity" in body)) {
      throw new BadRequestException("Enter a stock quantity.");
    }
    const stockQuantity = parseStockQuantity(body.stockQuantity);
    const seller = await this.prisma.sellerProfile.findUnique({
      where: { userId },
      select: { id: true, verificationStatus: true },
    });
    if (!seller || seller.verificationStatus !== "VERIFIED") {
      throw new ConflictException("An active business profile is required to update stock.");
    }
    return this.prisma.$transaction(async (transaction) => {
      const product = await transaction.product.findFirst({
        where: { id, sellerId: seller.id },
        select: {
          id: true,
          status: true,
          updatedAt: true,
          variants: { where: { variantName: "Size" }, select: { id: true } },
        },
      });
      if (!product) throw new NotFoundException("Product not found for this business.");
      if (product.status === "ARCHIVED") throw new ConflictException("Removed products cannot be changed.");
      if (product.variants.length > 0) {
        throw new BadRequestException("Update stock for each size separately.");
      }
      const updatedProduct = await transaction.product.updateMany({
        where: { id: product.id, status: { not: "ARCHIVED" }, updatedAt: product.updatedAt },
        data: { stockQuantity },
      });
      if (updatedProduct.count !== 1) {
        throw new ConflictException("Product changed. Refresh the dashboard and try again.");
      }
      return transaction.product.findUniqueOrThrow({
        where: { id: product.id },
        select: { id: true, stockQuantity: true },
      });
    });
  }

  @Patch("products/:id/variants/:variantId/stock")
  async updateProductVariantStock(
    @Headers("authorization") authorization: string | undefined,
    @Param("id") id: string,
    @Param("variantId") variantId: string,
    @Body() body: unknown,
  ) {
    const userId = getUserIdFromAuthorization(authorization);
    if (!isRecord(body) || !("stockQuantity" in body)) {
      throw new BadRequestException("Enter a stock quantity.");
    }
    const stockQuantity = parseStockQuantity(body.stockQuantity);
    const seller = await this.prisma.sellerProfile.findUnique({
      where: { userId },
      select: { id: true, verificationStatus: true },
    });
    if (!seller || seller.verificationStatus !== "VERIFIED") {
      throw new ConflictException("An active business profile is required to update stock.");
    }
    return this.prisma.$transaction(async (transaction) => {
      const product = await transaction.product.findFirst({
        where: { id, sellerId: seller.id },
        select: { id: true, status: true },
      });
      if (!product) throw new NotFoundException("Product not found for this business.");
      if (product.status === "ARCHIVED") throw new ConflictException("Removed products cannot be changed.");
      const variant = await transaction.productVariant.findFirst({
        where: { id: variantId, productId: product.id, variantName: "Size" },
        select: { id: true, stockQuantity: true },
      });
      if (!variant) throw new NotFoundException("Size not found for this product.");
      const difference = stockQuantity - variant.stockQuantity;
      const updatedProduct = await transaction.product.updateMany({
        where: {
          id: product.id,
          ...(difference > 0 ? { stockQuantity: { lte: 2147483647 - difference } } : {}),
        },
        data: { stockQuantity: { increment: difference } },
      });
      if (updatedProduct.count !== 1) {
        throw new ConflictException("The product stock changed. Refresh the dashboard and try again.");
      }
      const updatedVariant = await transaction.productVariant.updateMany({
        where: { id: variant.id, stockQuantity: variant.stockQuantity },
        data: { stockQuantity },
      });
      if (updatedVariant.count !== 1) {
        throw new ConflictException("This size stock changed. Refresh the dashboard and try again.");
      }
      const updatedProductStock = await transaction.product.findUniqueOrThrow({
        where: { id: product.id },
        select: { stockQuantity: true },
      });
      return { id: variant.id, stockQuantity, productStockQuantity: updatedProductStock.stockQuantity };
    });
  }

  @Patch("products/:id/price")
  async updateProductPrice(
    @Headers("authorization") authorization: string | undefined,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const userId = getUserIdFromAuthorization(authorization);
    if (!isRecord(body) || !("price" in body)) {
      throw new BadRequestException("Enter a product price.");
    }
    const price = parsePrice(body.price, "Price");
    const discountPrice = body.discountPrice === undefined || body.discountPrice === null ||
      body.discountPrice === "" ? null : parsePrice(body.discountPrice, "Discount price");
    if (discountPrice && discountPrice.gte(price)) {
      throw new BadRequestException("Discount price must be less than the regular price.");
    }

    const seller = await this.prisma.sellerProfile.findUnique({
      where: { userId },
      select: { id: true, verificationStatus: true },
    });
    if (!seller || seller.verificationStatus !== "VERIFIED") {
      throw new ConflictException("An active business profile is required to update prices.");
    }
    const product = await this.prisma.product.findFirst({
      where: { id, sellerId: seller.id },
      select: { id: true, status: true },
    });
    if (!product) throw new NotFoundException("Product not found for this business.");
    if (product.status === "ARCHIVED") throw new ConflictException("Removed products cannot be changed.");

    return this.prisma.product.update({
      where: { id: product.id },
      data: { price, discountPrice },
      select: { id: true, price: true, discountPrice: true },
    });
  }

  @Delete("products/:id")
  async removeProduct(
    @Headers("authorization") authorization: string | undefined,
    @Param("id") id: string,
  ) {
    const userId = getUserIdFromAuthorization(authorization);
    const seller = await this.prisma.sellerProfile.findUnique({
      where: { userId },
      select: { id: true, verificationStatus: true },
    });
    if (!seller || seller.verificationStatus !== "VERIFIED") {
      throw new ConflictException("An active business profile is required to remove products.");
    }
    const product = await this.prisma.product.findFirst({
      where: { id, sellerId: seller.id },
      select: { id: true, status: true },
    });
    if (!product) throw new NotFoundException("Product not found for this business.");
    if (product.status === "ARCHIVED") return { id: product.id, status: product.status };

    await this.prisma.$transaction(async (transaction) => {
      await transaction.featuredProduct.deleteMany({ where: { productId: product.id } });
      await transaction.product.update({
        where: { id: product.id },
        data: { status: "ARCHIVED" },
      });
    });
    return { id: product.id, status: "ARCHIVED" };
  }

  @Patch("products/:id/availability")
  async updateProductAvailability(
    @Headers("authorization") authorization: string | undefined,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const userId = getUserIdFromAuthorization(authorization);
    if (!isRecord(body) || typeof body.inStock !== "boolean") {
      throw new BadRequestException("Choose whether the product is in stock.");
    }

    const seller = await this.prisma.sellerProfile.findUnique({
      where: { userId },
      select: { id: true, verificationStatus: true },
    });
    if (!seller || seller.verificationStatus !== "VERIFIED") {
      throw new ConflictException("An active business profile is required to update product availability.");
    }

    const product = await this.prisma.product.findFirst({
      where: { id, sellerId: seller.id },
      select: { id: true, status: true },
    });
    if (!product) throw new NotFoundException("Product not found for this business.");
    if (product.status === "ARCHIVED") throw new ConflictException("Removed products cannot be changed.");
    if (product.status === "DRAFT" || product.status === "PENDING" || product.status === "REJECTED") {
      throw new ConflictException("Only admin-approved products can be published or hidden.");
    }

    const status = body.inStock ? "ACTIVE" : "INACTIVE";
    if (product.status === status) return product;

    return this.prisma.product.update({
      where: { id: product.id },
      data: { status },
      select: { id: true, status: true },
    });
  }

  @Get("product-images/:filename")
  @Header("Cache-Control", "public, max-age=31536000, immutable")
  @Header("X-Content-Type-Options", "nosniff")
  async getProductImage(@Param("filename") filename: string) {
    const match = filename.match(/^([0-9a-f-]{36})\.(jpg|png|webp)$/);
    if (!match) throw new BadRequestException("Invalid product image name.");
    const contentType = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" }[match[2]];
    try {
      return new StreamableFile(await readFile(this.imageStorage.getLocalImagePath(filename)), {
        type: contentType,
        disposition: "inline",
      });
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") {
        throw new NotFoundException("Product image not found.");
      }
      throw error;
    }
  }

  @Patch("orders/:id/confirm")
  async confirmSellerOrder(
    @Headers("authorization") authorization: string | undefined,
    @Param("id") id: string,
  ) {
    const userId = getUserIdFromAuthorization(authorization);
    const seller = await this.prisma.sellerProfile.findUnique({
      where: { userId },
      select: { id: true, verificationStatus: true },
    });
    if (!seller || seller.verificationStatus !== "VERIFIED") {
      throw new ConflictException("An active business profile is required to confirm orders.");
    }

    const sellerOrder = await this.prisma.sellerOrder.findFirst({
      where: { id, sellerId: seller.id },
      select: {
        id: true,
        orderId: true,
        status: true,
        order: {
          select: {
            paymentStatus: true,
            payments: { select: { paymentMethod: true }, take: 1 },
          },
        },
      },
    });
    if (!sellerOrder) throw new NotFoundException("Order not found for this business.");
    if (sellerOrder.status !== "PENDING") {
      throw new ConflictException("This order has already been processed.");
    }
    if (sellerOrder.order.payments[0]?.paymentMethod === "SSLCOMMERZ" &&
        sellerOrder.order.paymentStatus !== "PAID") {
      throw new ConflictException("Online payment must be verified before confirming this order.");
    }

    await this.prisma.$transaction(async (transaction) => {
      await transaction.sellerOrder.update({ where: { id }, data: { status: "CONFIRMED" } });
      await transaction.orderStatusHistory.create({
        data: {
          sellerOrderId: id,
          previousStatus: sellerOrder.status,
          newStatus: "CONFIRMED",
          changedBy: userId,
        },
      });
      const remainingOrders = await transaction.sellerOrder.findMany({
        where: { orderId: sellerOrder.orderId },
        select: { status: true },
      });
      if (remainingOrders.every((item) => item.status !== "PENDING")) {
        await transaction.order.update({ where: { id: sellerOrder.orderId }, data: { orderStatus: "CONFIRMED" } });
      }
    });

    return { id, status: "CONFIRMED" };
  }
}
