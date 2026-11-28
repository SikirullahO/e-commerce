"use client";

import Link from "next/link";
import React, { useEffect, useState } from "react";
import Ratings from "../ratings";
import { Eye, Heart, ShoppingBag } from "lucide-react";
import ProductImage from "../product-image";
import ProductDetailsCard from "./product-details.card";
import { useStore } from "apps/user-ui/src/store";
import useUser from "apps/user-ui/src/hooks/useUser";
import useLocationTracking from "apps/user-ui/src/hooks/useLocationTracking";
import useDeviceTracking from "apps/user-ui/src/hooks/useDeviceTracking";
import useCart from "apps/user-ui/src/hooks/useCart";
import { formatMoney } from "apps/user-ui/src/utils/money";

const ProductCard = ({
  product,
  isEvent,
}: {
  product: any;
  isEvent?: boolean;
}) => {
  const [timeLeft, setTimeLeft] = useState("");
  const [open, setOpen] = useState(false);
  const { user } = useUser();
  const location = useLocationTracking();
  const deviceInfo = useDeviceTracking();
  const addToWishlist = useStore((state: any) => state.addToWishlist);
  const removeFromWishlist = useStore((state: any) => state.removeFromWishlist);
  const wishlist = useStore((state: any) => state.wishlist);
  const isWishlisted = wishlist.some((item: any) => item.id === product.id);
  const cart = useCart();
  const isInCart = cart.contains(product.id);
  const outOfStock = (product?.stock ?? 0) <= 0;

  useEffect(() => {
    if (isEvent && product?.ending_date) {
      const updateTimeLeft = () => {
        const diff = new Date(product.ending_date).getTime() - Date.now();

        if (diff <= 0) {
          setTimeLeft("Expired");
          clearInterval(interval);
          return;
        }

        const days = Math.floor(diff / (1000 * 60 * 60 * 24));
        const hours = Math.floor((diff / (1000 * 60 * 60)) % 24);
        const minutes = Math.floor((diff / (1000 * 60)) % 60);
        setTimeLeft(`${days}d ${hours}h ${minutes}m left with this price`);
      };

      const interval = setInterval(updateTimeLeft, 60000);
      updateTimeLeft();

      return () => clearInterval(interval);
    }
    return;
  }, [isEvent, product?.ending_date]);

  const discountPercent =
    product?.regular_price > product?.sale_price
      ? Math.round((1 - product.sale_price / product.regular_price) * 100)
      : 0;
  const imageUrl: string | undefined = product?.images?.[0]?.url;

  return (
    <div className="group w-full min-h-[350px] h-max bg-white rounded-xl border border-gray-100 shadow-sm hover:shadow-md transition-shadow relative overflow-hidden">
      <div className="absolute top-2 left-2 z-10 flex flex-col items-start gap-1">
        {isEvent && (
          <span className="bg-red-600 text-white text-[10px] font-semibold px-2 py-0.5 rounded-full">
            OFFER
          </span>
        )}
        {discountPercent > 0 && (
          <span className="bg-rose-500 text-white text-[10px] font-semibold px-2 py-0.5 rounded-full">
            -{discountPercent}%
          </span>
        )}
        {outOfStock ? (
          <span className="bg-gray-800 text-white text-[10px] font-semibold px-2 py-0.5 rounded-full">
            Out of stock
          </span>
        ) : (
          product?.stock <= 5 && (
            <span className="bg-amber-100 text-amber-800 text-[10px] font-semibold px-2 py-0.5 rounded-full">
              Only {product.stock} left
            </span>
          )
        )}
      </div>

      <Link href={`/product/${product?.slug}`} className="block bg-gray-50 overflow-hidden">
        <ProductImage
          src={imageUrl}
          alt={product?.title ?? "Product"}
          className="w-full h-[200px] object-cover mx-auto group-hover:scale-105 transition-transform duration-300"
        />
      </Link>

      <div className="p-3">
        {product?.Shop && (
          <Link
            href={`/shop/${product.Shop.id}`}
            className="block text-xs font-medium text-blue-600 hover:underline truncate"
          >
            {product.Shop.name}
          </Link>
        )}

        <Link href={`/product/${product?.slug}`}>
          <h3 className="mt-1 text-[15px] font-semibold text-gray-800 line-clamp-1 hover:text-blue-600">
            {product?.title}
          </h3>
        </Link>

        <div className="mt-1.5">
          <Ratings rating={product?.ratings} size={14} />
        </div>

        <div className="mt-2.5 flex justify-between items-end gap-2">
          <div className="flex items-baseline gap-1.5 min-w-0 flex-wrap">
            <span className="text-base font-bold text-gray-900">
              {formatMoney(product?.sale_price, product?.currency)}
            </span>
            {product?.regular_price > product?.sale_price && (
              <span className="text-xs line-through text-gray-400">
                {formatMoney(product?.regular_price, product?.currency)}
              </span>
            )}
          </div>
          <span className="text-emerald-600 text-xs font-medium whitespace-nowrap">
            {(product.totalSales ?? 0).toLocaleString("en-NG")} sold
          </span>
        </div>

        {isEvent && timeLeft && (
          <p className="mt-2 inline-block text-[11px] font-medium bg-orange-50 text-orange-600 px-2 py-0.5 rounded">
            {timeLeft}
          </p>
        )}
      </div>

      <div className="absolute z-10 flex flex-col gap-2 right-2 top-2">
        <button
          type="button"
          aria-label={isWishlisted ? "Remove from wishlist" : "Add to wishlist"}
          aria-pressed={isWishlisted}
          className="bg-white/95 rounded-full p-1.5 shadow hover:scale-110 transition"
          onClick={() =>
            isWishlisted
              ? removeFromWishlist(product.id, user, location, deviceInfo)
              : addToWishlist(product, user, location, deviceInfo)
          }
        >
          <Heart
            size={18}
            fill={isWishlisted ? "#ef4444" : "transparent"}
            stroke={isWishlisted ? "#ef4444" : "#4b5563"}
          />
        </button>
        <button
          type="button"
          aria-label="Quick view"
          className="bg-white/95 rounded-full p-1.5 shadow text-gray-600 hover:scale-110 transition"
          onClick={() => setOpen(!open)}
        >
          <Eye size={18} />
        </button>
        <button
          type="button"
          aria-label={isInCart ? "In your cart" : "Add to cart"}
          disabled={isInCart || outOfStock || cart.isUpdating}
          className="bg-white/95 rounded-full p-1.5 shadow text-gray-600 hover:scale-110 transition disabled:opacity-50 disabled:hover:scale-100"
          onClick={() => {
            cart.add(product, 1).catch((error: unknown) => {
              console.error("Could not add to cart:", error);
            });
          }}
        >
          <ShoppingBag size={18} />
        </button>
      </div>

      {open && <ProductDetailsCard data={product} setOpen={setOpen} />}
    </div>
  );
};

export default ProductCard;
