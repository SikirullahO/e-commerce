"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import React, { Suspense, useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import {
  apiErrorMessage,
  Order,
  verifyPayment,
} from "apps/user-ui/src/api/commerce";

type Result =
  | { state: "checking" }
  | { state: "done"; outcome: string; order: Order | null }
  | { state: "error"; message: string };

const MESSAGES: Record<string, { title: string; body: string }> = {
  paid: {
    title: "Payment successful",
    body: "Thank you! Your order is paid and the sellers have been notified.",
  },
  already_processed: {
    title: "Payment successful",
    body: "This payment was already confirmed.",
  },
  pending: {
    title: "Payment processing",
    body: "Your bank is still confirming this payment. Your order will update once it is confirmed.",
  },
  not_successful: {
    title: "Payment not completed",
    body: "Your card was not charged. You can try again from your order.",
  },
  amount_mismatch: {
    title: "Payment needs review",
    body: "The amount received did not match your order. Our team will contact you.",
  },
  refund_required: {
    title: "Payment received late",
    body: "Your order had already expired or been paid, so this payment will be refunded.",
  },
};

/**
 * Paystack sends the buyer here after payment. The page asks the server to
 * verify the payment with Paystack; nothing on this page marks an order paid.
 */
const PaymentResult = () => {
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const reference = searchParams.get("reference") ?? searchParams.get("trxref");
  const [result, setResult] = useState<Result>({ state: "checking" });
  const started = useRef(false);

  useEffect(() => {
    if (!reference || started.current) return;
    started.current = true;
    verifyPayment(reference)
      .then(({ outcome, order }) => {
        setResult({ state: "done", outcome, order });
        queryClient.invalidateQueries({ queryKey: ["orders"] });
      })
      .catch((err: unknown) =>
        setResult({
          state: "error",
          message: apiErrorMessage(
            err,
            "We could not confirm your payment yet.",
          ),
        }),
      );
  }, [reference, queryClient]);

  if (!reference) {
    return <p role="alert">This page needs a payment reference.</p>;
  }
  if (result.state === "checking") {
    return (
      <p role="status" className="flex items-center gap-2">
        <Loader2 className="animate-spin" /> Confirming your payment...
      </p>
    );
  }
  if (result.state === "error") {
    return (
      <div role="alert">
        <h1 className="text-2xl font-medium mb-2">
          We could not confirm your payment yet
        </h1>
        <p className="mb-4">
          {result.message} If you were charged, your order will update shortly.
        </p>
        <Link href="/profile?tab=orders" className="text-blue-600 underline">
          Go to my orders
        </Link>
      </div>
    );
  }

  const message = MESSAGES[result.outcome] ?? MESSAGES.not_successful;
  return (
    <div role="status">
      <h1 className="text-2xl font-medium mb-2">{message.title}</h1>
      <p className="mb-4">{message.body}</p>
      {result.order ? (
        <Link
          href={`/orders/${result.order.id}`}
          className="text-blue-600 underline"
        >
          View order {result.order.orderNumber}
        </Link>
      ) : (
        <Link href="/profile?tab=orders" className="text-blue-600 underline">
          Go to my orders
        </Link>
      )}
    </div>
  );
};

const CheckoutCallbackPage = () => (
  <div className="md:w-[60%] w-[95%] mx-auto min-h-[60vh] py-16">
    <Suspense
      fallback={<Loader2 className="animate-spin" aria-label="Loading" />}
    >
      <PaymentResult />
    </Suspense>
  </div>
);

export default CheckoutCallbackPage;
