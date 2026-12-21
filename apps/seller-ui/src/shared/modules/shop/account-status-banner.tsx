"use client";

import React from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AxiosError } from "axios";
import { Clock, ShieldAlert, TriangleAlert } from "lucide-react";
import useSeller from "apps/seller-ui/src/hooks/useSeller";
import axiosInstance from "apps/seller-ui/src/utils/axiosInstance";

interface SellerStanding {
  verificationStatus?: "pending" | "verified" | "rejected";
  verificationNote?: string | null;
  suspendedAt?: string | null;
  suspensionReason?: string | null;
  shop?: unknown;
}

/**
 * Tells the seller why buyers cannot see their shop: waiting for Ebuy's
 * review, changes requested, or suspended. Shown on every dashboard page.
 */
const AccountStatusBanner = () => {
  const { seller } = useSeller() as { seller: SellerStanding | null | undefined };
  const queryClient = useQueryClient();
  const askAgain = useMutation({
    mutationFn: () => axiosInstance.post("/api/seller/request-review"),
    // Reload either way: on a conflict the shown status is already out of date.
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["seller"] }),
  });

  if (!seller?.shop) return null;

  if (seller.suspendedAt) {
    return (
      <div role="status" className="border-b border-red-900 bg-red-950/60 px-8 py-3 text-sm text-red-100">
        <p className="flex items-start gap-2">
          <ShieldAlert size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span>
            Your shop is suspended, so buyers cannot see it or your products. Reason: {seller.suspensionReason} Please
            keep delivering the orders you already have.
          </span>
        </p>
      </div>
    );
  }

  if (seller.verificationStatus === "pending") {
    return (
      <div role="status" className="border-b border-amber-900 bg-amber-950/50 px-8 py-3 text-sm text-amber-100">
        <p className="flex items-start gap-2">
          <Clock size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
          Ebuy is reviewing your shop. You can add products now; buyers will see them once your shop is verified.
        </p>
      </div>
    );
  }

  if (seller.verificationStatus === "rejected") {
    return (
      <div role="status" className="border-b border-amber-900 bg-amber-950/50 px-8 py-3 text-sm text-amber-100">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="flex items-start gap-2">
            <TriangleAlert size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span>
              Ebuy needs changes before verifying your shop: {seller.verificationNote} Update your details, then ask
              for another review.
            </span>
          </p>
          <button
            type="button"
            disabled={askAgain.isPending}
            onClick={() => askAgain.mutate()}
            className="rounded-md bg-white px-3 py-1.5 font-medium text-amber-900 hover:bg-amber-50 disabled:opacity-60"
          >
            {askAgain.isPending ? "Sending…" : "Ask for another review"}
          </button>
        </div>
        {askAgain.isError && (
          <p role="alert" className="mt-2 text-amber-300">
            {(askAgain.error instanceof AxiosError && askAgain.error.response?.data?.message) ||
              "Your request could not be sent. Please try again."}
          </p>
        )}
      </div>
    );
  }

  return null;
};

export default AccountStatusBanner;
