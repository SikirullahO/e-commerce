"use client";

import React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AxiosError } from "axios";
import { TriangleAlert } from "lucide-react";
import {
  fetchOwnShop,
  restoreOwnShop,
  SHOP_QUERY_KEY,
} from "apps/seller-ui/src/shared/modules/shop/shop-api";

const formatDate = (iso: string) =>
  new Intl.DateTimeFormat("en-NG", { dateStyle: "long", timeZone: "Africa/Lagos" }).format(
    new Date(iso),
  );

/** Shown on every dashboard page while the seller's shop is closed. */
const ClosedShopBanner = () => {
  const queryClient = useQueryClient();
  const shop = useQuery({ queryKey: SHOP_QUERY_KEY, queryFn: fetchOwnShop });
  const restore = useMutation({
    mutationFn: restoreOwnShop,
    onSuccess: (saved) => {
      queryClient.setQueryData(SHOP_QUERY_KEY, saved);
      // The session's shop (used to allow changes) is reloaded too.
      queryClient.invalidateQueries({ queryKey: ["seller"] });
    },
  });

  const data = shop.data;
  if (!data?.closedAt || !data.restoreUntil) return null;
  const canRestore = new Date(data.restoreUntil).getTime() > Date.now();

  return (
    <div role="status" className="border-b border-red-900 bg-red-950/60 px-8 py-3 text-sm text-red-100">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="flex items-center gap-2">
          <TriangleAlert size={18} aria-hidden="true" />
          {canRestore
            ? `Your shop is deleted and hidden from buyers. You can restore it until ${formatDate(data.restoreUntil)}.`
            : "Your shop has been permanently closed."}
        </p>
        {canRestore && (
          <button
            type="button"
            disabled={restore.isPending}
            onClick={() => restore.mutate()}
            className="rounded-md bg-white px-3 py-1.5 font-medium text-red-900 hover:bg-red-50 disabled:opacity-60"
          >
            {restore.isPending ? "Restoring…" : "Restore shop"}
          </button>
        )}
      </div>
      {restore.isError && (
        <p role="alert" className="mt-2 text-red-300">
          {(restore.error instanceof AxiosError && restore.error.response?.data?.message) ||
            "Your shop could not be restored. Please try again."}
        </p>
      )}
    </div>
  );
};

export default ClosedShopBanner;
