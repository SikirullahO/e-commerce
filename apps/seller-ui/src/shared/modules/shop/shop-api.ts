import axiosInstance from "apps/seller-ui/src/utils/axiosInstance";

export interface SocialLink {
  type: string;
  url: string;
}

export interface OwnShop {
  id: string;
  name: string;
  bio: string | null;
  category: string;
  address: string;
  openingHours: string | null;
  website: string | null;
  avatarUrl: string | null;
  coverBannerUrl: string | null;
  socialLinks: SocialLink[];
  rating: number;
  reviewCount: number;
  followerCount: number;
  productCount: number;
  createdAt: string;
  /** Owner-only: stock at or below this counts as running low. */
  lowStockThreshold: number;
  /** Set while the shop is closed (deleted); it can be restored until restoreUntil. */
  closedAt: string | null;
  restoreUntil: string | null;
}

export interface ShopProfileInput {
  name: string;
  bio: string;
  address: string;
  openingHours: string;
  website: string;
  socialLinks: SocialLink[];
}

export interface ShopProduct {
  id: string;
  title: string;
  slug: string;
  currency: string;
  regular_price: number;
  sale_price: number;
  stock: number;
  images: { url: string }[];
}

export interface ShopReview {
  id: string;
  rating: number;
  review: string | null;
  reviewerName: string;
  createdAt: string;
}

export const SHOP_QUERY_KEY = ["seller-shop"];

export const SOCIAL_LINK_TYPES = [
  "facebook",
  "instagram",
  "x",
  "tiktok",
  "youtube",
  "linkedin",
  "whatsapp",
] as const;

export const fetchOwnShop = async () =>
  (await axiosInstance.get<{ shop: OwnShop }>("/product/api/seller/shop")).data.shop;

export const saveShopProfile = async (input: ShopProfileInput) =>
  (await axiosInstance.put<{ shop: OwnShop }>("/product/api/seller/shop", input)).data.shop;

export const uploadShopImage = async (kind: "avatar" | "cover", image: string) =>
  (
    await axiosInstance.post<{ shop: OwnShop }>(`/product/api/seller/shop/images/${kind}`, {
      image,
    })
  ).data.shop;

/** Products buyers can see in the shop (live and, for offers, running now). */
export const fetchShopProducts = async (shopId: string, offersOnly: boolean) =>
  (
    await axiosInstance.get<{ products: ShopProduct[]; total: number }>("/product/api/products", {
      params: { shopId, limit: 24, ...(offersOnly ? { offers: "true" } : {}) },
    })
  ).data;

export const fetchShopReviews = async (shopId: string) =>
  (await axiosInstance.get<{ reviews: ShopReview[] }>(`/product/api/shops/${shopId}/reviews`)).data
    .reviews;

/** Only http(s) links are rendered, whatever was stored. */
export const safeUrl = (value: string | null | undefined) => {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return null;
  }
};

export const readImageFile = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("The image could not be read."));
    reader.readAsDataURL(file);
  });

export const saveShopSettings = async (lowStockThreshold: number) =>
  (
    await axiosInstance.put<{ shop: OwnShop }>("/product/api/seller/shop/settings", {
      lowStockThreshold,
    })
  ).data.shop;

export const closeOwnShop = async (confirmName: string) =>
  (await axiosInstance.post<{ shop: OwnShop }>("/product/api/seller/shop/close", { confirmName }))
    .data.shop;

export const restoreOwnShop = async () =>
  (await axiosInstance.post<{ shop: OwnShop }>("/product/api/seller/shop/restore")).data.shop;
