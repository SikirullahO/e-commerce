import axiosInstance from "../utils/axiosInstance";

export interface Review {
  id: string;
  rating: number;
  review: string | null;
  /** First name only. */
  reviewerName: string;
  createdAt: string;
  updatedAt: string;
}

export interface MyReviewState {
  /** True once an order containing the product (or from the shop) was delivered. */
  canReview: boolean;
  review: { rating: number; review: string | null; updatedAt: string } | null;
}

export interface ReviewInput {
  rating: number;
  review: string;
}

export type ReviewTarget = { kind: "product" | "shop"; id: string };

const base = (target: ReviewTarget) =>
  target.kind === "product" ? `/product/api/products/${target.id}` : `/product/api/shops/${target.id}`;

export const fetchReviews = async (target: ReviewTarget, page = 1) =>
  (await axiosInstance.get<{ reviews: Review[] }>(`${base(target)}/reviews`, { params: { page } }))
    .data.reviews;

export const fetchMyReview = async (target: ReviewTarget) =>
  (await axiosInstance.get<MyReviewState & { success: boolean }>(`${base(target)}/my-review`)).data;

export const saveMyReview = async (target: ReviewTarget, input: ReviewInput) =>
  (
    await axiosInstance.put<{ rating: number; reviewCount: number }>(
      `${base(target)}/my-review`,
      input,
    )
  ).data;

/** Query keys shared by the review list, the form and the pages that show ratings. */
export const reviewKeys = {
  list: (target: ReviewTarget) => ["reviews", target.kind, target.id],
  mine: (target: ReviewTarget) => ["my-review", target.kind, target.id],
};
