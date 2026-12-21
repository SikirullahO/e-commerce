import Link from "next/link";
import React from "react";
import { ArrowUpRight, MapPin, Star, Users } from "lucide-react";
import type { Shop } from "apps/user-ui/src/api/shops";
import ShopAvatar from "../shop-avatar";

const ShopCard = ({ shop }: { shop: Shop }) => (
  <article className="bg-white rounded-xl border border-gray-100 shadow-sm hover:shadow-md transition-shadow overflow-hidden">
    <div className="h-[110px] bg-gradient-to-br from-brand-dark to-brand-light">
      {shop.coverBannerUrl && (
        <img src={shop.coverBannerUrl} alt="" className="h-full w-full object-cover" loading="lazy" />
      )}
    </div>
    <div className="px-4 pb-4 -mt-9 flex flex-col items-center text-center">
      <ShopAvatar name={shop.name} url={shop.avatarUrl} size={72} />
      <h2 className="mt-2 font-semibold text-gray-900 line-clamp-1">{shop.name}</h2>
      <p className="mt-1 text-xs text-gray-500 flex items-center gap-1">
        <Users size={13} aria-hidden="true" />
        {shop.followerCount.toLocaleString("en-NG")}{" "}
        {shop.followerCount === 1 ? "follower" : "followers"}
      </p>
      <div className="mt-2 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-xs text-gray-600">
        <span className="flex items-center gap-1">
          <MapPin size={13} aria-hidden="true" />
          <span className="line-clamp-1">{shop.address}</span>
        </span>
        <span className="flex items-center gap-1">
          <Star size={13} className="fill-amber-400 text-amber-400" aria-hidden="true" />
          {shop.reviewCount > 0 ? shop.rating.toFixed(1) : "New"}
        </span>
      </div>
      <span className="mt-3 rounded-full bg-blue-50 px-3 py-0.5 text-xs font-medium text-blue-700">
        {shop.category}
      </span>
      <Link
        href={`/shop/${shop.id}`}
        className="mt-3 inline-flex items-center gap-1 text-sm font-semibold text-blue-600 hover:underline"
        aria-label={`Visit ${shop.name}`}
      >
        Visit shop <ArrowUpRight size={16} aria-hidden="true" />
      </Link>
    </div>
  </article>
);

export default ShopCard;
