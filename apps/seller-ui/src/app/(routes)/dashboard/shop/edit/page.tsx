"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import React, { FormEvent, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AxiosError } from "axios";
import { ArrowLeft, Loader2, Plus, Save, Trash2 } from "lucide-react";
import {
  fetchOwnShop,
  OwnShop,
  saveShopProfile,
  SHOP_QUERY_KEY,
  ShopProfileInput,
  SOCIAL_LINK_TYPES,
} from "apps/seller-ui/src/shared/modules/shop/shop-api";

const MAX_BIO_WORDS = 100;
const MAX_SOCIAL_LINKS = 8;

const errorMessage = (error: unknown, fallback: string) =>
  (error instanceof AxiosError && error.response?.data?.message) || fallback;

const countWords = (text: string) => (text.trim() ? text.trim().split(/\s+/).length : 0);

const inputClass =
  "w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white outline-none focus:border-sky-500";

const toForm = (shop: OwnShop): ShopProfileInput => ({
  name: shop.name,
  bio: shop.bio ?? "",
  address: shop.address,
  openingHours: shop.openingHours ?? "",
  website: shop.website ?? "",
  socialLinks: shop.socialLinks,
});

const EditForm = ({ shop }: { shop: OwnShop }) => {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [form, setForm] = useState<ShopProfileInput>(() => toForm(shop));

  const save = useMutation({
    mutationFn: () =>
      saveShopProfile({
        ...form,
        // Rows left empty are dropped rather than rejected.
        socialLinks: form.socialLinks.filter((link) => link.url.trim() !== ""),
      }),
    onSuccess: (saved) => {
      queryClient.setQueryData(SHOP_QUERY_KEY, saved);
      // The sidebar shows the shop name and address from the session data.
      queryClient.invalidateQueries({ queryKey: ["seller"] });
      router.push("/dashboard/shop");
    },
  });

  const set = (key: keyof Omit<ShopProfileInput, "socialLinks">) => (
    event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
  ) => setForm((current) => ({ ...current, [key]: event.target.value }));

  const setLink = (index: number, change: Partial<ShopProfileInput["socialLinks"][number]>) =>
    setForm((current) => ({
      ...current,
      socialLinks: current.socialLinks.map((link, i) => (i === index ? { ...link, ...change } : link)),
    }));

  const words = countWords(form.bio);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (save.isPending || words > MAX_BIO_WORDS) return;
    save.mutate();
  };

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <div>
        <label htmlFor="shop-name" className="mb-1 block text-sm text-slate-300">Shop name</label>
        <input id="shop-name" required maxLength={80} value={form.name} onChange={set("name")} className={inputClass} />
      </div>
      <div>
        <label htmlFor="shop-bio" className="mb-1 block text-sm text-slate-300">
          Shop bio (max {MAX_BIO_WORDS} words)
        </label>
        <textarea id="shop-bio" required rows={3} value={form.bio} onChange={set("bio")} className={inputClass} aria-describedby="bio-count" />
        <p id="bio-count" className={`mt-1 text-xs ${words > MAX_BIO_WORDS ? "text-red-400" : "text-slate-500"}`}>
          {words} / {MAX_BIO_WORDS} words
        </p>
      </div>
      <div>
        <label htmlFor="shop-hours" className="mb-1 block text-sm text-slate-300">Opening hours</label>
        <input id="shop-hours" required maxLength={100} placeholder="Mon - Sat, 9am to 6pm" value={form.openingHours} onChange={set("openingHours")} className={inputClass} />
      </div>
      <div>
        <label htmlFor="shop-address" className="mb-1 block text-sm text-slate-300">Shop address</label>
        <input id="shop-address" required maxLength={200} value={form.address} onChange={set("address")} className={inputClass} />
      </div>
      <div>
        <label htmlFor="shop-website" className="mb-1 block text-sm text-slate-300">Website (optional)</label>
        <input id="shop-website" type="url" placeholder="https://" value={form.website} onChange={set("website")} className={inputClass} />
      </div>

      <fieldset>
        <legend className="mb-2 text-sm text-slate-300">Social links</legend>
        <ul className="space-y-2">
          {form.socialLinks.map((link, index) => (
            <li key={index} className="flex gap-2">
              <label className="sr-only" htmlFor={`link-type-${index}`}>Network</label>
              <select
                id={`link-type-${index}`}
                value={link.type}
                onChange={(event) => setLink(index, { type: event.target.value })}
                className="rounded-md border border-slate-700 bg-slate-950 px-2 text-sm capitalize text-white"
              >
                {SOCIAL_LINK_TYPES.map((type) => (
                  <option key={type} value={type}>{type === "x" ? "X (Twitter)" : type}</option>
                ))}
              </select>
              <label className="sr-only" htmlFor={`link-url-${index}`}>Link address</label>
              <input
                id={`link-url-${index}`}
                type="url"
                placeholder="https://"
                value={link.url}
                onChange={(event) => setLink(index, { url: event.target.value })}
                className={inputClass}
              />
              <button
                type="button"
                onClick={() =>
                  setForm((current) => ({
                    ...current,
                    socialLinks: current.socialLinks.filter((_, i) => i !== index),
                  }))
                }
                className="rounded-md bg-red-600 px-2.5 hover:bg-red-500"
              >
                <Trash2 size={16} aria-hidden="true" />
                <span className="sr-only">Remove this link</span>
              </button>
            </li>
          ))}
        </ul>
        {form.socialLinks.length < MAX_SOCIAL_LINKS && (
          <button
            type="button"
            onClick={() =>
              setForm((current) => ({
                ...current,
                socialLinks: [...current.socialLinks, { type: "instagram", url: "" }],
              }))
            }
            className="mt-2 inline-flex items-center gap-1 rounded-md bg-sky-700 px-3 py-1.5 text-sm hover:bg-sky-600"
          >
            <Plus size={15} aria-hidden="true" /> Add social link
          </button>
        )}
      </fieldset>

      {save.isError && (
        <p role="alert" className="rounded-md bg-red-950 p-3 text-sm text-red-200">
          {errorMessage(save.error, "Your shop profile could not be saved.")}
        </p>
      )}

      <button
        type="submit"
        disabled={save.isPending || words > MAX_BIO_WORDS}
        className="flex w-full items-center justify-center gap-2 rounded-md bg-sky-600 py-2.5 font-medium hover:bg-sky-500 disabled:opacity-60"
      >
        {save.isPending ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <Save size={16} aria-hidden="true" />}
        {save.isPending ? "Saving…" : "Save changes"}
      </button>
    </form>
  );
};

/** Edit Shop Profile: name, bio, hours, address, website and social links. */
const EditShopPage = () => {
  const shop = useQuery({ queryKey: SHOP_QUERY_KEY, queryFn: fetchOwnShop });
  return (
    <div className="p-8 text-white">
      <nav aria-label="Breadcrumb" className="text-sm text-slate-400">
        <Link href="/dashboard/shop" className="inline-flex items-center gap-1 hover:text-white">
          <ArrowLeft size={15} aria-hidden="true" /> Back to shop
        </Link>
      </nav>
      <div className="mx-auto mt-4 max-w-xl rounded-lg border border-slate-800 bg-slate-900 p-6">
        <h1 className="mb-5 text-xl font-semibold">Edit shop profile</h1>
        {shop.isError ? (
          <p role="alert" className="text-red-400">{errorMessage(shop.error, "Your shop could not be loaded.")}</p>
        ) : !shop.data ? (
          <Loader2 className="animate-spin" aria-label="Loading your shop" />
        ) : (
          <EditForm shop={shop.data} />
        )}
      </div>
    </div>
  );
};

export default EditShopPage;
