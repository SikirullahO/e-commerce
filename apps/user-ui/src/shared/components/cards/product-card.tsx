"use client";

import Link from "next/link";
import React, { useEffect, useState } from "react";
import Ratings from "../ratings";
import { Eye, Heart, ShoppingBag } from "lucide-react";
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

  return (
    <div className="w-full min-h-[350px] h-max bg-white rounded-lg relative">
      {isEvent && (
        <div className="absolute top-2 left-2 bg-red-600 text-white text-[10px] font-semibold px-2 py-1 rounded-sm shadow-md">
          OFFER
        </div>
      )}

      {product?.stock <= 5 && (
        <div className="absolute top-2 right-2 bg-yellow-400 text-slate-700  text-[10px] font-semibold ">
          Limited Stock
        </div>
      )}

      <Link href={`/product/${product?.slug}`}>
        {product?.images?.[0]?.url ? (
          <img
            src={product.images[0].url}
            alt={product?.title}
            width={300}
            height={300}
            className="w-full h-[200px] object-cover mx-auto rounded-t-md"
          />
        ) : (
          <div className="w-full h-[200px] bg-gray-200 flex items-center justify-center text-gray-500 rounded-t-md">
            No image available
          </div>
        )}
      </Link>

      <Link
        href={`/shop/${product?.Shop?.id}`}
        className="block text-blue-500 text-sm font-medium my-2 px-2"
      >
        {product?.Shop?.name}
      </Link>

      <Link href={`/product/${product?.slug}`}>
        <h3 className="text-base font-semibold px-2 text-gray-800 line-clamp-1">
          {product?.title}
        </h3>
      </Link>

      <div className="mt-2 px-2">
        <Ratings rating={product?.ratings} />
      </div>

      <div className="mt-3 flex justify-between items-center px-2">
        <div className="flex items-center gap-2">
          <span className="text-lg font-bold text-gray-900">
            {formatMoney(product?.sale_price, product?.currency)}
          </span>

          {product?.regular_price > product?.sale_price && (
            <span className="text-sm line-through text-gray-400">
              {formatMoney(product?.regular_price, product?.currency)}
            </span>
          )}
        </div>
        <span className="text-green-500 text-sm font-medium">
          {(product.totalSales ?? 0).toLocaleString()} sold
        </span>
      </div>

      {isEvent && timeLeft && (
        <div className="mt-2">
          <span className="inline-block text-xs bg-orange-100 text-orange-500">
            {timeLeft}
          </span>
        </div>
      )}

      <div className="absolute z-10 flex flex-col gap-3 right-3 top-10">
        <button
          type="button"
          aria-label={isWishlisted ? "Remove from wishlist" : "Add to wishlist"}
          aria-pressed={isWishlisted}
          className="bg-white rounded-full p-[6px] shadow-md hover:scale-110 transition"
          onClick={() =>
            isWishlisted
              ? removeFromWishlist(product.id, user, location, deviceInfo)
              : addToWishlist(product, user, location, deviceInfo)
          }
        >
          <Heart
            size={22}
            fill={isWishlisted ? "red" : "transparent"}
            stroke={isWishlisted ? "red" : "#4b5563"}
          />
        </button>
        <button
          type="button"
          aria-label="Quick view"
          className="bg-white rounded-full p-[6px] shadow-md text-[#4b5563] hover:scale-110 transition"
          onClick={() => setOpen(!open)}
        >
          <Eye size={22} />
        </button>
        <button
          type="button"
          aria-label={isInCart ? "In your cart" : "Add to cart"}
          disabled={isInCart || outOfStock || cart.isUpdating}
          className="bg-white rounded-full p-[6px] shadow-md text-[#4b5563] hover:scale-110 transition disabled:opacity-50 disabled:hover:scale-100"
          onClick={() => {
            cart.add(product, 1).catch((error: unknown) => {
              console.error("Could not add to cart:", error);
            });
          }}
        >
          <ShoppingBag size={22} />
        </button>
      </div>

      {open && <ProductDetailsCard data={product} setOpen={setOpen} />}
    </div>
  );
};

export default ProductCard;
