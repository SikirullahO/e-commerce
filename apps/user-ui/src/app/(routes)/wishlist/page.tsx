"use client";

import useDeviceTracking from "apps/user-ui/src/hooks/useDeviceTracking";
import useLocationTracking from "apps/user-ui/src/hooks/useLocationTracking";
import useUser from "apps/user-ui/src/hooks/useUser";
import React from "react";
import { useStore } from "apps/user-ui/src/store";
import Link from "next/link";
import Image from "next/image";
import useCart from "apps/user-ui/src/hooks/useCart";
import { formatMoney } from "apps/user-ui/src/utils/money";

const WishListPage = () => {
  const { user } = useUser();

  const location = useLocationTracking();
  const deviceInfo = useDeviceTracking();
  const cart = useCart();
  const removeFromWishlist = useStore((state: any) => state.removeFromWishlist);
  const wishlist = useStore((state: any) => state.wishlist);

  const decreaseQuantity = (id: string) => {
    useStore.setState((state: any) => ({
      wishlist: state.wishlist.map((item: any) =>
        item.id === id && item.quantity > 1
          ? { ...item, quantity: item.quantity - 1 }
          : item,
      ),
    }));
  };

  const increaseQuantity = (id: string) => {
    useStore.setState((state: any) => ({
      wishlist: state.wishlist.map((item: any) =>
        item.id === id ? { ...item, quantity: (item.quantity ?? 1) + 1 } : item,
      ),
    }));
  };

  const removeItem = (id: string) => {
    removeFromWishlist(id, user, location, deviceInfo);
  };

  return (
    <div className="w-full bg-white">
      <div className="md:w-[80%] w-[95%] mx-auto min-h-screen">
        {/* Breadcrumb */}
        <div className="pb-[50px]">
          <h1 className="md:pt-[50px] font-medium text-[44px] leading-[1] mb-[16px] font-jost">
            Wishlist
          </h1>
          <Link href={"/"} className="text-[#55585b] hover:underline">
            Home
          </Link>
          <span className="inline-block p-[1.5px] mx-1 bg-[#a8acb0] rounded-full"></span>
          <span className="text-[#55585b]">Wishlist</span>
        </div>

        {/* If the wishlist is empty */}
        {wishlist.length === 0 ? (
          <div className="text-center text-gray-600 text-lg">
            Your wishlist is empty! Start adding products.
          </div>
        ) : (
          <div className="flex flex-col gap-10">
            {/* Wishlist Items Table */}
            <table className="w-full border-collapse">
              <thead className="bg-[#f1f3f4]">
                <tr>
                  <th className="py-3 text-left pl-4">Product</th>
                  <th className="py-3 text-left pl-4">Price</th>
                  <th className="py-3 text-left pl-4">Quantity</th>
                  <th className="py-3 text-left pl-4">Action</th>
                  <th className="py-3 text-left pl-4"></th>
                </tr>
              </thead>
              <tbody>
                {wishlist?.map((item: any) => (
                  <tr key={item.id} className="border-b border-b-[#0000000e]">
                    <td className="flex items-center gap-3 p-4">
                      {item.images?.[0]?.url ? (
                        <Image
                          src={item.images[0].url}
                          alt={item.title}
                          width={80}
                          height={80}
                          className="rounded"
                        />
                      ) : (
                        <div className="w-[80px] h-[80px] rounded bg-gray-100" />
                      )}
                      <span>{item.title}</span>
                    </td>
                    <td className="px-6 text-lg">
                      {formatMoney(item?.sale_price, item?.currency)}
                    </td>

                    <td>
                      <div className="flex justify-center items-center border border-gray-200 rounded-[20px] w-[90%] p-[2px]">
                        <button
                          type="button"
                          aria-label="Decrease quantity"
                          className="text-black cursor-pointer text-xl"
                          onClick={() => decreaseQuantity(item?.id)}
                        >
                          -
                        </button>
                        <span className="px-4">{item?.quantity}</span>
                        <button
                          type="button"
                          aria-label="Increase quantity"
                          className="text-black cursor-pointer text-xl"
                          onClick={() => increaseQuantity(item?.id)}
                        >
                          +
                        </button>
                      </div>
                    </td>

                    <td>
                      <button
                        type="button"
                        disabled={cart.contains(item.id) || cart.isUpdating}
                        className="bg-[#2295FF] cursor-pointer text-white px-5 py-2 rounded-md hover:bg-[#007bff] transition-all disabled:opacity-60 disabled:cursor-not-allowed"
                        onClick={() => {
                          cart
                            .add(
                              item,
                              item.quantity ?? 1,
                              item.selectedOptions ?? {},
                            )
                            .catch((error: unknown) => {
                              console.error("Could not add to cart:", error);
                            });
                        }}
                      >
                        {cart.contains(item.id) ? "In cart" : "Add to cart"}
                      </button>
                    </td>
                    <td>
                      <button
                        type="button"
                        className="text-[#818487] cursor-pointer hover:text-[#ff1826] transition duration-200"
                        onClick={() => removeItem(item.id)}
                      >
                        x Remove
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};

export default WishListPage;
