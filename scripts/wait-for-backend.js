const http = require("node:http");

const port = Number(process.env.PORT || 3001);
const timeoutMs = 90000;
const startedAt = Date.now();

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error("PORT must be a valid TCP port before the storefront can start.");
  process.exit(1);
}

const healthUrl = new URL(`http://127.0.0.1:${port}/api/v1/health`);

function retry(reason) {
  if (Date.now() - startedAt >= timeoutMs) {
    console.error(`Backend did not become ready at ${healthUrl} within 90 seconds. Last check: ${reason}`);
    process.exitCode = 1;
    return;
  }
  setTimeout(checkBackend, 500);
}

function checkBackend() {
  const request = http.get(healthUrl, (response) => {
    let responseBody = "";
    response.setEncoding("utf8");
    response.on("data", (chunk) => { responseBody += chunk; });
    response.on("end", () => {
      let health;
      try {
        health = JSON.parse(responseBody);
      } catch {
        retry("health endpoint returned invalid JSON");
        return;
      }
      if (response.statusCode === 200 && health.status === "ok") {
        console.log("Backend is ready; starting the storefront.");
        return;
      }
      retry(`health endpoint returned HTTP ${response.statusCode}`);
    });
  });
  request.setTimeout(3000, () => request.destroy(new Error("health check timed out")));
  request.on("error", (error) => retry(error.message));
}

checkBackend();
