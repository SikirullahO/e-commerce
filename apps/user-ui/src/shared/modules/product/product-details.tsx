"use client";

import Link from "next/link";
import ProductImage from "apps/user-ui/src/shared/components/product-image";
import React, { useEffect, useRef, useState } from "react";
import { Heart, MapPin } from "lucide-react";
import Ratings from "apps/user-ui/src/shared/components/ratings";
import ReviewsSection from "apps/user-ui/src/shared/modules/reviews/reviews-section";
import { CartIcon } from "apps/user-ui/src/assets/svgs/cart-icon";
import useUser from "apps/user-ui/src/hooks/useUser";
import useLocationTracking from "apps/user-ui/src/hooks/useLocationTracking";
import useDeviceTracking from "apps/user-ui/src/hooks/useDeviceTracking";
import { useStore } from "apps/user-ui/src/store";
import { trackEvent } from "apps/user-ui/src/utils/trackEvent";
import useCart from "apps/user-ui/src/hooks/useCart";
import { formatMoney } from "apps/user-ui/src/utils/money";
import MessageSellerLink from "apps/user-ui/src/shared/modules/chat/message-seller-link";
import RecommendedProducts from "apps/user-ui/src/shared/modules/recommendations/recommended-products";
import { fetchBoughtTogether, fetchSimilar, recommendationKeys } from "apps/user-ui/src/api/recommendations";

type ProductImage = { id?: string; url: string | null };
type ProductSpecification = { name: string; value: string };
type ProductShop = {
  id: string;
  name: string;
  address?: string | null;
  ratings?: number | null;
};

export type ProductDetailsData = {
  id: string;
  title: string;
  slug: string;
  short_description: string;
  detailed_description: string;
  images: ProductImage[];
  brand?: string | null;
  colors: string[];
  sizes: string[];
  stock: number;
  sale_price: number;
  currency?: string;
  regular_price: number;
  ratings?: number | null;
  reviewCount?: number;
  warranty?: string | null;
  cashOnDelivery?: string | null;
  custom_specifications?: ProductSpecification[] | null;
  shopId: string;
  Shop?: ProductShop | null;
};

const ProductDetails = ({ product }: { product: ProductDetailsData }) => {
  const images = product.images.filter((img): img is { url: string } =>
    Boolean(img.url),
  );
  const [activeImage, setActiveImage] = useState(0);
  const [color, setColor] = useState(product.colors?.[0] ?? "");
  const [size, setSize] = useState(product.sizes?.[0] ?? "");
  const [quantity, setQuantity] = useState(1);

  const { user } = useUser();
  const location = useLocationTracking();
  const deviceInfo = useDeviceTracking();

  const addToWishlist = useStore((state) => state.addToWishlist);
  const removeFromWishlist = useStore((state) => state.removeFromWishlist);
  const cart = useCart();
  const isInCart = cart.contains(product.id);
  const [cartError, setCartError] = useState<string | null>(null);
  const isWishlisted = useStore((state) =>
    state.wishlist.some((item) => item.id === product.id),
  );

  // Record one product view per page visit once the shopper is known.
  const viewTracked = useRef(false);
  useEffect(() => {
    if (viewTracked.current || !user?.id) return;
    viewTracked.current = true;
    trackEvent({
      action: "product_view",
      productId: product.id,
      location,
      device: deviceInfo,
    });
  }, [user?.id, product.id, location, deviceInfo]);

  const outOfStock = product.stock <= 0;
  const wishlistItem = { ...product, selectedOptions: { color, size } };

  const addToCart = () => {
    setCartError(null);
    cart.add(product, quantity, { color, size }).catch(() => {
      setCartError("Could not add this item to your cart. Please try again.");
    });
  };

  const specifications = Array.isArray(product.custom_specifications)
    ? product.custom_specifications
    : [];

  return (
    <div className="w-full bg-[#f5f5f5] py-6">
      <div className="w-[95%] md:w-[85%] mx-auto bg-white rounded-lg p-4 md:p-8 grid grid-cols-1 lg:grid-cols-2 gap-8">
        <div>
          <ProductImage
            src={images[activeImage]?.url}
            alt={product.title}
            eager
            className="w-full h-[420px] object-contain rounded-lg"
          />
          {images.length > 1 && (
            <div className="flex gap-2 mt-4 flex-wrap">
              {images.map((img, index) => (
                <button
                  type="button"
                  key={img.url}
                  aria-label={`Show image ${index + 1}`}
                  className={`border rounded-md p-1 ${activeImage === index ? "border-gray-600" : "border-transparent"}`}
                  onClick={() => setActiveImage(index)}
                >
                  <ProductImage
                    src={img.url}
                    alt={`${product.title} thumbnail ${index + 1}`}
                    className="rounded object-cover w-[72px] h-[72px]"
                  />
                </button>
              ))}
            </div>
          )}
        </div>

        <div>
          <h1 className="text-2xl md:text-3xl font-semibold text-gray-900">
            {product.title}
          </h1>
          <div className="mt-2 flex items-center gap-3">
            <Ratings rating={product.ratings} size={18} showValue />
            <a href="#reviews" className="text-sm text-gray-500 hover:underline">
              {product.reviewCount ?? 0} {(product.reviewCount ?? 0) === 1 ? "review" : "reviews"}
            </a>
          </div>
          <p className="mt-3 text-gray-700 whitespace-pre-wrap">
            {product.short_description}
          </p>

          {product.brand && (
            <p className="mt-3">
              <strong>Brand:</strong> {product.brand}
            </p>
          )}

          <div className="mt-5 flex items-center gap-4">
            <span className="text-3xl font-semibold text-gray-900">
              {formatMoney(product.sale_price, product.currency)}
            </span>
            {product.regular_price > product.sale_price && (
              <span className="text-lg text-red-600 line-through">
                {formatMoney(product.regular_price, product.currency)}
              </span>
            )}
          </div>

          <div className="flex flex-col sm:flex-row gap-6 mt-5">
            {product.colors?.length > 0 && (
              <div>
                <strong>Color:</strong>
                <div className="flex gap-2 mt-1">
                  {product.colors.map((option) => (
                    <button
                      type="button"
                      key={option}
                      aria-label={`Color ${option}`}
                      className={`w-8 h-8 rounded-full border-2 transition ${color === option ? "border-gray-500 scale-110" : "border-transparent"}`}
                      style={{ backgroundColor: option }}
                      onClick={() => setColor(option)}
                    />
                  ))}
                </div>
              </div>
            )}
            {product.sizes?.length > 0 && (
              <div>
                <strong>Size:</strong>
                <div className="flex gap-2 mt-1">
                  {product.sizes.map((option) => (
                    <button
                      type="button"
                      key={option}
                      className={`px-4 py-1 rounded-md transition ${size === option ? "bg-gray-800 text-white" : "bg-gray-200 text-black"}`}
                      onClick={() => setSize(option)}
                    >
                      {option}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="mt-6 flex items-center gap-4 flex-wrap">
            <div className="flex items-center rounded-md">
              <button
                type="button"
                className="px-3 py-1 bg-gray-300 hover:bg-gray-400 font-semibold rounded-l-md"
                onClick={() => setQuantity((prev) => Math.max(1, prev - 1))}
              >
                -
              </button>
              <span className="px-4 bg-gray-100 py-1">{quantity}</span>
              <button
                type="button"
                className="px-3 py-1 bg-gray-300 hover:bg-gray-400 font-semibold rounded-r-md disabled:opacity-60"
                onClick={() =>
                  setQuantity((prev) => Math.min(product.stock, prev + 1))
                }
                disabled={quantity >= product.stock}
              >
                +
              </button>
            </div>
            <button
              type="button"
              disabled={isInCart || outOfStock || cart.isUpdating}
              onClick={addToCart}
              className="flex items-center gap-2 px-5 py-2 bg-[#ff5722] hover:bg-[#e64a19] text-white font-medium rounded-lg transition disabled:opacity-60 disabled:cursor-not-allowed"
            >
              <CartIcon /> {isInCart ? "In Cart" : "Add to Cart"}
            </button>
            <button
              type="button"
              aria-label={
                isWishlisted ? "Remove from wishlist" : "Add to wishlist"
              }
              className="opacity-70 hover:opacity-100 hover:scale-110 transition"
              onClick={() =>
                isWishlisted
                  ? removeFromWishlist(product.id, user, location, deviceInfo)
                  : addToWishlist(wishlistItem, user, location, deviceInfo)
              }
            >
              <Heart
                size={30}
                fill={isWishlisted ? "red" : "transparent"}
                color={isWishlisted ? "transparent" : "black"}
              />
            </button>
          </div>

          {cartError && (
            <p role="alert" className="mt-3 text-sm text-red-600">
              {cartError}
            </p>
          )}

          <p
            className={`mt-3 font-semibold ${outOfStock ? "text-red-600" : "text-green-600"}`}
          >
            {outOfStock
              ? "Out of Stock"
              : `In Stock (${product.stock} available)`}
          </p>

          <div className="mt-4 text-sm text-gray-600 space-y-1">
            {product.warranty && <p>Warranty: {product.warranty}</p>}
            <p>
              Cash on delivery:{" "}
              {product.cashOnDelivery === "yes" ? "Available" : "Not available"}
            </p>
          </div>

          {product.Shop && (
            <div className="mt-6 border-t pt-4">
              <Link
                href={`/shop/${product.Shop.id}`}
                className="text-lg font-medium hover:underline"
              >
                {product.Shop.name}
              </Link>
              <div className="mt-1">
                <Ratings rating={product.Shop.ratings} size={14} showValue />
              </div>
              <p className="text-gray-600 mt-1 flex items-center gap-2">
                <MapPin size={18} />
                {product.Shop.address || "Location not available"}
              </p>
              <div className="mt-3">
                <MessageSellerLink shopId={product.Shop.id} productId={product.id} about={product.title} />
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="w-[95%] md:w-[85%] mx-auto bg-white rounded-lg p-4 md:p-8 mt-6">
        <h2 className="text-xl font-semibold mb-4">Product details</h2>
        {product.detailed_description ? (
          // Sanitized by the product service before it is returned.
          <div
            className="max-w-none"
            dangerouslySetInnerHTML={{ __html: product.detailed_description }}
          />
        ) : (
          <p className="text-gray-500">No additional details provided.</p>
        )}

        {specifications.length > 0 && (
          <table className="mt-6 w-full text-left border-collapse">
            <tbody>
              {specifications.map((spec) => (
                <tr key={`${spec.name}-${spec.value}`} className="border-b">
                  <th className="py-2 pr-4 font-medium text-gray-700 w-1/3">
                    {spec.name}
                  </th>
                  <td className="py-2 text-gray-600">{spec.value}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="w-[95%] md:w-[85%] mx-auto bg-white rounded-lg p-4 md:p-8 mt-6">
        <ReviewsSection
          target={{ kind: "product", id: product.id }}
          rating={product.ratings ?? 0}
          reviewCount={product.reviewCount ?? 0}
        />
      </div>

      <div className="w-[95%] md:w-[85%] mx-auto">
        <RecommendedProducts
          title="Frequently bought together"
          queryKey={recommendationKeys.together(product.id)}
          fetcher={() => fetchBoughtTogether(product.id, 5)}
        />
        <RecommendedProducts
          title="Similar items"
          queryKey={recommendationKeys.similar(product.id)}
          fetcher={() => fetchSimilar(product.id, 5)}
        />
      </div>
    </div>
  );
};

export default ProductDetails;
