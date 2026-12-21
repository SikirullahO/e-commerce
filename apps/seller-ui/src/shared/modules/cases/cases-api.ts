import axiosInstance from "apps/seller-ui/src/utils/axiosInstance";

export const SELLER_CASE_COUNT_KEY = ["seller-case-count"] as const;

/** Cancellation and return requests waiting for the seller's answer. */
export const fetchSellerCaseCount = async () =>
  (await axiosInstance.get<{ count: number }>("/order/api/seller/cases/count")).data.count;
