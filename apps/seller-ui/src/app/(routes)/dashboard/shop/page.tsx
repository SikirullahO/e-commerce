"use client";

import Link from "next/link";
import React, { ChangeEvent, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AxiosError } from "axios";
import {
  CalendarDays,
  Camera,
  Clock,
  Globe,
  ImageOff,
  Link2,
  Loader2,
  MapPin,
  Pencil,
  Star,
  Users,
} from "lucide-react";
import {
  fetchOwnShop,
  fetchShopProducts,
  fetchShopReviews,
  OwnShop,
  readImageFile,
  safeUrl,
  SHOP_QUERY_KEY,
  uploadShopImage,
} from "apps/seller-ui/src/shared/modules/shop/shop-api";

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const TABS = ["Products", "Offers", "Reviews"] as const;
type Tab = (typeof TABS)[number];

const errorMessage = (error: unknown, fallback: string) =>
  (error instanceof AxiosError && error.response?.data?.message) || fallback;

const formatDate = (iso: string) =>
  new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeZone: "Africa/Lagos" }).format(
    new Date(iso),
  );

const money = (amount: number, currency: string) =>
  new Intl.NumberFormat("en-NG", { style: "currency", currency }).format(amount);

/** A hidden file input behind a button; uploads the chosen image right away. */
const useImageUpload = (kind: "avatar" | "cover") => {
  const queryClient = useQueryClient();
  const inputRef = useRef<HTMLInputElement>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const upload = useMutation({
    mutationFn: (dataUrl: string) => uploadShopImage(kind, dataUrl),
    onSuccess: (shop) => queryClient.setQueryData(SHOP_QUERY_KEY, shop),
  });

  const onChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || upload.isPending) return;
    setLocalError(null);
    if (!file.type.startsWith("image/")) return setLocalError("Choose an image file.");
    if (file.size > MAX_IMAGE_BYTES) return setLocalError("The image must be 5 MB or smaller.");
    try {
      upload.mutate(await readImageFile(file));
    } catch (error) {
      setLocalError(error instanceof Error ? error.message : "The image could not be read.");
    }
  };

  const error =
    localError ?? (upload.isError ? errorMessage(upload.error, "The image could not be uploaded.") : null);
  return { inputRef, onChange, pending: upload.isPending, error };
};

const ProductsTab = ({ shopId, offersOnly }: { shopId: string; offersOnly: boolean }) => {
  const products = useQuery({
    queryKey: ["seller-shop-products", shopId, offersOnly],
    queryFn: () => fetchShopProducts(shopId, offersOnly),
  });
  if (products.isError) return <p role="alert" className="text-red-400">Products could not be loaded.</p>;
  if (!products.data) return <Loader2 className="animate-spin" aria-label="Loading products" />;
  if (products.data.products.length === 0) {
    return (
      <p className="rounded-lg bg-slate-900 p-6 text-sm text-slate-400">
        {offersOnly ? "No offers are running right now." : "No products available yet."}{" "}
        <Link href={offersOnly ? "/dashboard/create-event" : "/dashboard/create-product"} className="text-sky-400 hover:underline">
          {offersOnly ? "Create an event" : "Add a product"}
        </Link>
      </p>
    );
  }
  return (
    <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      {products.data.products.map((product) => (
        <li key={product.id} className="overflow-hidden rounded-lg border border-slate-800 bg-slate-900">
          {product.images[0]?.url ? (
            <img src={product.images[0].url} alt="" className="h-40 w-full object-cover" />
          ) : (
            <div className="flex h-40 items-center justify-center bg-slate-800 text-slate-500">
              <ImageOff aria-hidden="true" />
            </div>
          )}
          <div className="p-3">
            <p className="line-clamp-1 font-medium">{product.title}</p>
            <p className="mt-1 text-sm">
              <span className="font-semibold">{money(product.sale_price, product.currency)}</span>
              {product.regular_price > product.sale_price && (
                <span className="ml-2 text-slate-500 line-through">
                  {money(product.regular_price, product.currency)}
                </span>
              )}
            </p>
            <p className="mt-1 text-xs text-slate-400">{product.stock} in stock</p>
          </div>
        </li>
      ))}
    </ul>
  );
};

const ReviewsTab = ({ shopId }: { shopId: string }) => {
  const reviews = useQuery({
    queryKey: ["seller-shop-reviews", shopId],
    queryFn: () => fetchShopReviews(shopId),
  });
  if (reviews.isError) return <p role="alert" className="text-red-400">Reviews could not be loaded.</p>;
  if (!reviews.data) return <Loader2 className="animate-spin" aria-label="Loading reviews" />;
  if (reviews.data.length === 0) {
    return <p className="rounded-lg bg-slate-900 p-6 text-sm text-slate-400">No reviews yet.</p>;
  }
  return (
    <ul className="space-y-3">
      {reviews.data.map((review) => (
        <li key={review.id} className="rounded-lg border border-slate-800 bg-slate-900 p-4">
          <div className="flex justify-between text-sm">
            <span className="font-medium">{review.reviewerName}</span>
            <time dateTime={review.createdAt} className="text-slate-400">
              {formatDate(review.createdAt)}
            </time>
          </div>
          <p className="mt-1 text-sm text-amber-300" aria-label={`${review.rating} out of 5 stars`}>
            {"★".repeat(review.rating)}
            <span className="text-slate-600">{"★".repeat(5 - review.rating)}</span>
          </p>
          {review.review && <p className="mt-2 text-sm text-slate-300">{review.review}</p>}
        </li>
      ))}
    </ul>
  );
};

const ShopView = ({ shop }: { shop: OwnShop }) => {
  const [tab, setTab] = useState<Tab>("Products");
  const cover = useImageUpload("cover");
  const avatar = useImageUpload("avatar");
  const website = safeUrl(shop.website);
  const links = shop.socialLinks
    .map((link) => ({ ...link, url: safeUrl(link.url) }))
    .filter((link): link is { type: string; url: string } => link.url !== null);

  return (
    <div className="pb-12 text-white">
      <div className="relative h-[220px] md:h-[280px] bg-gradient-to-br from-slate-900 via-sky-900 to-slate-800">
        {shop.coverBannerUrl && (
          <img src={shop.coverBannerUrl} alt="" className="h-full w-full object-cover" />
        )}
        <input
          ref={cover.inputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          className="sr-only"
          onChange={cover.onChange}
          aria-label="Choose a cover image"
          tabIndex={-1}
        />
        <button
          type="button"
          disabled={cover.pending}
          onClick={() => cover.inputRef.current?.click()}
          className="absolute right-4 top-4 inline-flex items-center gap-2 rounded-md bg-black/70 px-3 py-1.5 text-sm hover:bg-black disabled:opacity-60"
        >
          {cover.pending ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <Pencil size={16} aria-hidden="true" />}
          {cover.pending ? "Uploading…" : "Edit cover"}
        </button>
        {cover.error && (
          <p role="alert" className="absolute right-4 top-14 rounded bg-red-950/90 px-3 py-1 text-sm text-red-200">
            {cover.error}
          </p>
        )}
      </div>

      <div className="relative z-10 mx-auto -mt-16 grid w-[94%] max-w-6xl gap-5 lg:grid-cols-3">
        <section className="lg:col-span-2 relative rounded-lg border border-slate-800 bg-slate-900 p-5 flex flex-col sm:flex-row gap-5">
          <div className="relative h-24 w-24 shrink-0">
            {shop.avatarUrl ? (
              <img src={shop.avatarUrl} alt="" className="h-24 w-24 rounded-full object-cover" />
            ) : (
              <span aria-hidden="true" className="flex h-24 w-24 items-center justify-center rounded-full bg-sky-700 text-3xl font-semibold">
                {shop.name.trim().charAt(0).toUpperCase()}
              </span>
            )}
            <input
              ref={avatar.inputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              className="sr-only"
              onChange={avatar.onChange}
              aria-label="Choose a shop logo"
              tabIndex={-1}
            />
            <button
              type="button"
              disabled={avatar.pending}
              onClick={() => avatar.inputRef.current?.click()}
              className="absolute bottom-0 right-0 flex h-8 w-8 items-center justify-center rounded-full border border-slate-700 bg-slate-800 hover:bg-slate-700 disabled:opacity-60"
            >
              {avatar.pending ? (
                <Loader2 size={15} className="animate-spin" aria-hidden="true" />
              ) : (
                <Camera size={15} aria-hidden="true" />
              )}
              <span className="sr-only">{avatar.pending ? "Uploading logo" : "Change shop logo"}</span>
            </button>
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h1 className="text-2xl font-semibold">{shop.name}</h1>
                {shop.bio && <p className="mt-1 text-sm text-slate-400">{shop.bio}</p>}
              </div>
              <Link
                href="/dashboard/shop/edit"
                className="inline-flex items-center gap-2 rounded-md border border-slate-700 px-3 py-1.5 text-sm hover:bg-slate-800"
              >
                <Pencil size={15} aria-hidden="true" /> Edit profile
              </Link>
            </div>
            {avatar.error && <p role="alert" className="mt-2 text-sm text-red-400">{avatar.error}</p>}
            <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-sm text-slate-300">
              <span className="flex items-center gap-1.5">
                <Star size={15} className="text-amber-400" aria-hidden="true" />
                {shop.reviewCount > 0 ? `${shop.rating.toFixed(1)} (${shop.reviewCount})` : "No ratings yet"}
              </span>
              <span className="flex items-center gap-1.5">
                <Users size={15} aria-hidden="true" />
                {shop.followerCount} {shop.followerCount === 1 ? "follower" : "followers"}
              </span>
            </div>
            <ul className="mt-3 space-y-1.5 text-sm text-slate-300">
              {shop.openingHours && (
                <li className="flex items-center gap-2"><Clock size={15} aria-hidden="true" /> {shop.openingHours}</li>
              )}
              <li className="flex items-center gap-2"><MapPin size={15} aria-hidden="true" /> {shop.address}</li>
            </ul>
          </div>
        </section>

        <aside className="rounded-lg border border-slate-800 bg-slate-900 p-5">
          <h2 className="font-semibold">Shop details</h2>
          <ul className="mt-3 space-y-2 text-sm text-slate-300">
            <li className="flex items-center gap-2">
              <CalendarDays size={15} aria-hidden="true" /> Joined {formatDate(shop.createdAt)}
            </li>
            {website && (
              <li className="flex min-w-0 items-center gap-2">
                <Globe size={15} aria-hidden="true" />
                <a href={website} target="_blank" rel="noopener noreferrer nofollow" className="truncate text-sky-400 hover:underline">
                  {new URL(website).host}
                </a>
              </li>
            )}
          </ul>
          {links.length > 0 && (
            <>
              <h3 className="mt-4 text-sm font-semibold">Follow us</h3>
              <ul className="mt-2 flex flex-wrap gap-2">
                {links.map((link) => (
                  <li key={link.url}>
                    <a
                      href={link.url}
                      target="_blank"
                      rel="noopener noreferrer nofollow"
                      className="inline-flex items-center gap-1 rounded-full bg-slate-800 px-3 py-1 text-xs capitalize hover:bg-slate-700"
                    >
                      <Link2 size={13} aria-hidden="true" /> {link.type}
                    </a>
                  </li>
                ))}
              </ul>
            </>
          )}
        </aside>
      </div>

      <div className="mx-auto mt-8 w-[94%] max-w-6xl">
        <div role="tablist" aria-label="Shop sections" className="flex gap-6 border-b border-slate-800">
          {TABS.map((name) => (
            <button
              key={name}
              type="button"
              role="tab"
              id={`tab-${name}`}
              aria-selected={tab === name}
              aria-controls={`panel-${name}`}
              onClick={() => setTab(name)}
              className={`-mb-px border-b-2 px-1 pb-3 text-sm font-semibold ${
                tab === name ? "border-sky-500 text-white" : "border-transparent text-slate-400 hover:text-slate-200"
              }`}
            >
              {name}
              {name === "Products" && ` (${shop.productCount})`}
              {name === "Reviews" && ` (${shop.reviewCount})`}
            </button>
          ))}
        </div>
        <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} className="mt-6">
          {tab === "Reviews" ? (
            <ReviewsTab shopId={shop.id} />
          ) : (
            <ProductsTab shopId={shop.id} offersOnly={tab === "Offers"} />
          )}
        </div>
      </div>
    </div>
  );
};

/** The seller's shop as buyers see it, with image and profile editing. */
const ShopPage = () => {
  const shop = useQuery({ queryKey: SHOP_QUERY_KEY, queryFn: fetchOwnShop });
  if (shop.isError) {
    return (
      <p role="alert" className="p-8 text-red-400">
        {errorMessage(shop.error, "Your shop could not be loaded.")}
      </p>
    );
  }
  if (!shop.data) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center text-white">
        <Loader2 className="animate-spin" aria-label="Loading your shop" />
      </div>
    );
  }
  return <ShopView shop={shop.data} />;
};

export default ShopPage;
