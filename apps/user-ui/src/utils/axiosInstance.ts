import { createApiClient } from "packages/utils/http";

const axiosInstance = createApiClient({
  baseURL: process.env.NEXT_PUBLIC_SERVER_URI,
  refreshPath: "/api/refresh-token",
  noRefreshPaths: [
    "/api/user-registration",
    "/api/verify-user",
    "/api/login-user",
    "/api/refresh-token",
    "/api/forgot-password-user",
    "/api/verify-forgot-password-user",
    "/api/reset-password-user",
  ],
});

export default axiosInstance;
