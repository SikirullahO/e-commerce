"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import React, { FormEvent, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AxiosError } from "axios";
import { CalendarPlus, Loader2 } from "lucide-react";
import axiosInstance from "apps/seller-ui/src/utils/axiosInstance";
import {
  createEvent,
  EVENTS_QUERY_KEY,
  lagosLocalNow,
  lagosLocalToIso,
  money,
} from "apps/seller-ui/src/shared/modules/events/events-api";

interface ShopProduct {
  id: string;
  title: string;
  currency: string;
  sale_price: number;
  /** The price outside events. */
  normal_price: number;
  stock: number;
  status: string;
  isDeleted?: boolean;
  deletedAt?: string | null;
}

const DAY_MS = 24 * 60 * 60 * 1000;

const errorMessage = (error: unknown, fallback: string) =>
  (error instanceof AxiosError && error.response?.data?.message) || fallback;

const inputClass =
  "w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white outline-none focus:border-sky-500";

/** Create Event: a limited-time offer price on one of the seller's products. */
const CreateEventPage = () => {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [productId, setProductId] = useState("");
  const [offerPrice, setOfferPrice] = useState("");
  const [startsAt, setStartsAt] = useState(() => lagosLocalNow());
  const [endsAt, setEndsAt] = useState(() => lagosLocalNow(7 * DAY_MS));
  const [formError, setFormError] = useState<string | null>(null);

  const products = useQuery({
    queryKey: ["shop-products"],
    queryFn: async () =>
      (await axiosInstance.get<{ products: ShopProduct[] }>("/product/api/get-shop-products")).data
        .products,
  });
  const eligible = useMemo(
    () => (products.data ?? []).filter((p) => p.status === "Active" && !p.deletedAt && !p.isDeleted),
    [products.data],
  );
  const product = eligible.find((p) => p.id === productId);

  const save = useMutation({
    mutationFn: () =>
      createEvent({
        productId,
        offerPrice: offerPrice.trim(),
        startsAt: lagosLocalToIso(startsAt),
        endsAt: lagosLocalToIso(endsAt),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: EVENTS_QUERY_KEY });
      queryClient.invalidateQueries({ queryKey: ["shop-products"] });
      router.push("/dashboard/all-events");
    },
  });

  const price = Number(offerPrice);
  const discount =
    product && price > 0 && price < product.normal_price
      ? Math.round((1 - price / product.normal_price) * 100)
      : null;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (save.isPending) return;
    setFormError(null);
    save.reset();
    if (!product) return setFormError("Choose a product.");
    if (!(price > 0)) return setFormError("Enter the offer price in naira.");
    if (price >= product.normal_price) {
      return setFormError(`The offer price must be lower than ${money(product.normal_price, product.currency)}.`);
    }
    if (!startsAt || !endsAt || endsAt <= startsAt) return setFormError("The event must end after it starts.");
    save.mutate();
  };

  const error = formError ?? (save.isError ? errorMessage(save.error, "The event could not be created.") : null);

  return (
    <div className="p-8 text-white">
      <h1 className="text-2xl font-semibold">Create event</h1>
      <nav aria-label="Breadcrumb" className="mt-1 text-sm text-slate-400">
        <Link href="/dashboard" className="hover:text-white">Dashboard</Link> <span aria-hidden="true">›</span>{" "}
        <Link href="/dashboard/all-events" className="hover:text-white">Events</Link> <span aria-hidden="true">›</span> Create
      </nav>

      <form onSubmit={submit} noValidate className="mt-6 max-w-xl space-y-4 rounded-lg border border-slate-800 bg-slate-900 p-6">
        <p className="text-sm text-slate-400">
          Lower a product&apos;s price for a set time. It appears under Offers on the storefront while the
          event runs, and goes back to its normal price when it ends.
        </p>

        <div>
          <label htmlFor="event-product" className="mb-1 block text-sm text-slate-300">Product</label>
          <select
            id="event-product"
            value={productId}
            onChange={(event) => setProductId(event.target.value)}
            disabled={!products.data}
            className={inputClass}
          >
            <option value="">{products.isPending ? "Loading products…" : "Choose a product"}</option>
            {eligible.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title} — {money(p.normal_price, p.currency)}
              </option>
            ))}
          </select>
          {products.isError && <p role="alert" className="mt-1 text-sm text-red-400">Your products could not be loaded.</p>}
          {products.data && eligible.length === 0 && (
            <p className="mt-1 text-sm text-slate-400">
              You have no live products yet. <Link href="/dashboard/create-product" className="text-sky-400 hover:underline">Add one first.</Link>
            </p>
          )}
        </div>

        <div>
          <label htmlFor="event-price" className="mb-1 block text-sm text-slate-300">Offer price (₦)</label>
          <input
            id="event-price"
            inputMode="decimal"
            placeholder={product ? `Less than ${product.normal_price}` : "e.g. 4500"}
            value={offerPrice}
            onChange={(event) => setOfferPrice(event.target.value)}
            className={inputClass}
            aria-describedby="event-price-hint"
          />
          <p id="event-price-hint" className="mt-1 text-xs text-slate-500">
            {product
              ? `Normal price ${money(product.normal_price, product.currency)}${discount !== null ? ` · ${discount}% off` : ""}`
              : "Choose a product to see its normal price."}
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="event-start" className="mb-1 block text-sm text-slate-300">Starts (Lagos time)</label>
            <input id="event-start" type="datetime-local" value={startsAt} onChange={(event) => setStartsAt(event.target.value)} className={inputClass} />
          </div>
          <div>
            <label htmlFor="event-end" className="mb-1 block text-sm text-slate-300">Ends (Lagos time)</label>
            <input id="event-end" type="datetime-local" value={endsAt} min={startsAt} onChange={(event) => setEndsAt(event.target.value)} className={inputClass} />
          </div>
        </div>
        <p className="text-xs text-slate-500">An event can last up to 90 days. Creating one on a product replaces its earlier event.</p>

        {error && (
          <p role="alert" className="rounded-md bg-red-950 p-3 text-sm text-red-200">{error}</p>
        )}

        <button
          type="submit"
          disabled={save.isPending}
          className="flex w-full items-center justify-center gap-2 rounded-md bg-sky-600 py-2.5 font-medium hover:bg-sky-500 disabled:opacity-60"
        >
          {save.isPending ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <CalendarPlus size={16} aria-hidden="true" />}
          {save.isPending ? "Creating…" : "Create event"}
        </button>
      </form>
    </div>
  );
};

export default CreateEventPage;
