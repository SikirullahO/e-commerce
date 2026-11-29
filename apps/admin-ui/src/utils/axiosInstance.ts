import { createApiClient } from "packages/utils/http";

/** API client for the admin app: renews the admin session once when it expires. */
const axiosInstance = createApiClient({
  baseURL: process.env.NEXT_PUBLIC_SERVER_URI,
  refreshPath: "/api/refresh-token-admin",
  noRefreshPaths: ["/api/login-admin", "/api/refresh-token-admin"],
});

export default axiosInstance;
