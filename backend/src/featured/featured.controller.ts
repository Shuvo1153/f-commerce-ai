import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  NotFoundException,
  Param,
  Patch,
  Post,
  Put,
} from "@nestjs/common";
import { requireAdminUser } from "../auth/admin-access";
import { PrismaService } from "../prisma.service";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseIdList(value: unknown, field: string): string[] {
  if (!Array.isArray(value) || value.length > 50 ||
      value.some((id) => typeof id !== "string" || !id.trim()) ||
      new Set(value).size !== value.length) {
    throw new BadRequestException(`${field} must be a list of up to 50 unique IDs.`);
  }
  return value;
}

@Controller("featured")
export class FeaturedController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  listPublicSections() {
    return this.prisma.featuredSection.findMany({
      where: {
        products: {
          some: { product: { status: "ACTIVE", stockQuantity: { gt: 0 } } },
        },
      },
      orderBy: { sortOrder: "asc" },
      select: {
        id: true,
        title: true,
        sortOrder: true,
        products: {
          where: { product: { status: "ACTIVE", stockQuantity: { gt: 0 } } },
          orderBy: { sortOrder: "asc" },
          select: {
            product: {
              select: {
                id: true,
                name: true,
                brand: true,
                description: true,
                price: true,
                discountPrice: true,
                images: {
                  orderBy: { sortOrder: "asc" },
                  select: { id: true, imageUrl: true, isPrimary: true, sortOrder: true },
                },
                category: { select: { name: true } },
                seller: { select: { businessName: true } },
              },
            },
          },
        },
      },
    });
  }

  @Get("admin")
  async getAdminData(@Headers("authorization") authorization?: string) {
    await requireAdminUser(this.prisma, authorization);
    const [sections, products] = await Promise.all([
      this.prisma.featuredSection.findMany({
        orderBy: { sortOrder: "asc" },
        select: {
          id: true,
          title: true,
          sortOrder: true,
          products: {
            orderBy: { sortOrder: "asc" },
            select: {
              id: true,
              product: {
                select: {
                  id: true,
                  name: true,
                  brand: true,
                  status: true,
                  stockQuantity: true,
                  images: { orderBy: { sortOrder: "asc" }, select: { imageUrl: true } },
                },
              },
            },
          },
        },
      }),
      this.prisma.product.findMany({
        where: { status: "ACTIVE", stockQuantity: { gt: 0 } },
        orderBy: { createdAt: "desc" },
        select: { id: true, name: true, brand: true, stockQuantity: true },
      }),
    ]);
    return { sections, products };
  }

  @Post("admin/sections")
  async createSection(
    @Headers("authorization") authorization: string | undefined,
    @Body() body: unknown,
  ) {
    await requireAdminUser(this.prisma, authorization);
    if (!isRecord(body) || typeof body.title !== "string") {
      throw new BadRequestException("Enter a section title.");
    }
    const title = body.title.trim();
    if (!title || title.length > 100) {
      throw new BadRequestException("Section title must contain 1 to 100 characters.");
    }
    const lastSection = await this.prisma.featuredSection.aggregate({ _max: { sortOrder: true } });
    return this.prisma.featuredSection.create({
      data: { title, sortOrder: (lastSection._max.sortOrder ?? -1) + 1 },
      select: { id: true, title: true, sortOrder: true, products: true },
    });
  }

  @Patch("admin/sections/:id")
  async updateSection(
    @Headers("authorization") authorization: string | undefined,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    await requireAdminUser(this.prisma, authorization);
    if (!isRecord(body) || typeof body.title !== "string") {
      throw new BadRequestException("Enter a section title.");
    }
    const title = body.title.trim();
    if (!title || title.length > 100) {
      throw new BadRequestException("Section title must contain 1 to 100 characters.");
    }
    const result = await this.prisma.featuredSection.updateMany({ where: { id }, data: { title } });
    if (result.count === 0) throw new NotFoundException("Featured section not found.");
    return this.prisma.featuredSection.findUniqueOrThrow({
      where: { id },
      select: { id: true, title: true, sortOrder: true },
    });
  }

  @Delete("admin/sections/:id")
  async deleteSection(
    @Headers("authorization") authorization: string | undefined,
    @Param("id") id: string,
  ) {
    await requireAdminUser(this.prisma, authorization);
    const result = await this.prisma.featuredSection.deleteMany({ where: { id } });
    if (result.count === 0) throw new NotFoundException("Featured section not found.");
    return { success: true };
  }

  @Put("admin/sections/order")
  async reorderSections(
    @Headers("authorization") authorization: string | undefined,
    @Body() body: unknown,
  ) {
    await requireAdminUser(this.prisma, authorization);
    const sectionIds = parseIdList(isRecord(body) ? body.sectionIds : undefined, "Section order");
    const existing = await this.prisma.featuredSection.findMany({ select: { id: true } });
    if (existing.length !== sectionIds.length ||
        existing.some(({ id }) => !sectionIds.includes(id))) {
      throw new BadRequestException("Section order must include every current section exactly once.");
    }
    await this.prisma.$transaction(
      sectionIds.map((id, sortOrder) => this.prisma.featuredSection.update({
        where: { id },
        data: { sortOrder },
      })),
    );
    return { success: true };
  }

  @Put("admin/sections/:id/products")
  async setSectionProducts(
    @Headers("authorization") authorization: string | undefined,
    @Param("id") sectionId: string,
    @Body() body: unknown,
  ) {
    await requireAdminUser(this.prisma, authorization);
    const productIds = parseIdList(isRecord(body) ? body.productIds : undefined, "Product order");
    if (!await this.prisma.featuredSection.findUnique({ where: { id: sectionId }, select: { id: true } })) {
      throw new NotFoundException("Featured section not found.");
    }
    if (productIds.length > 0) {
      const eligibleCount = await this.prisma.product.count({
        where: { id: { in: productIds }, status: "ACTIVE", stockQuantity: { gt: 0 } },
      });
      if (eligibleCount !== productIds.length) {
        throw new BadRequestException("Featured products must be active and in stock.");
      }
    }

    await this.prisma.$transaction(async (transaction) => {
      await transaction.featuredProduct.deleteMany({ where: { sectionId } });
      if (productIds.length > 0) {
        await transaction.featuredProduct.createMany({
          data: productIds.map((productId, sortOrder) => ({ sectionId, productId, sortOrder })),
        });
      }
    });
    return { success: true };
  }
}
