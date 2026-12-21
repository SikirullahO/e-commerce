"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import React, { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AddressInput,
  apiErrorMessage,
  checkoutProblems,
  CheckoutProblem,
  createAddress,
  fetchAddresses,
  PaymentMethod,
  placeOrder,
  previewCheckout,
  startPayment,
} from "apps/user-ui/src/api/commerce";
import useCart, { CART_QUERY_KEY } from "apps/user-ui/src/hooks/useCart";
import useUser from "apps/user-ui/src/hooks/useUser";
import AddressForm from "apps/user-ui/src/shared/modules/checkout/address-form";
import { formatMoney } from "apps/user-ui/src/utils/money";

const ADDRESSES_QUERY_KEY = ["addresses"];

const CheckoutPage = () => {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { user, isLoading: userLoading } = useUser();
  const cart = useCart();

  // One key per visit to this page: retries and double clicks reuse it, so
  // the server returns the same order instead of creating another.
  const idempotencyKey = useRef(`checkout-${crypto.randomUUID()}`);

  const [addressId, setAddressId] = useState<string | null>(null);
  const [showAddressForm, setShowAddressForm] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("online");
  const [error, setError] = useState<string | null>(null);
  const [problems, setProblems] = useState<CheckoutProblem[]>([]);
  const [couponInput, setCouponInput] = useState("");
  const [appliedCoupon, setAppliedCoupon] = useState<string | undefined>();
  const [couponError, setCouponError] = useState<string | null>(null);

  useEffect(() => {
    if (!userLoading && !user) router.replace("/login");
  }, [user, userLoading, router]);

  const addresses = useQuery({
    queryKey: ADDRESSES_QUERY_KEY,
    queryFn: fetchAddresses,
    enabled: Boolean(user),
  });

  // Choose the default address once addresses load (or after one is added).
  const selectedAddressId =
    addressId ??
    addresses.data?.find((a) => a.isDefault)?.id ??
    addresses.data?.[0]?.id ??
    null;

  const addAddress = useMutation({
    mutationFn: (input: AddressInput) => createAddress(input),
    onSuccess: (address) => {
      queryClient.invalidateQueries({ queryKey: ADDRESSES_QUERY_KEY });
      setAddressId(address.id);
      setShowAddressForm(false);
    },
    onError: (err) =>
      setError(apiErrorMessage(err, "Could not save the address.")),
  });

  // Server-computed totals (shipping, discount, total) for the current cart.
  const cartSignature = cart.items
    .map((item) => `${item.id}:${item.quantity}`)
    .join(",");
  const preview = useQuery({
    queryKey: [
      "checkout-preview",
      paymentMethod,
      appliedCoupon ?? "",
      cartSignature,
      selectedAddressId ?? "",
    ],
    queryFn: () =>
      previewCheckout({
        paymentMethod,
        couponCode: appliedCoupon,
        addressId: selectedAddressId,
      }),
    enabled: Boolean(user) && cart.canCheckout,
    retry: false,
  });

  const applyCoupon = useMutation({
    mutationFn: (code: string) =>
      previewCheckout({
        paymentMethod,
        couponCode: code,
        addressId: selectedAddressId,
      }),
    onMutate: () => setCouponError(null),
    onSuccess: (_preview, code) => setAppliedCoupon(code),
    onError: (err, code) => {
      const all = checkoutProblems(err);
      const problem = all.find((p) =>
        ["invalid_coupon", "coupon_not_applicable"].includes(p.code),
      );
      // The code is fine but something else blocks the order (such as
      // delivery to this address): keep the code; the problem shows below
      // the totals.
      if (!problem && all.length > 0) {
        setAppliedCoupon(code);
        return;
      }
      setCouponError(
        problem?.message ?? apiErrorMessage(err, "This code cannot be used."),
      );
    },
  });

  const checkout = useMutation({
    mutationFn: async () => {
      if (!selectedAddressId) throw new Error("Choose a shipping address.");
      if (preview.data?.total == null) throw new Error("Wait for the total, then try again.");
      const { order } = await placeOrder(
        {
          addressId: selectedAddressId,
          paymentMethod,
          couponCode: appliedCoupon,
          // The order is placed only at the total shown.
          expectedTotal: preview.data.total,
        },
        idempotencyKey.current,
      );
      queryClient.invalidateQueries({ queryKey: CART_QUERY_KEY });

      if (order.paymentMethod === "cash_on_delivery") {
        router.push(`/orders/${order.id}?placed=1`);
        return;
      }
      try {
        const { authorizationUrl } = await startPayment(order.id);
        window.location.assign(authorizationUrl);
      } catch (err) {
        // The order exists; the buyer can retry payment from the order page.
        router.push(
          `/orders/${order.id}?payment_error=${encodeURIComponent(
            apiErrorMessage(err, "Payment could not be started."),
          )}`,
        );
      }
    },
    onMutate: () => {
      setError(null);
      setProblems([]);
    },
    onError: (err) => {
      setProblems(checkoutProblems(err));
      // Prices may have changed: show the current total.
      queryClient.invalidateQueries({ queryKey: ["checkout-preview"] });
      setError(
        err instanceof Error && !("response" in err)
          ? err.message
          : apiErrorMessage(
              err,
              "Your order could not be placed. Please try again.",
            ),
      );
    },
  });

  if (userLoading || !user || cart.isLoading) {
    return (
      <div className="flex justify-center py-24">
        <Loader2 className="animate-spin" aria-label="Loading" />
      </div>
    );
  }

  const subtotal = cart.subtotals?.[0];

  return (
    <div className="w-full bg-white">
      <div className="md:w-[80%] w-[95%] mx-auto min-h-screen py-10">
        <h1 className="text-3xl font-medium mb-6">Checkout</h1>

        {cart.items.length === 0 ? (
          <p className="text-gray-600">
            Your cart is empty.{" "}
            <Link href="/" className="text-blue-600 underline">
              Continue shopping
            </Link>
          </p>
        ) : (
          <div className="lg:flex gap-10 items-start">
            <div className="lg:w-[60%] space-y-8">
              <section aria-labelledby="shipping-heading">
                <h2
                  id="shipping-heading"
                  className="text-xl font-semibold mb-3"
                >
                  Shipping address
                </h2>
                {addresses.isLoading ? (
                  <Loader2
                    className="animate-spin"
                    aria-label="Loading addresses"
                  />
                ) : (
                  <fieldset className="space-y-2">
                    <legend className="sr-only">
                      Choose a shipping address
                    </legend>
                    {addresses.data?.map((address) => (
                      <label
                        key={address.id}
                        className={`flex gap-3 p-3 border rounded cursor-pointer ${
                          selectedAddressId === address.id
                            ? "border-blue-600"
                            : "border-gray-200"
                        }`}
                      >
                        <input
                          type="radio"
                          name="address"
                          value={address.id}
                          checked={selectedAddressId === address.id}
                          onChange={() => setAddressId(address.id)}
                        />
                        <span>
                          <span className="font-medium">
                            {address.fullName}
                          </span>{" "}
                          ({address.label})
                          <br />
                          {address.line1}
                          {address.line2 ? `, ${address.line2}` : ""},{" "}
                          {address.city}, {address.state}
                          <br />
                          {address.phoneNumber}
                        </span>
                      </label>
                    ))}
                  </fieldset>
                )}
                {showAddressForm || addresses.data?.length === 0 ? (
                  <div className="mt-4">
                    <AddressForm
                      isSaving={addAddress.isPending}
                      onSubmit={(input) => addAddress.mutate(input)}
                      onCancel={
                        addresses.data?.length
                          ? () => setShowAddressForm(false)
                          : undefined
                      }
                    />
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setShowAddressForm(true)}
                    className="mt-3 text-blue-600 underline"
                  >
                    Add a new address
                  </button>
                )}
              </section>

              <section aria-labelledby="payment-heading">
                <h2 id="payment-heading" className="text-xl font-semibold mb-3">
                  Payment
                </h2>
                <fieldset className="space-y-2">
                  <legend className="sr-only">Choose how to pay</legend>
                  <label className="flex items-center gap-3">
                    <input
                      type="radio"
                      name="payment"
                      checked={paymentMethod === "online"}
                      onChange={() => setPaymentMethod("online")}
                    />
                    Pay online with card, bank transfer or USSD (Paystack)
                  </label>
                  <label className="flex items-center gap-3">
                    <input
                      type="radio"
                      name="payment"
                      checked={paymentMethod === "cash_on_delivery"}
                      onChange={() => setPaymentMethod("cash_on_delivery")}
                    />
                    Pay on delivery
                  </label>
                </fieldset>
              </section>
            </div>

            <aside className="lg:w-[40%] p-6 bg-[#f9f9f9] rounded-lg shadow-md mt-8 lg:mt-0">
              <h2 className="text-xl font-semibold mb-4">Order summary</h2>
              <ul className="space-y-2 mb-4">
                {cart.items.map((item) => (
                  <li
                    key={item.id}
                    className="flex justify-between gap-4 text-sm"
                  >
                    <span>
                      {item.title} × {item.quantity}
                    </span>
                    <span>{formatMoney(item.lineTotal, item.currency)}</span>
                  </li>
                ))}
              </ul>
              <form
                className="flex gap-2 mb-4"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (couponInput.trim())
                    applyCoupon.mutate(couponInput.trim());
                }}
              >
                <label htmlFor="coupon" className="sr-only">
                  Discount code
                </label>
                <input
                  id="coupon"
                  value={couponInput}
                  onChange={(event) => setCouponInput(event.target.value)}
                  placeholder="Discount code"
                  aria-invalid={Boolean(couponError)}
                  aria-describedby={couponError ? "coupon-error" : undefined}
                  className="flex-1 p-2 border border-gray-300 rounded"
                />
                <button
                  type="submit"
                  disabled={applyCoupon.isPending || !couponInput.trim()}
                  className="px-4 bg-blue-600 text-white rounded disabled:opacity-60"
                >
                  {applyCoupon.isPending ? "Checking..." : "Apply"}
                </button>
              </form>
              {couponError && (
                <p
                  id="coupon-error"
                  role="alert"
                  className="text-sm text-red-600 -mt-2 mb-3"
                >
                  {couponError}
                </p>
              )}
              {appliedCoupon && (
                <p className="text-sm text-green-700 -mt-2 mb-3">
                  Code {appliedCoupon.toUpperCase()} applied.{" "}
                  <button
                    type="button"
                    className="underline"
                    onClick={() => {
                      setAppliedCoupon(undefined);
                      setCouponInput("");
                    }}
                  >
                    Remove
                  </button>
                </p>
              )}

              <dl className="grid grid-cols-2 gap-y-1 border-t pt-3">
                <dt>Subtotal</dt>
                <dd className="text-right">
                  {preview.data
                    ? formatMoney(preview.data.subtotal, preview.data.currency)
                    : subtotal
                      ? formatMoney(subtotal.amount, subtotal.currency)
                      : "—"}
                </dd>
                <dt>Shipping</dt>
                <dd className="text-right">
                  {preview.data?.shipping != null
                    ? formatMoney(preview.data.shipping, preview.data.currency)
                    : preview.data
                      ? "Choose an address"
                      : "—"}
                </dd>
                {preview.data && preview.data.discount > 0 && (
                  <>
                    <dt>Discount</dt>
                    <dd className="text-right text-green-700">
                      −
                      {formatMoney(
                        preview.data.discount,
                        preview.data.currency,
                      )}
                    </dd>
                  </>
                )}
                <dt className="font-semibold">Total</dt>
                <dd className="text-right font-semibold">
                  {preview.data?.total != null
                    ? formatMoney(preview.data.total, preview.data.currency)
                    : "—"}
                </dd>
              </dl>

              {preview.isError && !error && (
                <div role="alert" className="mt-4 text-red-600 text-sm">
                  {checkoutProblems(preview.error).length > 0 ? (
                    <ul className="list-disc ml-5">
                      {checkoutProblems(preview.error).map((problem) => (
                        <li key={`${problem.code}-${problem.productId ?? ""}`}>
                          {problem.message}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p>
                      {apiErrorMessage(
                        preview.error,
                        "The total could not be worked out. Please try again.",
                      )}
                    </p>
                  )}
                </div>
              )}

              {error && (
                <div role="alert" className="mt-4 text-red-600 text-sm">
                  <p>{error}</p>
                  {problems.length > 0 && (
                    <ul className="list-disc ml-5 mt-1">
                      {problems.map((problem) => (
                        <li key={`${problem.code}-${problem.productId ?? ""}`}>
                          {problem.message}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              <button
                type="button"
                disabled={
                  !cart.canCheckout ||
                  !selectedAddressId ||
                  checkout.isPending ||
                  // Only once the total for this address is shown.
                  preview.isFetching ||
                  preview.isError ||
                  preview.data?.total == null
                }
                onClick={() => checkout.mutate()}
                className="w-full mt-6 flex items-center justify-center gap-2 py-3 rounded-lg text-white bg-[#010f1c] hover:bg-[#0989FF] transition-all disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {checkout.isPending && (
                  <Loader2 className="animate-spin w-5 h-5" />
                )}
                {paymentMethod === "online"
                  ? "Place order and pay"
                  : "Place order"}
              </button>
              <p className="mt-2 text-xs text-gray-500">
                By placing your order you agree to our{" "}
                <Link href="/terms" className="underline">Terms of Service</Link> and{" "}
                <Link href="/returns" className="underline">Returns and Refunds</Link> policy.
              </p>
              {!cart.canCheckout && (
                <p className="text-sm text-red-600 mt-2">
                  Some items need attention.{" "}
                  <Link href="/cart" className="underline">
                    Review your cart
                  </Link>
                </p>
              )}
            </aside>
          </div>
        )}
      </div>
    </div>
  );
};

export default CheckoutPage;
