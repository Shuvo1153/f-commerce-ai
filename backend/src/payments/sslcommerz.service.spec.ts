import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { PrismaService } from "../prisma.service";
import { SslcommerzService } from "./sslcommerz.service";

const configVariables = [
  "SSLCOMMERZ_STORE_ID",
  "SSLCOMMERZ_STORE_PASSWORD",
  "SSLCOMMERZ_IS_LIVE",
  "PUBLIC_BACKEND_URL",
  "FRONTEND_URL",
] as const;

function withConfig(values: Partial<Record<typeof configVariables[number], string>>, run: () => void) {
  const previous = Object.fromEntries(configVariables.map((name) => [name, process.env[name]]));
  for (const name of configVariables) {
    const value = values[name];
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  try {
    run();
  } finally {
    for (const name of configVariables) {
      const value = previous[name];
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

describe("SSLCommerz availability", () => {
  const service = new SslcommerzService({} as PrismaService);

  it("reports unavailable when required settings are missing", () => {
    withConfig({}, () => assert.equal(service.isConfigured(), false));
  });

  it("reports available when sandbox settings are complete", () => {
    withConfig({
      SSLCOMMERZ_STORE_ID: "sandbox-store",
      SSLCOMMERZ_STORE_PASSWORD: "sandbox-password",
      SSLCOMMERZ_IS_LIVE: "false",
      PUBLIC_BACKEND_URL: "http://localhost:3001",
      FRONTEND_URL: "http://localhost:3000",
    }, () => assert.equal(service.isConfigured(), true));
  });
});
