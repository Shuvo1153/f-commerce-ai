const isDevelopment = process.env.NODE_ENV === "development";
const configuredBackendUrl = process.env.BACKEND_URL?.trim();
const backendValue = configuredBackendUrl || (isDevelopment ? "http://localhost:3001" : "");

if (!backendValue) {
  throw new Error("Set BACKEND_URL to the Render API origin before building the production storefront.");
}

let normalizedBackendUrl;
try {
  const url = new URL(backendValue);
  if ((url.protocol !== "http:" && url.protocol !== "https:") ||
      url.username || url.password || url.pathname !== "/" || url.search || url.hash ||
      (!isDevelopment && url.protocol !== "https:")) {
    throw new Error();
  }
  normalizedBackendUrl = url.origin;
} catch {
  throw new Error("BACKEND_URL must be an absolute HTTPS origin for production builds.");
}

module.exports = {
  distDir: process.env.NODE_ENV === "development" ? "dev-build" : ".next",
  async rewrites() {
    return [
      {
        source: "/api/v1/:path*",
        destination: `${normalizedBackendUrl}/api/v1/:path*`,
      },
    ];
  },
};
