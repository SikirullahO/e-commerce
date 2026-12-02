import { createApiClient } from "packages/utils/http";
import { isMainHost, mainHosts } from "./main-hosts";

// On a shop's own domain the page never sends the visitor's Ebuy session
// (the API refuses credentials from those sites); signing in and buying
// happen on Ebuy itself.
const onMainSite =
  typeof window === "undefined" ||
  isMainHost(window.location.hostname.toLowerCase(), mainHosts(process.env.NEXT_PUBLIC_MAIN_HOSTS, process.env.NEXT_PUBLIC_MAIN_SITE_URL));

const axiosInstance = createApiClient({
  baseURL: process.env.NEXT_PUBLIC_SERVER_URI,
  refreshPath: "/api/refresh-token",
  withCredentials: onMainSite,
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
