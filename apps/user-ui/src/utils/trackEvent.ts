import axios from "axios";

export type TrackedAction =
  | "product_view"
  | "add_to_cart"
  | "remove_from_cart"
  | "add_to_wishlist"
  | "remove_from_wishlist";

export type TrackingLocation = { country?: string; city?: string } | null;

/**
 * Reports a buyer interaction to the analytics pipeline. Uses a plain client
 * (not the refreshing axios instance) so a failed analytics call can never
 * redirect the shopper to the login page.
 */
export const trackEvent = (payload: {
  action: TrackedAction;
  productId: string;
  location?: TrackingLocation;
  device?: string;
}) => {
  axios
    .post(
      `${process.env.NEXT_PUBLIC_SERVER_URI}/product/api/track-event`,
      {
        action: payload.action,
        productId: payload.productId,
        country: payload.location?.country,
        city: payload.location?.city,
        device: payload.device || undefined,
      },
      { withCredentials: true },
    )
    .catch((error: unknown) => {
      if (process.env.NODE_ENV !== "production") {
        console.warn("Analytics event was not recorded:", error);
      }
    });
};
