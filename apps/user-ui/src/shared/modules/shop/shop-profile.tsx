"use client";

import Link from "next/link";
import React, { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CalendarDays, Clock, Globe, Link2, MapPin, Users } from "lucide-react";
import { fetchProductPage } from "apps/user-ui/src/api/catalog";
import { fetchShop, fetchShopReviews } from "apps/user-ui/src/api/shops";
import ProductCard from "apps/user-ui/src/shared/components/cards/product-card";
import Ratings from "apps/user-ui/src/shared/components/ratings";
import ShopAvatar from "apps/user-ui/src/shared/components/shop-avatar";
import useHydrated from "apps/user-ui/src/hooks/useHydrated";
import { formatDate } from "apps/user-ui/src/utils/dates";
import { linkHost, safeExternalUrl } from "apps/user-ui/src/utils/links";
import FollowButton from "./follow-button";

const TABS = ["Products", "Offers", "Reviews"] as const;
type Tab = (typeof TABS)[number];

const ProductGrid = ({ shopId, offersOnly }: { shopId: string; offersOnly: boolean }) => {
  const query = `shopId=${shopId}&limit=24${offersOnly ? "&offers=true" : ""}`;
  const products = useQuery({
    queryKey: ["browse-products", query],
    queryFn: () => fetchProductPage(query),
  });

  if (products.isError) {
    return <p role="alert" className="text-red-600">Products could not be loaded.</p>;
  }
  if (!products.data) {
    return (
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
        {Array.from({ length: 4 }).map((_, index) => (
          <div key={index} className="h-[350px] bg-gray-200 animate-pulse rounded-xl" />
        ))}
      </div>
    );
  }
  if (products.data.products.length === 0) {
    return (
      <p className="bg-white rounded-xl p-8 text-center text-gray-600">
        {offersOnly ? "No offers running right now." : "No products available yet."}
      </p>
    );
  }
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
      {products.data.products.map((product) => (
        <ProductCard key={product.id} product={product} isEvent={offersOnly} />
      ))}
    </div>
  );
};

const ReviewList = ({ shopId }: { shopId: string }) => {
  const reviews = useQuery({
    queryKey: ["shop-reviews", shopId],
    queryFn: () => fetchShopReviews(shopId),
  });

  if (reviews.isError) {
    return <p role="alert" className="text-red-600">Reviews could not be loaded.</p>;
  }
  if (!reviews.data) return <p className="text-gray-500">Loading reviews…</p>;
  if (reviews.data.length === 0) {
    return (
      <p className="bg-white rounded-xl p-8 text-center text-gray-600">No reviews yet.</p>
    );
  }
  return (
    <ul className="space-y-3">
      {reviews.data.map((review) => (
        <li key={review.id} className="bg-white rounded-xl border border-gray-100 p-4">
          <div className="flex items-center justify-between gap-3">
            <span className="font-medium text-gray-900">{review.reviewerName}</span>
            <time dateTime={review.createdAt} className="text-xs text-gray-500">
              {formatDate(review.createdAt)}
            </time>
          </div>
          <div className="mt-1">
            <Ratings rating={review.rating} size={14} />
          </div>
          {review.review && <p className="mt-2 text-sm text-gray-700">{review.review}</p>}
        </li>
      ))}
    </ul>
  );
};

/** Public shop page: profile, follow, and the shop's products, offers and reviews. */
const ShopProfile = ({ shopId }: { shopId: string }) => {
  const hydrated = useHydrated();
  const [tab, setTab] = useState<Tab>("Products");
  const shopQuery = useQuery({
    queryKey: ["shop", shopId],
    queryFn: () => fetchShop(shopId),
    retry: (count, error) =>
      (error as { response?: { status?: number } }).response?.status !== 404 && count < 2,
  });

  const shop = hydrated ? shopQuery.data : undefined;
  const status = (shopQuery.error as { response?: { status?: number } } | null)?.response?.status;

  if (hydrated && shopQuery.isError) {
    return (
      <div className="md:w-[80%] w-[95%] mx-auto py-16 text-center">
        <h1 className="text-2xl font-semibold">
          {status === 404 || status === 400 ? "Shop not found" : "This shop could not be loaded"}
        </h1>
        <Link href="/shops" className="mt-4 inline-block text-blue-600 hover:underline">
          Browse all shops
        </Link>
      </div>
    );
  }

  if (!shop) {
    return (
      <div aria-busy="true" aria-label="Loading shop">
        <div className="h-[260px] bg-gray-200 animate-pulse" />
        <div className="md:w-[80%] w-[95%] mx-auto -mt-16 h-[180px] bg-white rounded-xl animate-pulse" />
      </div>
    );
  }

  const website = safeExternalUrl(shop.website);
  const socialLinks = shop.socialLinks
    .map((link) => ({ label: link.type, url: safeExternalUrl(link.url) }))
    .filter((link): link is { label: string | undefined; url: string } => link.url !== null);

  return (
    <div className="pb-12">
      <div className="h-[220px] md:h-[280px] bg-gradient-to-br from-brand-dark via-brand to-brand-light">
        {shop.coverBannerUrl && (
          <img src={shop.coverBannerUrl} alt="" className="h-full w-full object-cover" />
        )}
      </div>

      <div className="md:w-[80%] w-[95%] mx-auto -mt-16 grid gap-5 lg:grid-cols-3">
        <section className="lg:col-span-2 bg-white rounded-xl border border-gray-100 shadow-sm p-5 flex flex-col sm:flex-row gap-5">
          <ShopAvatar name={shop.name} url={shop.avatarUrl} size={96} />
          <div className="flex-1 min-w-0">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h1 className="font-Poppins text-2xl font-semibold text-gray-900">{shop.name}</h1>
                {shop.bio && <p className="mt-1 text-sm text-gray-600">{shop.bio}</p>}
              </div>
              <FollowButton shop={shop} />
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-gray-600">
              <Ratings rating={shop.reviewCount > 0 ? shop.rating : 0} size={14} showValue />
              <span className="flex items-center gap-1.5">
                <Users size={15} aria-hidden="true" />
                {shop.followerCount.toLocaleString("en-NG")}{" "}
                {shop.followerCount === 1 ? "follower" : "followers"}
              </span>
            </div>
            <ul className="mt-3 space-y-1.5 text-sm text-gray-600">
              {shop.openingHours && (
                <li className="flex items-center gap-2">
                  <Clock size={15} aria-hidden="true" /> {shop.openingHours}
                </li>
              )}
              <li className="flex items-center gap-2">
                <MapPin size={15} aria-hidden="true" /> {shop.address}
              </li>
            </ul>
          </div>
        </section>

        <aside className="bg-white rounded-xl border border-gray-100 shadow-sm p-5">
          <h2 className="font-semibold text-gray-900">Shop details</h2>
          <ul className="mt-3 space-y-2 text-sm text-gray-600">
            <li className="flex items-center gap-2">
              <CalendarDays size={15} aria-hidden="true" /> Joined {formatDate(shop.createdAt)}
            </li>
            {website && (
              <li className="flex items-center gap-2 min-w-0">
                <Globe size={15} aria-hidden="true" />
                <a href={website} target="_blank" rel="noopener noreferrer nofollow" className="text-blue-600 hover:underline truncate">
                  {linkHost(website)}
                </a>
              </li>
            )}
          </ul>
          {socialLinks.length > 0 && (
            <>
              <h3 className="mt-4 text-sm font-semibold text-gray-900">Follow us</h3>
              <ul className="mt-2 flex flex-wrap gap-2">
                {socialLinks.map((link) => (
                  <li key={link.url}>
                    <a
                      href={link.url}
                      target="_blank"
                      rel="noopener noreferrer nofollow"
                      className="inline-flex items-center gap-1 rounded-full bg-gray-100 px-3 py-1 text-xs text-gray-700 hover:bg-gray-200"
                    >
                      <Link2 size={13} aria-hidden="true" />
                      {link.label || linkHost(link.url)}
                    </a>
                  </li>
                ))}
              </ul>
            </>
          )}
        </aside>
      </div>

      <div className="md:w-[80%] w-[95%] mx-auto mt-8">
        <div role="tablist" aria-label="Shop sections" className="flex gap-6 border-b border-gray-200">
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
                tab === name
                  ? "border-blue-600 text-blue-700"
                  : "border-transparent text-gray-500 hover:text-gray-800"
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
            <ReviewList shopId={shop.id} />
          ) : (
            <ProductGrid shopId={shop.id} offersOnly={tab === "Offers"} />
          )}
        </div>
      </div>
    </div>
  );
};

export default ShopProfile;
