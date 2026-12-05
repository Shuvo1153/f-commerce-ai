import "reflect-metadata";
import { RequestMethod } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";

function normalizeOrigin(value: string, requireHttps: boolean): string {
  const errorMessage = requireHttps
    ? "FRONTEND_URL and CORS_ORIGINS must contain absolute HTTPS origins in production."
    : "FRONTEND_URL and CORS_ORIGINS must contain absolute HTTP(S) origins.";
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(errorMessage);
  }
  if ((url.protocol !== "http:" && url.protocol !== "https:") ||
      (requireHttps && url.protocol !== "https:") ||
      url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new Error(errorMessage);
  }
  return url.origin;
}

const isProduction = process.env.NODE_ENV === "production";
const configuredOrigins = [
  process.env.FRONTEND_URL,
  ...(process.env.CORS_ORIGINS || "").split(","),
].map((origin) => origin?.trim()).filter((origin): origin is string => Boolean(origin));
const allowedOrigins = new Set([
  ...configuredOrigins.map((origin) => normalizeOrigin(origin, isProduction)),
  ...(isProduction ? [] : ["http://localhost:3000", "http://127.0.0.1:3000"]),
]);

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.enableCors({
    origin: (origin, callback) => {
      callback(null, !origin || allowedOrigins.has(origin));
    },
    credentials: true,
  });
  app.setGlobalPrefix("api/v1", {
    exclude: [{ path: "/", method: RequestMethod.GET }],
  });
  const port = Number(process.env.PORT || 3001);
  await app.listen(port, "0.0.0.0");
  console.log(`F-Commerce API listening on port ${port}`);
}
bootstrap();

