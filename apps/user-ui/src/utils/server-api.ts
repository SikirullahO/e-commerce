/**
 * Where the storefront's own server reaches the API. In production it uses
 * the private network (API_INTERNAL_URL, e.g. http://api-gateway:8081)
 * rather than going out through the public address and back, which would
 * also put every visitor's page loads into one rate-limit bucket.
 * Browser code keeps using NEXT_PUBLIC_SERVER_URI.
 */
export const serverApiBase = () =>
  (process.env.API_INTERNAL_URL || process.env.NEXT_PUBLIC_SERVER_URI || "http://localhost:8081").replace(/\/$/, "");
