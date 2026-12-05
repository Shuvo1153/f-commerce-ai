import {
  BadRequestException,
  ConflictException,
  Controller,
  Get,
  Header,
  Headers,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  Param,
  Patch,
  Post,
  Put,
  StreamableFile,
  UnauthorizedException,
  UploadedFile,
  UseInterceptors,
  Body,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { Prisma } from "@prisma/client";
import { createHmac, timingSafeEqual } from "crypto";
import { readFile } from "fs/promises";
import * as bcrypt from "bcryptjs";
import { PrismaService } from "../prisma.service";
import { getUserIdFromAuthorization } from "./access-token";
import { requireAdminUser } from "./admin-access";
import { ImageStorageService } from "../storage/image-storage.service";
import { BirthdayDiscountService } from "../birthday/birthday-discount.service";

type AuthUser = {
  id: string;
  name: string;
  email: string;
  role: "CUSTOMER" | "ADMIN";
};

@Controller("auth")
export class AuthController {
  private readonly logger = new Logger(AuthController.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly imageStorage: ImageStorageService,
    private readonly birthdayDiscount: BirthdayDiscountService,
  ) {}

  @Post("register")
  async register(@Body() body: { name?: string; email?: string; password?: string; dateOfBirth?: string }) {
    const name = body.name?.trim();
    const email = body.email?.trim().toLowerCase();
    const password = body.password;
    const dateOfBirth = this.birthdayDiscount.parseDateOfBirth(body.dateOfBirth);

    if (!name || !email || !password) {
      throw new BadRequestException("Name, email, and password are required.");
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new BadRequestException("Enter a valid email address.");
    }
    if (password.length < 8) {
      throw new BadRequestException("Password must be at least 8 characters.");
    }

    const passwordHash = await bcrypt.hash(password, 12);
    try {
      const user = await this.prisma.user.create({
        data: {
          name,
          email,
          dateOfBirth,
          passwordHash,
          roles: { create: { role: "CUSTOMER" } },
        },
        select: { id: true, name: true, email: true },
      });
      const authUser: AuthUser = { ...user, role: "CUSTOMER" };
      return { accessToken: this.createAccessToken(authUser), user: authUser };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        throw new ConflictException("An account with this email already exists.");
      }
      throw error;
    }
  }

  @Post("login")
  async login(@Body() body: { email?: string; password?: string }) {
    const email = body.email?.trim().toLowerCase();
    const password = body.password;
    if (!email || !password) {
      throw new BadRequestException("Email and password are required.");
    }

    const user = await this.prisma.user.findUnique({
      where: { email },
      select: {
        id: true,
        name: true,
        email: true,
        passwordHash: true,
        status: true,
        roles: { where: { role: "ADMIN" }, select: { id: true }, take: 1 },
      },
    });
    if (!user || user.status !== "ACTIVE" || !(await bcrypt.compare(password, user.passwordHash))) {
      throw new UnauthorizedException("Email or password is incorrect.");
    }

    const authUser: AuthUser = {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.roles.length > 0 ? "ADMIN" : "CUSTOMER",
    };
    return { accessToken: this.createAccessToken(authUser), user: authUser };
  }

  @Get("admin-bootstrap-status")
  async getAdminBootstrapStatus() {
    const adminCount = await this.prisma.userRole.count({ where: { role: "ADMIN" } });
    const bootstrapKey = process.env.ADMIN_BOOTSTRAP_KEY?.trim();
    return {
      enabled: adminCount === 0 && Boolean(bootstrapKey && bootstrapKey.length >= 32 && bootstrapKey.length <= 256),
    };
  }

  @Post("admins/bootstrap")
  async bootstrapFirstAdmin(@Body() body: unknown) {
    const expectedKey = process.env.ADMIN_BOOTSTRAP_KEY?.trim();
    if (!expectedKey || expectedKey.length < 32 || expectedKey.length > 256 ||
        typeof body !== "object" || body === null || Array.isArray(body)) {
      throw new UnauthorizedException("Initial admin setup is unavailable or the setup key is invalid.");
    }

    const values = body as Record<string, unknown>;
    const suppliedKey = typeof values.setupKey === "string" && values.setupKey.length <= 256
      ? values.setupKey
      : "";
    const expectedBytes = Buffer.from(expectedKey);
    const suppliedBytes = Buffer.from(suppliedKey);
    if (expectedBytes.length !== suppliedBytes.length ||
        !timingSafeEqual(expectedBytes, suppliedBytes)) {
      throw new UnauthorizedException("Initial admin setup is unavailable or the setup key is invalid.");
    }

    const name = typeof values.name === "string" ? values.name.trim() : "";
    const email = typeof values.email === "string" ? values.email.trim().toLowerCase() : "";
    const password = typeof values.password === "string" ? values.password : "";
    if (name.length < 2 || name.length > 100) {
      throw new BadRequestException("Name must contain 2 to 100 characters.");
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
      throw new BadRequestException("Enter a valid email address.");
    }
    if (password.length < 12 || password.length > 128) {
      throw new BadRequestException("Admin passwords must contain 12 to 128 characters.");
    }

    const passwordHash = await bcrypt.hash(password, 12);
    try {
      const user = await this.prisma.$transaction(async (transaction) => {
        await transaction.$queryRaw`SELECT true AS locked FROM (SELECT pg_advisory_xact_lock(650041930)) AS lock`;
        if (await transaction.userRole.count({ where: { role: "ADMIN" } }) > 0) {
          throw new ConflictException("Initial admin setup has already been completed.");
        }
        return transaction.user.create({
          data: {
            name,
            email,
            passwordHash,
            roles: { create: [{ role: "CUSTOMER" }, { role: "ADMIN" }] },
          },
          select: { id: true, name: true, email: true },
        });
      });
      const authUser: AuthUser = { ...user, role: "ADMIN" };
      return { accessToken: this.createAccessToken(authUser), user: authUser };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        throw new ConflictException("An account with this email already exists.");
      }
      throw error;
    }
  }

  @Post("admins")
  async createAdminAccount(
    @Headers("authorization") authorization: string | undefined,
    @Body() body: unknown,
  ) {
    await requireAdminUser(this.prisma, authorization);
    if (typeof body !== "object" || body === null || Array.isArray(body)) {
      throw new BadRequestException("Admin account details are required.");
    }
    const values = body as Record<string, unknown>;
    const name = typeof values.name === "string" ? values.name.trim() : "";
    const email = typeof values.email === "string" ? values.email.trim().toLowerCase() : "";
    const password = typeof values.password === "string" ? values.password : "";
    if (name.length < 2 || name.length > 100) {
      throw new BadRequestException("Name must contain 2 to 100 characters.");
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
      throw new BadRequestException("Enter a valid email address.");
    }
    if (password.length < 12 || password.length > 128) {
      throw new BadRequestException("Admin passwords must contain 12 to 128 characters.");
    }

    const passwordHash = await bcrypt.hash(password, 12);
    try {
      const user = await this.prisma.user.create({
        data: {
          name,
          email,
          passwordHash,
          roles: { create: [{ role: "CUSTOMER" }, { role: "ADMIN" }] },
        },
        select: { id: true, name: true, email: true },
      });
      return { ...user, role: "ADMIN" as const };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        throw new ConflictException("An account with this email already exists.");
      }
      throw error;
    }
  }

  @Post("logout")
  logout() {
    return { success: true };
  }

  @Get("me")
  async profile(@Headers("authorization") authorization?: string) {
    const userId = getUserIdFromAuthorization(authorization);
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        name: true,
        email: true,
        avatarUrl: true,
        phone: true,
        dateOfBirth: true,
        createdAt: true,
        addresses: {
          where: { isDefault: true },
          select: {
            id: true,
            fullName: true,
            phone: true,
            addressLine: true,
            city: true,
            postalCode: true,
            country: true,
          },
          take: 1,
        },
      },
    });
    if (!user) throw new UnauthorizedException("Your session is no longer valid. Please sign in again.");
    return {
      ...user,
      defaultAddress: user.addresses[0] || null,
      birthdayDiscount: await this.birthdayDiscount.getCustomerStatus(userId),
    };
  }

  @Patch("me/date-of-birth")
  async setDateOfBirth(
    @Headers("authorization") authorization: string | undefined,
    @Body() body: { dateOfBirth?: unknown },
  ) {
    const userId = getUserIdFromAuthorization(authorization);
    return this.birthdayDiscount.updateCustomerDateOfBirth(userId, body?.dateOfBirth);
  }

  @Post("me/avatar")
  @UseInterceptors(FileInterceptor("image", {
    limits: { fileSize: 5 * 1024 * 1024, files: 1 },
    fileFilter: (_request, file, callback) => {
      if (!["image/jpeg", "image/png", "image/webp"].includes(file.mimetype)) {
        callback(new BadRequestException("Upload a JPEG, PNG, or WebP profile photo."), false);
        return;
      }
      callback(null, true);
    },
  }))
  async updateAvatar(
    @Headers("authorization") authorization: string | undefined,
    @UploadedFile() file?: { buffer: Buffer; mimetype: string },
  ) {
    const userId = getUserIdFromAuthorization(authorization);
    if (!file) throw new BadRequestException("Choose a profile photo to upload.");

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { avatarUrl: true },
    });
    if (!user) throw new UnauthorizedException("Your session is no longer valid. Please sign in again.");

    const image = await this.imageStorage.saveImage(file, "/api/v1/auth/avatar-images", "avatars");
    let updatedUser: { avatarUrl: string | null };
    try {
      updatedUser = await this.prisma.user.update({
        where: { id: userId },
        data: { avatarUrl: image.url },
        select: { avatarUrl: true },
      });
    } catch (error) {
      try {
        await this.imageStorage.removeImage(image);
      } catch (cleanupError) {
        this.logger.error("Could not remove a profile photo after its database update failed.", cleanupError);
      }
      throw error;
    }

    if (user.avatarUrl && user.avatarUrl !== image.url) {
      try {
        await this.imageStorage.removeImageByUrl(user.avatarUrl, "/api/v1/auth/avatar-images", "avatars");
      } catch (cleanupError) {
        this.logger.warn(`The new profile photo was saved, but the previous photo could not be removed: ${
          cleanupError instanceof Error ? cleanupError.message : String(cleanupError)
        }`);
      }
    }
    return updatedUser;
  }

  @Get("avatar-images/:filename")
  @Header("Cache-Control", "public, max-age=31536000, immutable")
  @Header("X-Content-Type-Options", "nosniff")
  async getAvatarImage(@Param("filename") filename: string) {
    const match = filename.match(/^([0-9a-f-]{36})\.(jpg|png|webp)$/);
    if (!match) throw new BadRequestException("Invalid profile photo name.");
    const contentType = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" }[match[2]];
    try {
      return new StreamableFile(await readFile(this.imageStorage.getLocalImagePath(filename)), {
        type: contentType,
        disposition: "inline",
      });
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") {
        throw new NotFoundException("Profile photo not found.");
      }
      throw error;
    }
  }

  @Patch("me")
  async updateProfile(
    @Headers("authorization") authorization: string | undefined,
    @Body() body: { name?: string; phone?: string | null },
  ) {
    const userId = getUserIdFromAuthorization(authorization);
    const data: { name?: string; phone?: string | null } = {};
    if (body.name !== undefined) {
      const name = body.name.trim();
      if (name.length < 2) throw new BadRequestException("Name must contain at least 2 characters.");
      data.name = name;
    }
    if (body.phone !== undefined) {
      const phone = body.phone?.trim() || null;
      if (phone && phone.length > 30) throw new BadRequestException("Phone number is too long.");
      data.phone = phone;
    }
    if (Object.keys(data).length === 0) {
      throw new BadRequestException("Provide a name or phone number to update.");
    }
    return this.prisma.user.update({
      where: { id: userId },
      data,
      select: { id: true, name: true, email: true, phone: true },
    });
  }

  @Put("me/address")
  async saveDefaultAddress(
    @Headers("authorization") authorization: string | undefined,
    @Body() body: {
      fullName?: string;
      phone?: string;
      addressLine?: string;
      city?: string;
      postalCode?: string;
      country?: string;
    },
  ) {
    const userId = getUserIdFromAuthorization(authorization);
    const fullName = body.fullName?.trim();
    const phone = body.phone?.trim();
    const addressLine = body.addressLine?.trim();
    const city = body.city?.trim();
    const postalCode = body.postalCode?.trim();
    const country = body.country?.trim() || "Bangladesh";
    if (!fullName || !phone || !addressLine || !city || !postalCode) {
      throw new BadRequestException("Name, phone, street address, city, and postal code are required.");
    }
    const address = { fullName, phone, addressLine, city, postalCode, country, isDefault: true };
    const existing = await this.prisma.address.findFirst({ where: { userId, isDefault: true } });
    if (existing) {
      return this.prisma.address.update({ where: { id: existing.id }, data: address });
    }
    return this.prisma.address.create({ data: { ...address, userId } });
  }

  private createAccessToken(user: AuthUser) {
    const secret = process.env.JWT_SECRET;
    if (!secret) {
      throw new InternalServerErrorException("JWT_SECRET is not configured.");
    }
    const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
    const payload = Buffer.from(JSON.stringify({
      sub: user.id,
      email: user.email,
      role: user.role,
      exp: Math.floor(Date.now() / 1000) + 60 * 60 * 24,
    })).toString("base64url");
    const unsignedToken = `${header}.${payload}`;
    const signature = createHmac("sha256", secret).update(unsignedToken).digest("base64url");
    return `${unsignedToken}.${signature}`;
  }
}
