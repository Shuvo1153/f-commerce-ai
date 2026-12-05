import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Patch,
  Query,
} from "@nestjs/common";
import { PrismaService } from "../prisma.service";
import { requireAdminUser } from "../auth/admin-access";
import { BirthdayDiscountService } from "./birthday-discount.service";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

@Controller("birthday-discounts")
export class BirthdayDiscountController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly birthdayDiscount: BirthdayDiscountService,
  ) {}

  @Get("date-policy")
  getDatePolicy() {
    return this.birthdayDiscount.getDatePolicy();
  }

  @Get("admin")
  async getAdminOverview(@Headers("authorization") authorization?: string) {
    await requireAdminUser(this.prisma, authorization);
    return this.birthdayDiscount.getAdminOverview();
  }

  @Get("admin/customers")
  async searchCustomers(
    @Headers("authorization") authorization: string | undefined,
    @Query("q") query = "",
  ) {
    await requireAdminUser(this.prisma, authorization);
    return this.birthdayDiscount.searchCustomers(query);
  }

  @Patch("admin/settings")
  async updateSettings(
    @Headers("authorization") authorization: string | undefined,
    @Body() body: unknown,
  ) {
    await requireAdminUser(this.prisma, authorization);
    if (!isRecord(body)) throw new BadRequestException("Birthday discount settings are required.");
    return this.birthdayDiscount.updateSettings(body);
  }

  @Patch("admin/customers/:id/date-of-birth")
  async correctDateOfBirth(
    @Headers("authorization") authorization: string | undefined,
    @Param("id") customerId: string,
    @Body() body: unknown,
  ) {
    await requireAdminUser(this.prisma, authorization);
    if (!isRecord(body)) throw new BadRequestException("A date of birth is required.");
    return this.birthdayDiscount.correctCustomerDateOfBirth(customerId, body.dateOfBirth);
  }
}
