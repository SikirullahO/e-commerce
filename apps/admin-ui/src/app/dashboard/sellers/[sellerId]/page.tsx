"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import React, { FormEvent, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, CheckCircle2, Circle, Loader2 } from "lucide-react";
import axiosInstance from "apps/admin-ui/src/utils/axiosInstance";
import useAdmin from "apps/admin-ui/src/hooks/useAdmin";
import { errorMessage, formatDateTime, sellerStatus } from "apps/admin-ui/src/shared/format";

interface SellerDetail {
  seller: {
    id: string;
    name: string;
    email: string;
    phoneNumber: string;
    country: string;
    verificationStatus: "pending" | "verified" | "rejected";
    verificationNote: string | null;
    verifiedAt: string | null;
    suspendedAt: string | null;
    suspensionReason: string | null;
    createdAt: string;
  };
  shop: {
    id: string;
    name: string;
    bio: string | null;
    category: string;
    address: string;
    openingHours: string | null;
    website: string | null;
    avatarUrl: string | null;
    closedAt: string | null;
    createdAt: string;
  } | null;
  payoutAccount: { bankName: string; accountName: string; accountNumberLast4: string; connected: boolean } | null;
  counts: { products: number; liveProducts: number; orders: number; deliveredOrders: number };
}

type Action = "verify" | "reject" | "suspend" | "reinstate";

const ACTION_TEXT: Record<Action, { button: string; confirm?: string; reasonLabel?: string; danger?: boolean }> = {
  verify: { button: "Verify seller", confirm: "Verify this seller? Their shop and products become visible to buyers." },
  reject: { button: "Ask for changes", reasonLabel: "What must the seller fix? They will read this." },
  suspend: {
    button: "Suspend seller",
    reasonLabel: "Why is this seller suspended? They will read this.",
    danger: true,
  },
  reinstate: { button: "Lift suspension", confirm: "Lift the suspension? The shop becomes visible to buyers again if verified." },
};

const card = "rounded-lg border border-slate-800 bg-slate-900 p-5";
const MAX_REASON = 500;

const Check = ({ done, children }: { done: boolean; children: React.ReactNode }) => (
  <li className="flex items-start gap-2">
    {done ? (
      <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-emerald-400" aria-label="Done" />
    ) : (
      <Circle size={16} className="mt-0.5 shrink-0 text-slate-500" aria-label="Not done" />
    )}
    <span>{children}</span>
  </li>
);

/** One seller: who they are, their shop, payout account, and the decisions an admin can take. */
const SellerDetailPage = () => {
  const { sellerId } = useParams<{ sellerId: string }>();
  const { can } = useAdmin();
  const queryClient = useQueryClient();
  const [reasonFor, setReasonFor] = useState<"reject" | "suspend" | null>(null);
  const [reason, setReason] = useState("");

  const detail = useQuery({
    queryKey: ["admin-seller", sellerId],
    queryFn: async () => (await axiosInstance.get<SellerDetail>(`/api/admin/sellers/${sellerId}`)).data,
    enabled: can("manage_sellers"),
    retry: (count, error) => (error as { response?: { status?: number } }).response?.status !== 404 && count < 2,
  });

  // Whatever the outcome, reload: another admin may have acted first.
  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["admin-seller", sellerId] });
    queryClient.invalidateQueries({ queryKey: ["admin-sellers"] });
    queryClient.invalidateQueries({ queryKey: ["admin-stats"] });
  };
  const act = useMutation({
    mutationFn: ({ action, reason: text }: { action: Action; reason?: string }) =>
      axiosInstance.post(`/api/admin/sellers/${sellerId}/${action}`, text ? { reason: text } : {}),
    onSuccess: () => {
      setReasonFor(null);
      setReason("");
      refresh();
    },
    onError: refresh,
  });

  if (!can("manage_sellers")) return <p className="text-slate-300">Your role does not include sellers.</p>;

  const back = (
    <Link href="/dashboard/sellers" className="inline-flex items-center gap-1 text-sm text-slate-400 hover:text-white">
      <ArrowLeft size={15} aria-hidden="true" /> All sellers
    </Link>
  );
  if (detail.isError) {
    return <div>{back}<p role="alert" className="mt-4 text-red-400">{errorMessage(detail.error, "This seller could not be loaded.")}</p></div>;
  }
  if (!detail.data) return <div>{back}<Loader2 className="mt-4 animate-spin text-slate-400" aria-label="Loading seller" /></div>;

  const { seller, shop, payoutAccount, counts } = detail.data;
  const standing = sellerStatus(seller);
  const available: Action[] = [
    ...(seller.verificationStatus !== "verified" && shop ? (["verify"] as const) : []),
    ...(seller.verificationStatus === "pending" ? (["reject"] as const) : []),
    ...(seller.suspendedAt ? (["reinstate"] as const) : (["suspend"] as const)),
  ];

  const run = (action: Action) => {
    if (act.isPending) return;
    const text = ACTION_TEXT[action];
    if (text.reasonLabel) {
      setReasonFor(action as "reject" | "suspend");
      setReason("");
      act.reset();
      return;
    }
    if (window.confirm(text.confirm)) act.mutate({ action });
  };
  const submitReason = (event: FormEvent) => {
    event.preventDefault();
    if (!reasonFor || act.isPending || reason.trim().length < 5) return;
    act.mutate({ action: reasonFor, reason: reason.trim() });
  };

  return (
    <div className="space-y-6">
      {back}
      <header className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold">{seller.name}</h1>
        <span className={`rounded-full px-2 py-0.5 text-xs ${standing.style}`}>{standing.text}</span>
        <span className="text-sm text-slate-400">Joined {formatDateTime(seller.createdAt)}</span>
      </header>

      {seller.suspendedAt && (
        <p role="note" className="rounded-md border border-red-900 bg-red-950/50 p-3 text-sm text-red-200">
          Suspended {formatDateTime(seller.suspendedAt)}: {seller.suspensionReason}
        </p>
      )}
      {seller.verificationNote && (
        <p role="note" className="rounded-md border border-slate-700 bg-slate-900 p-3 text-sm text-slate-300">
          {seller.verificationStatus === "rejected" ? "Changes requested" : "Previously asked for changes"}:{" "}
          {seller.verificationNote}
        </p>
      )}

      <section aria-labelledby="actions-heading" className={card}>
        <h2 id="actions-heading" className="font-semibold">Decision</h2>
        <ul className="mt-3 space-y-1 text-sm text-slate-300">
          <Check done={Boolean(shop)}>Shop set up{shop ? `: ${shop.name}` : ""}</Check>
          <Check done={Boolean(payoutAccount?.connected)}>Bank account connected for Paystack payouts</Check>
          <Check done={counts.products > 0}>At least one product listed ({counts.products})</Check>
        </ul>
        <div className="mt-4 flex flex-wrap gap-3">
          {available.map((action) => (
            <button
              key={action}
              type="button"
              disabled={act.isPending}
              onClick={() => run(action)}
              className={`rounded-md px-3 py-1.5 text-sm font-medium disabled:opacity-50 ${
                ACTION_TEXT[action].danger
                  ? "border border-red-800 text-red-300 hover:bg-red-950"
                  : action === "verify" || action === "reinstate"
                    ? "bg-sky-600 hover:bg-sky-500"
                    : "border border-slate-700 hover:bg-slate-800"
              }`}
            >
              {ACTION_TEXT[action].button}
            </button>
          ))}
        </div>
        {reasonFor && (
          <form onSubmit={submitReason} className="mt-4 space-y-2 rounded-md border border-slate-700 bg-slate-950 p-3">
            <label htmlFor="decision-reason" className="block text-sm text-slate-300">
              {ACTION_TEXT[reasonFor].reasonLabel}
            </label>
            <textarea
              id="decision-reason"
              rows={3}
              maxLength={MAX_REASON}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              className="w-full rounded-md border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white outline-none focus:border-sky-500"
            />
            <p className="text-xs text-slate-500">{reason.trim().length}/{MAX_REASON} · at least 5 characters</p>
            <div className="flex gap-3">
              <button type="submit" disabled={act.isPending || reason.trim().length < 5}
                className="rounded-md bg-sky-600 px-3 py-1.5 text-sm font-medium hover:bg-sky-500 disabled:opacity-50">
                {act.isPending ? "Saving…" : ACTION_TEXT[reasonFor].button}
              </button>
              <button type="button" onClick={() => setReasonFor(null)} className="text-sm text-slate-400 underline">Cancel</button>
            </div>
          </form>
        )}
        {act.isError && (
          <p role="alert" className="mt-3 text-sm text-red-400">{errorMessage(act.error, "That could not be saved.")}</p>
        )}
      </section>

      <div className="grid gap-6 lg:grid-cols-3">
        <section aria-labelledby="contact-heading" className={card}>
          <h2 id="contact-heading" className="font-semibold">Contact</h2>
          <p className="mt-2 text-sm">{seller.email}</p>
          <p className="text-sm text-slate-400">{seller.phoneNumber} · {seller.country}</p>
        </section>
        <section aria-labelledby="payout-heading" className={card}>
          <h2 id="payout-heading" className="font-semibold">Payout account</h2>
          {payoutAccount ? (
            <p className="mt-2 text-sm">
              {payoutAccount.bankName} ···{payoutAccount.accountNumberLast4}
              <span className="block text-slate-400">{payoutAccount.accountName}</span>
              <span className="block text-xs text-slate-400">
                {payoutAccount.connected ? "Connected to Paystack" : "Saved, not yet connected to Paystack"}
              </span>
            </p>
          ) : (
            <p className="mt-2 text-sm text-slate-400">No bank account yet.</p>
          )}
        </section>
        <section aria-labelledby="activity-heading" className={card}>
          <h2 id="activity-heading" className="font-semibold">Activity</h2>
          <dl className="mt-2 grid grid-cols-2 gap-y-1 text-sm">
            <dt className="text-slate-400">Products</dt><dd>{counts.products} ({counts.liveProducts} published)</dd>
            <dt className="text-slate-400">Orders</dt><dd>{counts.orders}</dd>
            <dt className="text-slate-400">Delivered</dt><dd>{counts.deliveredOrders}</dd>
          </dl>
        </section>
      </div>

      <section aria-labelledby="shop-heading" className={card}>
        <h2 id="shop-heading" className="font-semibold">Shop</h2>
        {shop ? (
          <dl className="mt-3 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
            <div><dt className="text-slate-400">Name</dt><dd>{shop.name}{shop.closedAt ? " (closed by the seller)" : ""}</dd></div>
            <div><dt className="text-slate-400">Category</dt><dd>{shop.category}</dd></div>
            <div><dt className="text-slate-400">Address</dt><dd>{shop.address}</dd></div>
            <div><dt className="text-slate-400">Opening hours</dt><dd>{shop.openingHours || "—"}</dd></div>
            <div><dt className="text-slate-400">Website</dt><dd className="break-all">{shop.website || "—"}</dd></div>
            <div><dt className="text-slate-400">Created</dt><dd>{formatDateTime(shop.createdAt)}</dd></div>
            <div className="sm:col-span-2"><dt className="text-slate-400">About</dt><dd className="whitespace-pre-line">{shop.bio || "—"}</dd></div>
          </dl>
        ) : (
          <p className="mt-2 text-sm text-slate-400">The seller has not set up a shop yet, so there is nothing to verify.</p>
        )}
      </section>
    </div>
  );
};

export default SellerDetailPage;
