export const authServiceUrl = (
  process.env.AUTH_SERVICE_URL || "http://localhost:6001"
).replace(/\/+$/, "");
