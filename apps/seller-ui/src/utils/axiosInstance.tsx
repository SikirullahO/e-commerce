import { createApiClient } from "packages/utils/http";

const axiosInstance = createApiClient({
  baseURL: process.env.NEXT_PUBLIC_SERVER_URI,
  refreshPath: "/api/refresh-token-seller",
  noRefreshPaths: [
    "/api/seller-registration",
    "/api/verify-seller",
    "/api/login-seller",
    "/api/refresh-token-seller",
    "/api/forgot-password-seller",
    "/api/verify-forgot-password-seller",
    "/api/reset-password-seller",
  ],
});

export default axiosInstance;
