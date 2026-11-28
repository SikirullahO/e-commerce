import axiosInstance from "../utils/axiosInstance";

export interface SocialLink {
  type?: string;
  url?: string;
}

export interface Shop {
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
}

export interface ShopPage {
  shops: Shop[];
  total: number;
  currentPage: number;
  totalPages: number;
}

export interface ShopReview {
  id: string;
  rating: number;
  review: string | null;
  reviewerName: string;
  createdAt: string;
}

export interface FollowState {
  following: boolean;
  followerCount: number;
}

export const fetchShopPage = async (query: string): Promise<ShopPage> =>
  (await axiosInstance.get(`/product/api/shops${query ? `?${query}` : ""}`)).data;

export const fetchShopCategories = async (): Promise<string[]> =>
  (await axiosInstance.get("/product/api/shop-categories")).data.categories;

export const fetchShop = async (shopId: string): Promise<Shop> =>
  (await axiosInstance.get(`/product/api/shops/${encodeURIComponent(shopId)}`)).data.shop;

export const fetchShopReviews = async (shopId: string): Promise<ShopReview[]> =>
  (await axiosInstance.get(`/product/api/shops/${encodeURIComponent(shopId)}/reviews?limit=50`)).data
    .reviews;

export const fetchFollowState = async (shopId: string): Promise<FollowState> =>
  (await axiosInstance.get(`/product/api/shops/${encodeURIComponent(shopId)}/follow`)).data;

export const setFollowing = async (shopId: string, follow: boolean): Promise<FollowState> => {
  const url = `/product/api/shops/${encodeURIComponent(shopId)}/follow`;
  return (follow ? await axiosInstance.put(url) : await axiosInstance.delete(url)).data;
};
