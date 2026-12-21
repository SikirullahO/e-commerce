"use client";

import Link from "next/link";
import React, { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Loader2, Star } from "lucide-react";
import axiosInstance from "apps/seller-ui/src/utils/axiosInstance";
import { fetchOwnShop, SHOP_QUERY_KEY } from "apps/seller-ui/src/shared/modules/shop/shop-api";

interface SellerReview {
  id: string;
  rating: number;
  review: string | null;
  reviewerName: string;
  createdAt: string;
  /** Null for a review of the shop itself. */
  product: { id: string; title: string; slug: string; live: boolean } | null;
}

const PAGE_SIZE = 20;

const formatDate = (iso: string) =>
  new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeZone: "Africa/Lagos" }).format(
    new Date(iso),
  );

const Stars = ({ rating }: { rating: number }) => (
  <span className="flex gap-0.5" role="img" aria-label={`${rating} out of 5 stars`}>
    {[1, 2, 3, 4, 5].map((n) => (
      <Star
        key={n}
        size={14}
        aria-hidden="true"
        className={n <= rating ? "fill-amber-400 text-amber-400" : "text-slate-600"}
      />
    ))}
  </span>
);

const storefrontUrl = (process.env.NEXT_PUBLIC_USER_UI_LINK || "http://localhost:3000").replace(/\/+$/, "");

/** Reviews buyers left on the seller's shop and products, newest first. */
const ReviewsPage = () => {
  const [page, setPage] = useState(1);
  const shop = useQuery({ queryKey: SHOP_QUERY_KEY, queryFn: fetchOwnShop });
  const reviews = useQuery({
    queryKey: ["seller-reviews", page],
    queryFn: async () =>
      (
        await axiosInstance.get<{ reviews: SellerReview[] }>("/product/api/seller/reviews", {
          params: { page, limit: PAGE_SIZE },
        })
      ).data.reviews,
    placeholderData: keepPreviousData,
  });

  return (
    <div className="p-8 text-white">
      <h1 className="text-2xl font-semibold">Reviews</h1>
      <p className="mt-1 text-sm text-slate-400">What buyers say about your shop and products.</p>

      {shop.data && (
        <dl className="mt-6 grid max-w-md grid-cols-2 gap-4">
          <div className="rounded-lg border border-slate-800 bg-slate-900 p-4">
            <dt className="text-sm text-slate-400">Shop rating</dt>
            <dd className="mt-1 text-2xl font-semibold">
              {shop.data.reviewCount > 0 ? shop.data.rating.toFixed(1) : "–"}
            </dd>
          </div>
          <div className="rounded-lg border border-slate-800 bg-slate-900 p-4">
            <dt className="text-sm text-slate-400">Shop reviews</dt>
            <dd className="mt-1 text-2xl font-semibold">{shop.data.reviewCount}</dd>
          </div>
        </dl>
      )}

      <section aria-label="All reviews" className="mt-6 rounded-lg border border-slate-800 bg-slate-900">
        {reviews.isError ? (
          <p role="alert" className="p-4 text-sm text-red-400">Your reviews could not be loaded.</p>
        ) : !reviews.data ? (
          <div className="p-4"><Loader2 className="animate-spin" aria-label="Loading reviews" /></div>
        ) : reviews.data.length === 0 ? (
          <p className="p-6 text-sm text-slate-400">
            {page === 1 ? "No reviews yet. Buyers can review once their order is delivered." : "No more reviews."}
          </p>
        ) : (
          <ul className="divide-y divide-slate-800">
            {reviews.data.map((review) => (
              <li key={review.id} className="p-4">
                <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span className="flex items-center gap-3">
                    <span className="font-medium">{review.reviewerName}</span>
                    <Stars rating={review.rating} />
                  </span>
                  <time dateTime={review.createdAt} className="text-slate-400">
                    {formatDate(review.createdAt)}
                  </time>
                </div>
                <p className="mt-1 text-xs text-slate-400">
                  {review.product && !review.product.live ? (
                    <>On {review.product.title} (no longer on sale)</>
                  ) : review.product ? (
                    <>
                      On{" "}
                      <a
                        href={`${storefrontUrl}/product/${review.product.slug}#reviews`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-sky-400 hover:underline"
                      >
                        {review.product.title}
                      </a>
                    </>
                  ) : (
                    "Review of your shop"
                  )}
                </p>
                {review.review && (
                  <p className="mt-2 whitespace-pre-wrap text-sm text-slate-200">{review.review}</p>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {reviews.data && (page > 1 || reviews.data.length === PAGE_SIZE) && (
        <nav aria-label="Review pages" className="mt-4 flex items-center gap-3 text-sm">
          <button
            type="button"
            disabled={page <= 1 || reviews.isFetching}
            onClick={() => setPage((p) => p - 1)}
            className="rounded-md border border-slate-700 px-3 py-1.5 disabled:opacity-40"
          >
            Previous
          </button>
          <span>Page {page}</span>
          <button
            type="button"
            disabled={reviews.data.length < PAGE_SIZE || reviews.isFetching}
            onClick={() => setPage((p) => p + 1)}
            className="rounded-md border border-slate-700 px-3 py-1.5 disabled:opacity-40"
          >
            Next
          </button>
        </nav>
      )}

      <p className="mt-6 text-xs text-slate-500">
        Reviews come only from buyers whose order was delivered. To see how buyers see them, open{" "}
        <Link href="/dashboard/shop" className="text-sky-400 hover:underline">My Shop</Link>.
      </p>
    </div>
  );
};

export default ReviewsPage;
