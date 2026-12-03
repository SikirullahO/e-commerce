"use client";

import Link from "next/link";
import React, { FormEvent, useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AxiosError } from "axios";
import { Bell, CheckCircle2, Landmark, Loader2, Save, Trash2, TriangleAlert } from "lucide-react";
import axiosInstance from "apps/seller-ui/src/utils/axiosInstance";
import AssistantMemoryPanel from "apps/seller-ui/src/shared/components/assistant/memory-panel";
import CustomDomain from "apps/seller-ui/src/shared/modules/shop/custom-domain";
import DeliveryRates from "apps/seller-ui/src/shared/modules/shop/delivery-rates";
import SignedInDevices from "apps/seller-ui/src/shared/modules/shop/signed-in-devices";
import {
  closeOwnShop,
  fetchOwnShop,
  OwnShop,
  saveShopSettings,
  SHOP_QUERY_KEY,
} from "apps/seller-ui/src/shared/modules/shop/shop-api";

const TABS = ["General", "Delivery", "Custom domains", "Withdraw method", "Devices"] as const;
// Element ids cannot contain spaces.
const slug = (name: string) => name.toLowerCase().replace(/\s+/g, "-");
type Tab = (typeof TABS)[number];
const RESTORE_DAYS = 30;

const errorMessage = (error: unknown, fallback: string) =>
  (error instanceof AxiosError && error.response?.data?.message) || fallback;

const LowStockForm = ({ shop }: { shop: OwnShop }) => {
  const queryClient = useQueryClient();
  const [value, setValue] = useState(String(shop.lowStockThreshold));
  useEffect(() => setValue(String(shop.lowStockThreshold)), [shop.lowStockThreshold]);
  const save = useMutation({
    mutationFn: () => saveShopSettings(Number(value)),
    onSuccess: (saved) => queryClient.setQueryData(SHOP_QUERY_KEY, saved),
  });
  const valid = /^\d+$/.test(value) && Number(value) <= 100_000;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (valid && !save.isPending) save.mutate();
  };

  return (
    <section aria-labelledby="low-stock-heading" className="rounded-lg border border-slate-800 bg-slate-900 p-5">
      <h2 id="low-stock-heading" className="flex items-center gap-2 font-semibold">
        <Bell size={18} aria-hidden="true" /> Low stock alert threshold
      </h2>
      <p className="mt-1 text-sm text-slate-400">
        Products with this many items or fewer are marked as running low.
      </p>
      <form onSubmit={submit} className="mt-4 flex flex-wrap items-end gap-3" noValidate>
        <div>
          <label htmlFor="low-stock" className="mb-1 block text-sm text-slate-300">Threshold</label>
          <input
            id="low-stock"
            inputMode="numeric"
            value={value}
            disabled={Boolean(shop.closedAt)}
            onChange={(event) => setValue(event.target.value.replace(/\D/g, ""))}
            className="w-32 rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white outline-none focus:border-sky-500 disabled:opacity-50"
          />
        </div>
        <button
          type="submit"
          disabled={!valid || save.isPending || Boolean(shop.closedAt)}
          className="inline-flex items-center gap-2 rounded-md bg-sky-600 px-4 py-2 text-sm font-medium hover:bg-sky-500 disabled:opacity-50"
        >
          {save.isPending ? <Loader2 size={15} className="animate-spin" aria-hidden="true" /> : <Save size={15} aria-hidden="true" />}
          Save changes
        </button>
      </form>
      {save.isSuccess && <p role="status" className="mt-2 text-sm text-emerald-400">Saved.</p>}
      {save.isError && (
        <p role="alert" className="mt-2 text-sm text-red-400">
          {errorMessage(save.error, "The threshold could not be saved.")}
        </p>
      )}
    </section>
  );
};

const DangerZone = ({ shop }: { shop: OwnShop }) => {
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const [confirmName, setConfirmName] = useState("");
  const close = useMutation({
    mutationFn: () => closeOwnShop(confirmName),
    onSuccess: (saved) => {
      queryClient.setQueryData(SHOP_QUERY_KEY, saved);
      queryClient.invalidateQueries({ queryKey: ["seller"] });
      setConfirming(false);
      setConfirmName("");
    },
  });
  if (shop.closedAt) return null;
  const matches = confirmName.trim() === shop.name.trim();

  return (
    <section aria-labelledby="danger-heading" className="rounded-lg border border-red-900/60 bg-red-950/20 p-5">
      <h2 id="danger-heading" className="flex items-center gap-2 font-semibold text-red-400">
        <TriangleAlert size={18} aria-hidden="true" /> Danger zone
      </h2>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="font-medium">Delete shop</p>
          <p className="text-sm text-slate-400">
            Your shop and products are hidden from buyers at once. You can restore them for{" "}
            {RESTORE_DAYS} days; after that the shop is closed for good and its products are removed.
            Open orders must be finished first.
          </p>
        </div>
        {!confirming && (
          <button
            type="button"
            onClick={() => setConfirming(true)}
            className="inline-flex items-center gap-2 rounded-md border border-red-700 px-4 py-2 text-sm text-red-300 hover:bg-red-950"
          >
            <Trash2 size={15} aria-hidden="true" /> Delete shop
          </button>
        )}
      </div>
      {confirming && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (matches && !close.isPending) close.mutate();
          }}
          className="mt-4 space-y-3"
        >
          <label htmlFor="confirm-name" className="block text-sm text-slate-300">
            Type <strong className="text-white">{shop.name}</strong> to confirm
          </label>
          <input
            id="confirm-name"
            autoComplete="off"
            value={confirmName}
            onChange={(event) => setConfirmName(event.target.value)}
            className="w-full max-w-sm rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white outline-none focus:border-red-500"
          />
          <div className="flex gap-3">
            <button
              type="submit"
              disabled={!matches || close.isPending}
              className="rounded-md bg-red-600 px-4 py-2 text-sm font-medium hover:bg-red-500 disabled:opacity-50"
            >
              {close.isPending ? "Deleting…" : "Delete my shop"}
            </button>
            <button
              type="button"
              onClick={() => {
                setConfirming(false);
                setConfirmName("");
                close.reset();
              }}
              className="rounded-md border border-slate-700 px-4 py-2 text-sm hover:bg-slate-800"
            >
              Cancel
            </button>
          </div>
          {close.isError && (
            <p role="alert" className="text-sm text-red-400">
              {errorMessage(close.error, "Your shop could not be deleted.")}
            </p>
          )}
        </form>
      )}
    </section>
  );
};

interface PayoutAccount {
  bankName: string;
  accountName: string;
  accountNumberLast4: string;
  connected: boolean;
}

const WithdrawMethod = () => {
  const payout = useQuery({
    queryKey: ["payout-account"],
    queryFn: async () =>
      (await axiosInstance.get<{ account: PayoutAccount | null }>("/api/payout-account")).data.account,
  });

  return (
    <section aria-labelledby="withdraw-heading" className="rounded-lg border border-slate-800 bg-slate-900 p-5">
      <h2 id="withdraw-heading" className="flex items-center gap-2 font-semibold">
        <Landmark size={18} aria-hidden="true" /> Withdraw method
      </h2>
      <p className="mt-1 text-sm text-slate-400">Where Paystack pays your share of each order.</p>
      {payout.isError ? (
        <p role="alert" className="mt-4 text-sm text-red-400">Your payout details could not be loaded.</p>
      ) : payout.isPending ? (
        <Loader2 className="mt-4 animate-spin" aria-label="Loading payout details" />
      ) : payout.data ? (
        <dl className="mt-4 grid max-w-lg grid-cols-2 gap-y-3 text-sm">
          <dt className="text-slate-400">Status</dt>
          <dd className={payout.data.connected ? "text-emerald-400" : "text-amber-300"}>
            {payout.data.connected ? (
              <span className="inline-flex items-center gap-1"><CheckCircle2 size={15} aria-hidden="true" /> Connected to Paystack</span>
            ) : (
              "Verified, not yet connected"
            )}
          </dd>
          <dt className="text-slate-400">Account name</dt>
          <dd>{payout.data.accountName}</dd>
          <dt className="text-slate-400">Bank</dt>
          <dd>{payout.data.bankName}</dd>
          <dt className="text-slate-400">Account number</dt>
          <dd>••••{payout.data.accountNumberLast4}</dd>
        </dl>
      ) : (
        <p className="mt-4 text-sm text-slate-300">No bank account added yet.</p>
      )}
      <Link href="/dashboard/payments" className="mt-5 inline-block text-sm text-sky-400 hover:underline">
        {payout.data ? "Change bank account" : "Add a bank account"}
      </Link>
    </section>
  );
};

/** Seller settings: low-stock threshold, payout account and deleting the shop. */
const SettingsPage = () => {
  const [tab, setTab] = useState<Tab>("General");
  const shop = useQuery({ queryKey: SHOP_QUERY_KEY, queryFn: fetchOwnShop });

  return (
    <div className="p-8 text-white">
      <h1 className="text-2xl font-semibold">Settings</h1>
      <nav aria-label="Breadcrumb" className="mt-1 text-sm text-slate-400">
        <Link href="/dashboard" className="hover:text-white">Dashboard</Link> <span aria-hidden="true">›</span> Settings
      </nav>

      <div role="tablist" aria-label="Settings sections" className="mt-6 flex gap-6 border-b border-slate-800">
        {TABS.map((name) => (
          <button
            key={name}
            type="button"
            role="tab"
            id={`tab-${slug(name)}`}
            aria-selected={tab === name}
            aria-controls={`panel-${slug(name)}`}
            onClick={() => setTab(name)}
            className={`-mb-px border-b-2 px-1 pb-3 text-sm font-semibold ${
              tab === name ? "border-sky-500 text-white" : "border-transparent text-slate-400 hover:text-slate-200"
            }`}
          >
            {name}
          </button>
        ))}
      </div>

      <div role="tabpanel" id={`panel-${slug(tab)}`} aria-labelledby={`tab-${slug(tab)}`} className="mt-6 max-w-3xl space-y-6">
        {tab === "Withdraw method" ? (
          <WithdrawMethod />
        ) : tab === "Custom domains" ? (
          <CustomDomain />
        ) : tab === "Delivery" ? (
          <DeliveryRates />
        ) : tab === "Devices" ? (
          <SignedInDevices />
        ) : shop.isError ? (
          <p role="alert" className="text-red-400">{errorMessage(shop.error, "Your shop could not be loaded.")}</p>
        ) : !shop.data ? (
          <Loader2 className="animate-spin" aria-label="Loading settings" />
        ) : (
          <>
            <LowStockForm shop={shop.data} />
            <AssistantMemoryPanel />
            <DangerZone shop={shop.data} />
          </>
        )}
      </div>
    </div>
  );
};

export default SettingsPage;
