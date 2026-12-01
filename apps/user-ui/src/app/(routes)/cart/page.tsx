"use client";

import Image from "next/image";
import Link from "next/link";
import React, { useState } from "react";
import { Loader2 } from "lucide-react";
import useCart from "apps/user-ui/src/hooks/useCart";
import { apiErrorMessage, CartItem } from "apps/user-ui/src/api/commerce";
import { formatMoney } from "apps/user-ui/src/utils/money";
import RecommendedProducts from "apps/user-ui/src/shared/modules/recommendations/recommended-products";
import { fetchForCart, recommendationKeys } from "apps/user-ui/src/api/recommendations";

const PROBLEM_TEXT: Record<NonNullable<CartItem["problem"]>, string> = {
  unavailable: "No longer available. Remove it to continue.",
  insufficient_stock: "Not enough stock for this quantity.",
};

const CartPage = () => {
  const cart = useCart();
  const [error, setError] = useState<string | null>(null);

  const run = (action: Promise<void>) => {
    setError(null);
    action.catch((err: unknown) => {
      setError(
        apiErrorMessage(
          err,
          "Your cart could not be updated. Please try again.",
        ),
      );
    });
  };

  // Guests see an estimate (computed in kobo); signed-in buyers see the
  // server's subtotal.
  const guestSubtotal =
    cart.items.reduce(
      (sum, item) => sum + Math.round(item.unitPrice * 100) * item.quantity,
      0,
    ) / 100;
  const currency = cart.items[0]?.currency ?? "NGN";
  const subtotalText = cart.subtotals
    ? cart.subtotals
        .map((s) => formatMoney(s.amount, s.currency))
        .join(" + ") || formatMoney(0, currency)
    : formatMoney(guestSubtotal, currency);

  return (
    <div className="w-full bg-white">
      <div className="md:w-[80%] w-[95%] mx-auto min-h-screen">
        <div className="pb-[50px]">
          <h1 className="md:pt-[50px] font-medium text-[44px] leading-[1] mb-[16px] font-Jost">
            Shopping Cart
          </h1>
          <nav aria-label="Breadcrumb">
            <Link href="/" className="text-[#55585b] hover:underline">
              Home
            </Link>
            <span className="inline-block p-[1.5px] mx-1 bg-[#a8acb0] rounded-full" />
            <span className="text-[#55585b]">Cart</span>
          </nav>
        </div>

        {error && (
          <p role="alert" className="mb-4 text-red-600">
            {error}
          </p>
        )}

        {cart.isLoading ? (
          <div className="flex justify-center py-20">
            <Loader2 className="animate-spin" aria-label="Loading cart" />
          </div>
        ) : cart.items.length === 0 ? (
          <div className="text-center text-gray-600 text-lg">
            Your cart is empty.{" "}
            <Link href="/" className="text-blue-600 underline">
              Start shopping
            </Link>
          </div>
        ) : (
          <div className="lg:flex items-start gap-10">
            <table className="w-full lg:w-[70%] border-collapse">
              <thead className="bg-[#f1f3f4]">
                <tr>
                  <th scope="col" className="py-3 text-left pl-4">
                    Product
                  </th>
                  <th scope="col" className="py-3 text-left pl-4">
                    Price
                  </th>
                  <th scope="col" className="py-3 text-left pl-4">
                    Quantity
                  </th>
                  <th scope="col" className="py-3 text-left pl-4">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {cart.items.map((item) => (
                  <tr key={item.id} className="border-b border-b-[#0000000e]">
                    <td className="p-4">
                      <div className="flex items-center gap-4">
                        {item.image ? (
                          <Image
                            src={item.image}
                            alt={item.title}
                            height={80}
                            width={80}
                            className="rounded"
                          />
                        ) : (
                          <div className="w-[80px] h-[80px] rounded bg-gray-100" />
                        )}
                        <div className="flex flex-col">
                          <Link
                            href={`/product/${item.slug}`}
                            className="font-medium hover:underline"
                          >
                            {item.title}
                          </Link>
                          {(item.selectedOptions.color ||
                            item.selectedOptions.size) && (
                            <span className="text-sm text-gray-500">
                              {item.selectedOptions.color && (
                                <span className="inline-flex items-center gap-1">
                                  Color:
                                  <span
                                    aria-label={item.selectedOptions.color}
                                    className="inline-block w-3 h-3 rounded-full border"
                                    style={{
                                      backgroundColor:
                                        item.selectedOptions.color,
                                    }}
                                  />
                                </span>
                              )}
                              {item.selectedOptions.size && (
                                <span className="ml-2">
                                  Size: {item.selectedOptions.size}
                                </span>
                              )}
                            </span>
                          )}
                          {item.problem && (
                            <span className="text-sm text-red-600">
                              {PROBLEM_TEXT[item.problem]}
                            </span>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="px-6 text-lg">
                      {formatMoney(item.unitPrice, item.currency)}
                    </td>
                    <td>
                      <div className="flex justify-center items-center border border-gray-200 rounded-[20px] w-[90%] p-[2px]">
                        <button
                          type="button"
                          aria-label={`Decrease quantity of ${item.title}`}
                          className="text-black text-xl px-2 disabled:opacity-40"
                          disabled={item.quantity <= 1 || cart.isUpdating}
                          onClick={() =>
                            run(cart.setQuantity(item.id, item.quantity - 1))
                          }
                        >
                          -
                        </button>
                        <span className="px-4" aria-live="polite">
                          {item.quantity}
                        </span>
                        <button
                          type="button"
                          aria-label={`Increase quantity of ${item.title}`}
                          className="text-black text-xl px-2 disabled:opacity-40"
                          disabled={
                            item.quantity >= item.stock || cart.isUpdating
                          }
                          onClick={() =>
                            run(cart.setQuantity(item.id, item.quantity + 1))
                          }
                        >
                          +
                        </button>
                      </div>
                    </td>
                    <td className="text-center">
                      <button
                        type="button"
                        className="text-[#818487] hover:text-[#ff1826] transition duration-200 disabled:opacity-40"
                        disabled={cart.isUpdating}
                        onClick={() => run(cart.remove(item.id))}
                      >
                        Remove
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            <aside className="p-6 shadow-md w-full lg:w-[30%] bg-[#f9f9f9] rounded-lg mt-6 lg:mt-0">
              <div className="flex justify-between items-center text-[#010f1c] text-[20px] font-[550] pb-3">
                <span className="font-jost">Subtotal</span>
                <span>{subtotalText}</span>
              </div>
              <p className="text-sm text-gray-500 mb-4">
                Shipping is calculated at checkout.
              </p>

              {cart.signedIn ? (
                cart.canCheckout ? (
                  <Link
                    href="/checkout"
                    className="w-full flex items-center justify-center py-3 rounded-lg text-white bg-[#010f1c] hover:bg-[#0989FF] transition-all"
                  >
                    Proceed to Checkout
                  </Link>
                ) : (
                  <p className="text-sm text-red-600">
                    Fix the highlighted items to continue.
                  </p>
                )
              ) : (
                <Link
                  href="/login"
                  className="w-full flex items-center justify-center py-3 rounded-lg text-white bg-[#010f1c] hover:bg-[#0989FF] transition-all"
                >
                  Sign in to check out
                </Link>
              )}
            </aside>
          </div>
        )}
        {/* Based on what is in the cart right now; refreshed when it changes. */}
        <RecommendedProducts
          title="You might also need"
          enabled={cart.signedIn && cart.items.length > 0}
          queryKey={[...recommendationKeys.forCart, cart.items.map((item) => item.productId).sort().join(",")]}
          fetcher={() => fetchForCart(5)}
        />
      </div>
    </div>
  );
};

export default CartPage;
