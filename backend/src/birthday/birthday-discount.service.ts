import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { BirthdayDiscountUsageStatus, Prisma } from "@prisma/client";
import { PrismaService } from "../prisma.service";

type DateParts = { year: number; month: number; day: number };
type BirthdayDataClient = Prisma.TransactionClient | PrismaService;

const settingsId = "default";

function isLeapYear(year: number) {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

function datePartsInTimeZone(value: Date, timeZone: string): DateParts {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(value);
  const getPart = (type: "year" | "month" | "day") => {
    const part = parts.find((item) => item.type === type)?.value;
    if (!part) throw new Error(`Could not determine the ${type} in timezone ${timeZone}.`);
    return Number(part);
  };
  return { year: getPart("year"), month: getPart("month"), day: getPart("day") };
}

export function parseDateOfBirth(value: unknown, currentDate: string): Date {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new BadRequestException("Enter your date of birth.");
  }
  const [year, month, day] = value.split("-").map(Number);
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > 31) {
    throw new BadRequestException("Enter a valid date of birth.");
  }
  const date = new Date(0);
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCFullYear(year, month - 1, day);
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    throw new BadRequestException("Enter a valid date of birth.");
  }
  if (value > currentDate) {
    throw new BadRequestException("Date of birth cannot be in the future.");
  }
  return date;
}

export function isBirthdayToday(dateOfBirth: Date, today: DateParts): boolean {
  const birthMonth = dateOfBirth.getUTCMonth() + 1;
  const birthDay = dateOfBirth.getUTCDate();
  const observedDay = birthMonth === 2 && birthDay === 29 && !isLeapYear(today.year) ? 28 : birthDay;
  return birthMonth === today.month && observedDay === today.day;
}

export function calculateBirthdayDiscount(subtotal: Prisma.Decimal, percentage: Prisma.Decimal) {
  if (subtotal.lte(0) || percentage.lte(0)) return new Prisma.Decimal(0);
  return new Prisma.Decimal(subtotal.mul(percentage).div(100).toFixed(2));
}

@Injectable()
export class BirthdayDiscountService {
  constructor(private readonly prisma: PrismaService) {}

  getTimeZone() {
    const configured = process.env.BIRTHDAY_TIME_ZONE?.trim() || process.env.TZ?.trim();
    const timeZone = configured || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    try {
      new Intl.DateTimeFormat("en-US", { timeZone });
    } catch {
      throw new Error("BIRTHDAY_TIME_ZONE must be a valid IANA timezone.");
    }
    return timeZone;
  }

  getToday(now = new Date()) {
    return datePartsInTimeZone(now, this.getTimeZone());
  }

  getTodayDateString(now = new Date()) {
    const { year, month, day } = this.getToday(now);
    return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  }

  getDatePolicy() {
    return { currentDate: this.getTodayDateString(), timeZone: this.getTimeZone() };
  }

  parseDateOfBirth(value: unknown, now = new Date()) {
    return parseDateOfBirth(value, this.getTodayDateString(now));
  }

  async getSettings(client: BirthdayDataClient = this.prisma) {
    return client.birthdayDiscountSettings.upsert({
      where: { id: settingsId },
      update: {},
      create: { id: settingsId },
    });
  }

  async getCustomerStatus(customerId: string) {
    const [customer, settings] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: customerId },
        select: { dateOfBirth: true },
      }),
      this.getSettings(),
    ]);
    if (!customer) throw new NotFoundException("Customer account not found.");
    const today = this.getToday();
    const currentDate = `${String(today.year).padStart(4, "0")}-${String(today.month).padStart(2, "0")}-${String(today.day).padStart(2, "0")}`;
    const birthdayYear = today.year;
    const usage = await this.prisma.birthdayDiscountUsage.findFirst({
      where: {
        customerId,
        birthdayYear,
        status: { in: [BirthdayDiscountUsageStatus.RESERVED, BirthdayDiscountUsageStatus.USED] },
      },
      select: { status: true },
    });
    const birthdayToday = Boolean(customer.dateOfBirth && isBirthdayToday(customer.dateOfBirth, today));
    const available = Boolean(settings.enabled && customer.dateOfBirth && birthdayToday && !usage);
    return {
      enabled: settings.enabled,
      percentage: settings.percentage.toString(),
      minimumSubtotal: settings.minimumSubtotal.toString(),
      timeZone: this.getTimeZone(),
      currentDate,
      birthdayToday,
      available,
      status: !settings.enabled
        ? "DISABLED"
        : !customer.dateOfBirth
          ? "DOB_REQUIRED"
          : !birthdayToday
            ? "NOT_BIRTHDAY"
            : usage?.status || "AVAILABLE",
    };
  }

  async updateCustomerDateOfBirth(customerId: string, value: unknown) {
    const dateOfBirth = this.parseDateOfBirth(value);
    const updated = await this.prisma.user.updateMany({
      where: { id: customerId, dateOfBirth: null },
      data: { dateOfBirth },
    });
    if (updated.count !== 1) {
      const customer = await this.prisma.user.findUnique({
        where: { id: customerId },
        select: { id: true },
      });
      if (!customer) throw new NotFoundException("Customer account not found.");
      throw new BadRequestException("Your date of birth has already been saved and cannot be changed.");
    }
    return { dateOfBirth, birthdayDiscount: await this.getCustomerStatus(customerId) };
  }

  async correctCustomerDateOfBirth(customerId: string, value: unknown) {
    const dateOfBirth = this.parseDateOfBirth(value);
    try {
      const customer = await this.prisma.user.update({
        where: { id: customerId },
        data: { dateOfBirth },
        select: { id: true, name: true, email: true, dateOfBirth: true },
      });
      return customer;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025") {
        throw new NotFoundException("Customer account not found.");
      }
      throw error;
    }
  }

  async searchCustomers(query: string) {
    const search = query.trim();
    if (search.length < 2) return [];
    const customers = await this.prisma.user.findMany({
      where: {
        roles: { some: { role: "CUSTOMER" } },
        OR: [
          { name: { contains: search, mode: "insensitive" } },
          { email: { contains: search, mode: "insensitive" } },
        ],
      },
      orderBy: { name: "asc" },
      take: 20,
      select: { id: true, name: true, email: true, dateOfBirth: true },
    });
    return customers.map((customer) => ({
      ...customer,
      dateOfBirth: customer.dateOfBirth?.toISOString().slice(0, 10) || null,
    }));
  }

  async updateSettings(values: Record<string, unknown>) {
    const enabled = values.enabled;
    const percentage = values.percentage;
    const minimumSubtotal = values.minimumSubtotal;
    if (typeof enabled !== "boolean") {
      throw new BadRequestException("Choose whether the birthday discount is enabled.");
    }
    if (typeof percentage !== "number" || !Number.isFinite(percentage) || percentage < 0.01 || percentage > 100) {
      throw new BadRequestException("Discount percentage must be greater than 0 and no more than 100.");
    }
    if (typeof minimumSubtotal !== "number" || !Number.isFinite(minimumSubtotal) ||
        minimumSubtotal < 0 || minimumSubtotal > 10000000) {
      throw new BadRequestException("Minimum subtotal must be between 0 and 10,000,000.");
    }
    const data = {
      enabled,
      percentage: new Prisma.Decimal(percentage.toFixed(2)),
      minimumSubtotal: new Prisma.Decimal(minimumSubtotal.toFixed(2)),
    };
    return this.prisma.birthdayDiscountSettings.upsert({
      where: { id: settingsId },
      update: data,
      create: { id: settingsId, ...data },
    });
  }

  async getAdminOverview() {
    const today = this.getToday();
    const currentYearStart = new Date(Date.UTC(today.year, today.month - 1, today.day));
    const customers = await this.prisma.user.findMany({
      where: {
        dateOfBirth: { not: null },
        roles: { some: { role: "CUSTOMER" } },
      },
      select: { id: true, name: true, email: true, dateOfBirth: true },
    });
    const upcomingBirthdays = customers.flatMap((customer) => {
      if (!customer.dateOfBirth) return [];
      const birthMonth = customer.dateOfBirth.getUTCMonth() + 1;
      const birthDay = customer.dateOfBirth.getUTCDate();
      for (let daysUntil = 0; daysUntil <= 30; daysUntil++) {
        const target = new Date(currentYearStart.getTime() + daysUntil * 86400000);
        const targetMonth = target.getUTCMonth() + 1;
        const targetDay = target.getUTCDate();
        const observedFeb29 = birthMonth === 2 && birthDay === 29 &&
          !isLeapYear(target.getUTCFullYear()) && targetMonth === 2 && targetDay === 28;
        if ((birthMonth === targetMonth && birthDay === targetDay) || observedFeb29) {
          return [{
            id: customer.id,
            name: customer.name,
            email: customer.email,
            dateOfBirth: customer.dateOfBirth.toISOString().slice(0, 10),
            daysUntil,
          }];
        }
      }
      return [];
    }).sort((left, right) => left.daysUntil - right.daysUntil || left.name.localeCompare(right.name));

    const [settings, totals, usageHistory] = await Promise.all([
      this.getSettings(),
      this.prisma.birthdayDiscountUsage.aggregate({
        where: { status: BirthdayDiscountUsageStatus.USED },
        _count: { _all: true },
        _sum: { discountAmount: true },
      }),
      this.prisma.birthdayDiscountUsage.findMany({
        orderBy: { reservedAt: "desc" },
        take: 100,
        include: {
          customer: { select: { name: true, email: true } },
          order: { select: { orderNumber: true } },
        },
      }),
    ]);
    return {
      settings,
      timeZone: this.getTimeZone(),
      currentDate: this.getTodayDateString(),
      totalDiscountsGiven: totals._count._all,
      totalDiscountAmount: (totals._sum.discountAmount || new Prisma.Decimal(0)).toString(),
      upcomingBirthdays,
      usageHistory,
    };
  }
}
