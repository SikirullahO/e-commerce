"use client";

import Link from "next/link";
import React, { FormEvent, useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import {
  fetchMyReview,
  fetchReviews,
  reviewKeys,
  ReviewTarget,
  saveMyReview,
} from "apps/user-ui/src/api/reviews";
import { apiErrorMessage } from "apps/user-ui/src/api/commerce";
import useUser from "apps/user-ui/src/hooks/useUser";
import useHydrated from "apps/user-ui/src/hooks/useHydrated";
import Ratings from "apps/user-ui/src/shared/components/ratings";
import { formatDate } from "apps/user-ui/src/utils/dates";
import StarInput from "./star-input";

const MAX_LENGTH = 2000;

/** The signed-in buyer's review form, shown once they may review. */
const ReviewForm = ({ target, onSaved }: { target: ReviewTarget; onSaved: (rating: number, count: number) => void }) => {
  const queryClient = useQueryClient();
  const mine = useQuery({ queryKey: reviewKeys.mine(target), queryFn: () => fetchMyReview(target) });
  const [rating, setRating] = useState(0);
  const [text, setText] = useState("");
  const [editing, setEditing] = useState(false);

  // Start from the buyer's existing review when there is one.
  useEffect(() => {
    if (mine.data?.review) {
      setRating(mine.data.review.rating);
      setText(mine.data.review.review ?? "");
    }
  }, [mine.data?.review]);

  const save = useMutation({
    mutationFn: () => saveMyReview(target, { rating, review: text }),
    onSuccess: (result) => {
      setEditing(false);
      queryClient.invalidateQueries({ queryKey: reviewKeys.mine(target) });
      queryClient.invalidateQueries({ queryKey: reviewKeys.list(target) });
      onSaved(result.rating, result.reviewCount);
    },
  });

  if (mine.isPending) return null;
  if (mine.isError) {
    return <p role="alert" className="text-sm text-red-600">Your review status could not be loaded.</p>;
  }
  if (!mine.data.canReview) {
    return (
      <p className="text-sm text-gray-600">
        Only buyers who have received this {target.kind === "product" ? "product" : "shop's order"} can
        leave a review.
      </p>
    );
  }

  const existing = mine.data.review;
  if (existing && !editing) {
    return (
      <div className="rounded-lg bg-gray-50 p-4 text-sm">
        <p className="font-medium text-gray-900">Your review</p>
        <div className="mt-1"><Ratings rating={existing.rating} size={14} /></div>
        {existing.review && <p className="mt-1 whitespace-pre-wrap text-gray-700">{existing.review}</p>}
        <button type="button" onClick={() => setEditing(true)} className="mt-2 text-brand underline">
          Edit your review
        </button>
      </div>
    );
  }

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (rating < 1 || save.isPending) return;
    save.mutate();
  };

  return (
    <form onSubmit={submit} className="space-y-3 rounded-lg border border-gray-200 p-4" noValidate>
      <StarInput value={rating} onChange={setRating} name={`rating-${target.kind}-${target.id}`} />
      <div>
        <label htmlFor={`review-text-${target.id}`} className="block text-sm text-gray-700 mb-1">
          Your review (optional)
        </label>
        <textarea
          id={`review-text-${target.id}`}
          rows={4}
          maxLength={MAX_LENGTH}
          value={text}
          onChange={(event) => setText(event.target.value)}
          className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm outline-none focus:border-brand"
          placeholder={target.kind === "product" ? "What did you like or dislike?" : "How was your order from this shop?"}
          aria-describedby={`review-count-${target.id}`}
        />
        <p id={`review-count-${target.id}`} className="text-xs text-gray-500 text-right">
          {text.length} / {MAX_LENGTH}
        </p>
      </div>
      {save.isError && (
        <p role="alert" className="text-sm text-red-600">
          {apiErrorMessage(save.error, "Your review could not be saved.")}
        </p>
      )}
      <div className="flex gap-3">
        <button
          type="submit"
          disabled={rating < 1 || save.isPending}
          className="rounded-lg bg-brand px-5 py-2 text-sm font-medium text-white hover:bg-brand-dark disabled:opacity-50"
        >
          {save.isPending ? "Saving…" : existing ? "Save changes" : "Post review"}
        </button>
        {existing && (
          <button type="button" onClick={() => setEditing(false)} className="text-sm underline">
            Cancel
          </button>
        )}
      </div>
    </form>
  );
};

/**
 * Reviews of a product or shop: the average, the buyer's own review form when
 * they may review, and everyone's reviews, newest first.
 */
const ReviewsSection = ({
  target,
  rating,
  reviewCount,
  headingLevel = "h2",
}: {
  target: ReviewTarget;
  rating: number;
  reviewCount: number;
  headingLevel?: "h2" | "h3";
}) => {
  const hydrated = useHydrated();
  const { user } = useUser();
  // Updated straight away after the buyer saves, without reloading the page.
  const [summary, setSummary] = useState({ rating, reviewCount });
  useEffect(() => setSummary({ rating, reviewCount }), [rating, reviewCount]);

  const reviews = useQuery({ queryKey: reviewKeys.list(target), queryFn: () => fetchReviews(target) });
  const Heading = headingLevel;

  return (
    <section id="reviews" aria-labelledby={`reviews-heading-${target.id}`} className="scroll-mt-24">
      <div className="flex flex-wrap items-center gap-3">
        <Heading id={`reviews-heading-${target.id}`} className="text-xl font-semibold">
          Reviews
        </Heading>
        <Ratings rating={summary.reviewCount > 0 ? summary.rating : 0} size={16} showValue />
        <span className="text-sm text-gray-500">
          {summary.reviewCount} {summary.reviewCount === 1 ? "review" : "reviews"}
        </span>
      </div>

      <div className="mt-4">
        {!hydrated ? null : user ? (
          <ReviewForm target={target} onSaved={(r, count) => setSummary({ rating: r, reviewCount: count })} />
        ) : (
          <p className="text-sm text-gray-600">
            <Link href="/login" className="text-brand underline">Sign in</Link> to review a{" "}
            {target.kind === "product" ? "product" : "shop"} you have received.
          </p>
        )}
      </div>

      <div className="mt-6">
        {reviews.isError ? (
          <p role="alert" className="text-sm text-red-600">Reviews could not be loaded.</p>
        ) : !reviews.data ? (
          <Loader2 className="animate-spin" aria-label="Loading reviews" />
        ) : reviews.data.length === 0 ? (
          <p className="text-sm text-gray-600">No reviews yet.</p>
        ) : (
          <ul className="divide-y divide-gray-100">
            {reviews.data.map((review) => (
              <li key={review.id} className="py-4">
                <div className="flex items-center justify-between gap-3">
                  <span className="font-medium text-gray-900">{review.reviewerName}</span>
                  <time dateTime={review.createdAt} className="text-xs text-gray-500">
                    {formatDate(review.createdAt)}
                  </time>
                </div>
                <div className="mt-1"><Ratings rating={review.rating} size={14} /></div>
                {review.review && (
                  <p className="mt-2 whitespace-pre-wrap text-sm text-gray-700">{review.review}</p>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
};

export default ReviewsSection;
