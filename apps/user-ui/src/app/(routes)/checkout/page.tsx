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

  const checkout = useMutation({
    mutationFn: async () => {
      if (!selectedAddressId) throw new Error("Choose a shipping address.");
      const { order } = await placeOrder(
        { addressId: selectedAddressId, paymentMethod },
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
              <div className="flex justify-between font-semibold border-t pt-3">
                <span>Subtotal</span>
                <span>
                  {subtotal
                    ? formatMoney(subtotal.amount, subtotal.currency)
                    : "—"}
                </span>
              </div>
              <p className="text-sm text-gray-500 mt-1">
                Shipping and the final total are confirmed when you place the
                order.
              </p>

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
                  !cart.canCheckout || !selectedAddressId || checkout.isPending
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
