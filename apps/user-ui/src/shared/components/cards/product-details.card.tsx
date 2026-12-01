import Image from "next/image";
import Link from "next/link";
import ProductImage from "apps/user-ui/src/shared/components/product-image";
import React, { useState } from "react";
import Ratings from "../ratings";
import { Heart, MapPin, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { CartIcon } from "apps/user-ui/src/assets/svgs/cart-icon";
import useUser from "apps/user-ui/src/hooks/useUser";
import useLocationTracking from "apps/user-ui/src/hooks/useLocationTracking";
import useDeviceTracking from "apps/user-ui/src/hooks/useDeviceTracking";
import { useStore } from "apps/user-ui/src/store";
import useCart from "apps/user-ui/src/hooks/useCart";
import { formatMoney } from "apps/user-ui/src/utils/money";
import { inboxLink } from "apps/user-ui/src/api/chat";

const ProductDetailsCard = ({
  data,
  setOpen,
}: {
  data: any;
  setOpen: (open: boolean) => void;
}) => {
  const [activeImage, setActiveImage] = useState(0);
  const [isSelected, setIsSelected] = useState(data?.colors?.[0] || "");
  const [quantity, setQuantity] = useState(1);
  const [isSizeSelected, setIsSizeSelected] = useState(data?.sizes?.[0] || "");

  const { user } = useUser();
  const location = useLocationTracking();
  const deviceInfo = useDeviceTracking();
  const addToWishlist = useStore((state: any) => state.addToWishlist);
  const removeFromWishlist = useStore((state: any) => state.removeFromWishlist);
  const wishlist = useStore((state: any) => state.wishlist);
  const isWishlisted = wishlist.some((item: any) => item.id === data.id);
  const cart = useCart();
  const isInCart = cart.contains(data.id);
  const outOfStock = (data?.stock ?? 0) <= 0;

  const estimatedDelivery = new Date();
  estimatedDelivery.setDate(estimatedDelivery.getDate() + 5);

  const router = useRouter();
  return (
    <div
      className="fixed flex items-center top-0 left-0 h-screen w-full bg-[#0000001d] z-50"
      onClick={() => setOpen(false)}
    >
      <div
        className="w-[90%] md:w-[70%] md:mt-14 2xl:mt-0 h-max overflow-scroll min-h-[70vh] p-4 md:p-6 bg-white shadow-md rounded-lg"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="w-full flex flex-col md:flex-row">
          <div className="w-full md:w-1/2 h-full">
            <ProductImage
              src={data?.images?.[activeImage]?.url}
              alt={data?.title ?? "Product image"}
              eager
              className="w-full h-[360px] rounded-lg object-contain"
            />
            {/* Thumnails */}
            <div className="flex gap-2 mt-4">
              {data?.images?.map((img: any, index: number) => (
                <div
                  key={index}
                  className={`cursor-pointer border rounded-md ${activeImage === index ? "border-gray-500 pt-1" : "border-transparent "}`}
                  onClick={() => setActiveImage(index)}
                >
                  <ProductImage
                    src={img?.url}
                    alt={`Thumbnail ${index + 1}`}
                    className="rounded-md w-[80px] h-[80px] object-cover"
                  />
                </div>
              ))}
            </div>
          </div>

          <div className="w-full md:w-1/2 md:pl-8 mt-6 md:mt-0">
            {/* Seller Info */}
            <div className="border-b relative pb-3 border-gray-200 flex items-center justify-between">
              <div className="flex items-start gap-3">
                {/* Shop Logo */}
                {data?.Shop?.avatar?.url ? (
                  <Image
                    src={data.Shop.avatar.url}
                    alt="Shop Logo"
                    width={60}
                    height={60}
                    className="rounded-full w-[60px] h-[60px] object-cover"
                  />
                ) : (
                  <div className="rounded-full w-[60px] h-[60px] bg-gray-200 flex items-center justify-center text-xl font-semibold text-gray-600">
                    {data?.Shop?.name?.charAt(0)?.toUpperCase() ?? "?"}
                  </div>
                )}
                <div>
                  <Link
                    href={`/shop/${data?.Shop?.id}`}
                    className="text-lg font-medium"
                  >
                    {data?.Shop?.name}
                  </Link>
                  {/* Shop Ratings */}
                  <span className="block mt-1">
                    <Ratings rating={data?.Shop?.ratings} size={14} showValue />
                  </span>

                  {/* Shop Location */}
                  <p className="text-gray-600 mt-1 flex items-center gap-2">
                    <MapPin size={20} />{" "}
                    {data?.Shop?.address || "Location Not Available"}
                  </p>

                  {/* Chat with Seller Button */}
                  <button
                    className="flex cursor-pointer items-center gap-2 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white font-medium"
                    onClick={() =>
                      router.push(
                        inboxLink(data?.Shop?.id, { productId: data?.id, label: data?.title }),
                      )
                    }
                  >
                    💬 Chat with Seller
                  </button>

                  <button className="w-full absolute cursor-pointer right-[-5px] top-[-50px] flex justify-end my-2 mt-[-10px] hover:bg-gray-200 rounded-full p-1 transition">
                    <X size={25} onClick={() => setOpen(false)} />
                  </button>
                </div>
                <h3 className="text-xl font-semibold mt-3">{data?.title}</h3>
                <p className="mt-2 text-gray-700 whitespace-pre-wrap w-full">
                  {data?.short_description}
                </p>
                {/* Brand */}
                {data?.brand && (
                  <p className="mt-2">
                    <strong>Brand:</strong> {data.brand}
                  </p>
                )}
                {/* Color & Size Selection */}
                <div className="flex flex-col md:flex-row items-start gap-5 mt-4">
                  {/* Color Options */}
                  {data?.colors?.length > 0 && (
                    <div>
                      <strong>Color:</strong>
                      <div className="flex gap-2 mt-1">
                        {data.colors.map((color: string, index: number) => (
                          <button
                            key={index}
                            className={`w-8 h-8 cursor-pointer rounded-full border-2 transition ${isSelected === color ? "border-gray-400 scale-110 shadow-md" : "border-transparent"}`}
                            onClick={() => setIsSelected(color)}
                            style={{ backgroundColor: color }}
                          ></button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Size Options */}
                  {data?.sizes?.length > 0 && (
                    <div>
                      <strong>Size:</strong>
                      <div className="flex gap-2 mt-1">
                        {data.sizes.map((size: string, index: number) => (
                          <button
                            key={index}
                            className={`px-4 py-1 cursor-pointer rounded-md transition ${
                              isSizeSelected === size
                                ? "bg-gray-800 text-white border-gray-800"
                                : "bg-gray-300 text-black border-transparent"
                            }`}
                            onClick={() => setIsSizeSelected(size)}
                          >
                            {size}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
                {/* Price Section */}
                <div className="mt-5 flex items-center gap-4">
                  <h3 className="text-2xl font-semibold text-gray-900">
                    {formatMoney(data?.sale_price, data?.currency)}
                  </h3>
                  {data?.regular_price && (
                    <h3 className="text-lg text-red-600 line-through">
                      {formatMoney(data?.regular_price, data?.currency)}
                    </h3>
                  )}
                </div>
                <div className="mt-5 flex items-center gap-5">
                  <div className="flex items-center rounded-md">
                    <button
                      type="button"
                      aria-label="Decrease quantity"
                      className="px-3 cursor-pointer py-1 bg-gray-300 hover:bg-gray-400   text-black font-semibold rounded-l-md"
                      onClick={() =>
                        setQuantity((prev) => Math.max(1, prev - 1))
                      }
                    >
                      -
                    </button>
                    <span className="px-4 bg-gray-100 py-1">{quantity}</span>
                    <button
                      type="button"
                      aria-label="Increase quantity"
                      disabled={quantity >= (data?.stock ?? 0)}
                      className="px-3 py-1 cursor-pointer bg-gray-300 hover:bg-gray-400   text-black font-semibold rounded-r-md disabled:opacity-50"
                      onClick={() =>
                        setQuantity((prev) =>
                          Math.min(prev + 1, data?.stock ?? prev),
                        )
                      }
                    >
                      +
                    </button>
                  </div>
                  <button
                    type="button"
                    disabled={isInCart || outOfStock || cart.isUpdating}
                    onClick={() => {
                      cart
                        .add(data, quantity, {
                          color: isSelected,
                          size: isSizeSelected,
                        })
                        .catch((error: unknown) => {
                          console.error("Could not add to cart:", error);
                        });
                    }}
                    className="flex items-center gap-2 px-4 py-2 bg-[#ff5722] hover:bg-[#e64a19] text-white font-medium rounded-lg transition disabled:opacity-60 disabled:cursor-not-allowed"
                  >
                    <CartIcon /> {isInCart ? "In Cart" : "Add to Cart"}
                  </button>
                  <button
                    type="button"
                    aria-label={
                      isWishlisted ? "Remove from wishlist" : "Add to wishlist"
                    }
                    aria-pressed={isWishlisted}
                    className="opacity-[.7] cursor-pointer hover:opacity-100 hover:scale-110 transition"
                    onClick={() =>
                      isWishlisted
                        ? removeFromWishlist(
                            data.id,
                            user,
                            location,
                            deviceInfo,
                          )
                        : addToWishlist(
                            {
                              ...data,
                              quantity,
                              selectedOptions: {
                                color: isSelected,
                                size: isSizeSelected,
                              },
                            },
                            user,
                            location,
                            deviceInfo,
                          )
                    }
                  >
                    <Heart
                      size={30}
                      fill={isWishlisted ? "red" : "transparent"}
                      color={isWishlisted ? "transparent" : "black"}
                    />
                  </button>
                </div>
                <div className="mt-3">
                  {data.stock > 0 ? (
                    <span className="text-green-600 font-semibold">
                      In Stock
                    </span>
                  ) : (
                    <span className="text-red-600 font-semibold">
                      Out of Stock
                    </span>
                  )}
                </div>{" "}
                <div className="mt-3 text-gray-600 text-sm">
                  Estimated Delivery:{" "}
                  <strong>{estimatedDelivery.toDateString()}</strong>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default ProductDetailsCard;
