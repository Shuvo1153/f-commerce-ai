import { ForbiddenException } from "@nestjs/common";
import { getUserIdFromAuthorization } from "./access-token";
import { PrismaService } from "../prisma.service";

export async function requireAdminUser(prisma: PrismaService, authorization?: string) {
  const userId = getUserIdFromAuthorization(authorization, "Sign in with an admin account.");
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { status: true, roles: { where: { role: "ADMIN" }, select: { id: true }, take: 1 } },
  });
  if (!user || user.status !== "ACTIVE") {
    throw new ForbiddenException("An active admin account is required.");
  }
  if (user.roles.length === 0) throw new ForbiddenException("An admin account is required.");
  return userId;
}
