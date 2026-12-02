"use client";

import React, { FormEvent, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AxiosError } from "axios";
import { Loader2, Truck } from "lucide-react";
import axiosInstance from "apps/seller-ui/src/utils/axiosInstance";

/**
 * The shop's own delivery prices: where parcels leave from, and what the
 * shop charges by distance. A price left empty means "we don't deliver
 * there". Without prices, buyers pay Ebuy's standard fee.
 */

interface Rates {
  originState: string;
  region: string;
  sameState: number;
  sameRegion: number | null;
  elsewhere: number | null;
  updatedAt: string;
}

interface Delivery {
  flatFee: number;
  states: string[];
  rates: Rates | null;
}

const KEY = ["seller-shop-delivery"];
const URL = "/product/api/seller/shop/delivery";
const errorMessage = (error: unknown, fallback: string) => (error instanceof AxiosError && error.response?.data?.message) || fallback;
const naira = (amount: number) => `₦${amount.toLocaleString("en-NG", { maximumFractionDigits: 2 })}`;

interface Form {
  originState: string;
  sameState: string;
  sameRegion: string;
  elsewhere: string;
}

const toForm = (rates: Rates | null): Form => ({
  originState: rates?.originState ?? "",
  sameState: rates ? String(rates.sameState) : "",
  sameRegion: rates?.sameRegion != null ? String(rates.sameRegion) : "",
  elsewhere: rates?.elsewhere != null ? String(rates.elsewhere) : "",
});

const PriceField = ({ id, label, hint, value, onChange, required }: { id: string; label: string; hint: string; value: string; onChange: (v: string) => void; required?: boolean }) => (
  <div>
    <label htmlFor={id} className="block text-slate-300">
      {label}
    </label>
    <div className="mt-1 flex items-center gap-2">
      <span className="text-slate-400" aria-hidden>
        ₦
      </span>
      <input
        id={id}
        inputMode="decimal"
        value={value}
        required={required}
        placeholder={required ? "1500" : "Leave empty if you don't deliver there"}
        aria-describedby={`${id}-hint`}
        onChange={(event) => onChange(event.target.value)}
        className="w-72 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white focus:border-sky-500 focus:outline-none"
      />
    </div>
    <p id={`${id}-hint`} className="mt-1 text-xs text-slate-500">
      {hint}
    </p>
  </div>
);

const DeliveryRates = () => {
  const queryClient = useQueryClient();
  const data = useQuery({ queryKey: KEY, queryFn: async () => (await axiosInstance.get<Delivery>(URL)).data });
  // Edits start from the saved prices; null means "not edited yet".
  const [edit, setEdit] = useState<Form | null>(null);
  const [saved, setSaved] = useState(false);

  const save = useMutation({
    mutationFn: async (form: Form) =>
      (
        await axiosInstance.put<Delivery>(URL, {
          originState: form.originState,
          sameState: form.sameState.trim(),
          sameRegion: form.sameRegion.trim() || null,
          elsewhere: form.elsewhere.trim() || null,
        })
      ).data,
    onSuccess: (delivery) => {
      queryClient.setQueryData(KEY, delivery);
      setEdit(null);
      setSaved(true);
    },
  });
  const reset = useMutation({
    mutationFn: async () => (await axiosInstance.delete<Delivery>(URL)).data,
    onSuccess: (delivery) => {
      queryClient.setQueryData(KEY, delivery);
      setEdit(null);
      setSaved(false);
    },
  });

  if (data.isError) return <p role="alert" className="text-red-400">{errorMessage(data.error, "Your delivery prices could not be loaded.")}</p>;
  if (!data.data) return <Loader2 className="animate-spin" aria-label="Loading delivery prices" />;
  const { rates, flatFee, states } = data.data;
  const form = edit ?? toForm(rates);
  const change = (field: keyof Form) => (value: string) => {
    setSaved(false);
    save.reset();
    reset.reset();
    setEdit({ ...form, [field]: value });
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    reset.reset();
    save.mutate(form);
  };
  const error = save.error ?? reset.error;
  // One change at a time, so the last answer is what is stored and shown.
  const busy = save.isPending || reset.isPending;

  return (
    <section aria-labelledby="delivery-heading" className="rounded-lg border border-slate-800 bg-slate-900 p-5 text-sm">
      <h2 id="delivery-heading" className="flex items-center gap-2 font-semibold">
        <Truck size={18} aria-hidden /> Delivery prices
      </h2>
      <p className="mt-1 text-slate-400">
        {rates
          ? "Buyers pay these prices at checkout, based on the state in their address."
          : `You use Ebuy's standard delivery fee: ${naira(flatFee)} per order from your shop, anywhere in Nigeria. Set your own prices below.`}
      </p>

      <form onSubmit={submit} className="mt-4 space-y-4">
        <div>
          <label htmlFor="origin-state" className="block text-slate-300">
            Your shop sends parcels from
          </label>
          <select
            id="origin-state"
            required
            value={form.originState}
            onChange={(event) => change("originState")(event.target.value)}
            className="mt-1 w-72 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white focus:border-sky-500 focus:outline-none"
          >
            <option value="">Choose a state</option>
            {states.map((state) => (
              <option key={state} value={state}>
                {state === "FCT" ? "FCT (Abuja)" : state}
              </option>
            ))}
          </select>
        </div>
        <PriceField
          id="fee-same-state"
          label="Within your state"
          hint="Buyers in the same state as your shop."
          value={form.sameState}
          onChange={change("sameState")}
          required
        />
        <PriceField
          id="fee-same-region"
          label="Within your region"
          hint={`Other states in your geopolitical zone${rates && form.originState === rates.originState ? ` (${rates.region})` : ""}.`}
          value={form.sameRegion}
          onChange={change("sameRegion")}
        />
        <PriceField id="fee-elsewhere" label="Rest of Nigeria" hint="Every other state." value={form.elsewhere} onChange={change("elsewhere")} />

        <div className="flex flex-wrap items-center gap-2">
          <button type="submit" disabled={busy} className="rounded-lg bg-sky-600 px-4 py-2 font-medium hover:bg-sky-500 disabled:opacity-50">
            {save.isPending ? "Saving…" : "Save delivery prices"}
          </button>
          {rates && (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                if (!window.confirm(`Go back to Ebuy's standard fee of ${naira(flatFee)} everywhere?`)) return;
                save.reset();
                reset.mutate();
              }}
              className="rounded-lg border border-slate-700 px-4 py-2 text-slate-300 hover:bg-slate-800 disabled:opacity-50"
            >
              Use the standard fee instead
            </button>
          )}
          <span role="status" className="text-emerald-300">
            {saved ? "Saved. New orders use these prices." : ""}
          </span>
        </div>
      </form>
      <p className="mt-3 text-xs text-slate-500">Changes apply to new orders only. Orders already placed keep the fee the buyer paid.</p>
      {error && <p role="alert" className="mt-3 text-red-400">{errorMessage(error, "That could not be saved. Please try again.")}</p>}
    </section>
  );
};

export default DeliveryRates;
