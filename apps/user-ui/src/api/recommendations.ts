import axiosInstance from "../utils/axiosInstance";

export type ReasonKind =
  | "based_on_your_interest"
  | "goes_with_cart"
  | "popular_in_category"
  | "bought_together"
  | "liked_together"
  | "similar_item"
  | "trending";

/** A product as the storefront lists it, plus why it is recommended. */
export type RecommendedProduct = Record<string, any> & {
  id: string;
  recommendation: { reason: ReasonKind; basedOn: string | null };
};

const get = async (path: string, limit: number) =>
  (await axiosInstance.get<{ products: RecommendedProduct[] }>(`/product/api/${path}`, { params: { limit } })).data.products;

export const recommendationKeys = {
  forYou: ["recommendations", "for-you"] as const,
  trending: ["recommendations", "trending"] as const,
  forCart: ["recommendations", "for-cart"] as const,
  similar: (productId: string) => ["recommendations", "similar", productId] as const,
  together: (productId: string) => ["recommendations", "together", productId] as const,
};

export const fetchForYou = (limit = 10) => get("recommendations/for-you", limit);
export const fetchTrending = (limit = 10) => get("recommendations/trending", limit);
export const fetchForCart = (limit = 5) => get("recommendations/for-cart", limit);
export const fetchSimilar = (productId: string, limit = 5) => get(`products/${productId}/similar`, limit);
export const fetchBoughtTogether = (productId: string, limit = 5) => get(`products/${productId}/bought-together`, limit);

/** The reason shown under a recommended product. */
export const reasonText = ({ reason, basedOn }: RecommendedProduct["recommendation"]) => {
  switch (reason) {
    case "based_on_your_interest":
      return basedOn ? `Shoppers interested in ${basedOn} also liked this` : "Based on your interests";
    case "goes_with_cart":
      return basedOn ? `Goes with ${basedOn} in your cart` : "Goes with your cart";
    case "popular_in_category":
      return basedOn ? `Popular in ${basedOn}` : "Popular";
    case "bought_together":
      return `Bought together by ${basedOn} shoppers`;
    case "liked_together":
      return "Shoppers interested in this also liked it";
    case "similar_item":
      return basedOn ? `Similar item in ${basedOn}` : "Similar item";
    default:
      return "Trending now";
  }
};

export interface Personalization {
  enabled: boolean;
  inferredInterests: { category: string; strength: number }[];
  recentlyViewed: { productId: string; title: string; slug: string; viewedAt: string }[];
  activityCount: number;
}

export const fetchPersonalization = async () =>
  (await axiosInstance.get<{ personalization: Personalization }>("/product/api/personalization")).data.personalization;

export const savePersonalization = async (enabled: boolean) =>
  (await axiosInstance.put<{ personalization: Personalization }>("/product/api/personalization", { enabled })).data
    .personalization;

export const clearBrowsingHistory = async () =>
  (await axiosInstance.delete<{ personalization: Personalization }>("/product/api/personalization/history")).data
    .personalization;
