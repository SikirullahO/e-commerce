import crypto from "crypto";
import { NextFunction, Request, Response } from "express";
import {
  AuthError,
  ConflictError,
  NotFoundError,
  ServiceUnavailableError,
} from "@packages/error-handler";
import {
  confirmPayment,
  findOrderSplitParts,
  findPaymentByReference,
  markPaymentFailed,
  setPaymentAuthorizationUrl,
  setPaymentSplit,
  startPayment,
} from "@packages/db/repositories/payments";
import { buildPaymentSplit } from "@packages/payments/split";
import { findUserOrder } from "@packages/db/repositories/orders";
import {
  initializeTransaction,
  isValidWebhookSignature,
  PaystackError,
  verifyTransaction,
} from "@packages/payments/paystack";
import { isUuid } from "@packages/utils/ids";
import { toApiOrder } from "../utils/order-serializer";

const REFERENCE_PATTERN = /^ebuy_[a-f0-9]{32}$/;

const callbackUrl = () =>
  `${(process.env.USER_UI_URL || "http://localhost:3000").replace(/\/+$/, "")}/checkout/callback`;

const requireUserId = (req: Request): string => {
  if (!req.user) throw new AuthError();
  return req.user.id;
};

/** Starts a Paystack payment for the buyer's unpaid order. */
export const payOrder = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = requireUserId(req);
    if (!isUuid(req.params.orderId)) throw new NotFoundError("Order not found.");

    const reference = `ebuy_${crypto.randomUUID().replace(/-/g, "")}`;
    const started = await startPayment(req.params.orderId, userId, reference);
    if (started.status === "not_found") throw new NotFoundError("Order not found.");
    if (started.status === "not_payable") throw new ConflictError(started.reason);

    let authorizationUrl: string;
    try {
      // Sellers with a connected bank are paid their share directly by Paystack.
      const split = buildPaymentSplit(
        started.payment.amountMinor,
        await findOrderSplitParts(req.params.orderId),
      );
      await setPaymentSplit(reference, split.record);

      ({ authorizationUrl } = await initializeTransaction({
        email: started.buyerEmail,
        amountMinor: started.payment.amountMinor,
        currency: started.payment.currency,
        reference,
        callbackUrl: callbackUrl(),
        metadata: { orderId: req.params.orderId, orderNumber: started.orderNumber },
        split: split.paystack,
      }));
    } catch (error) {
      // The payment was never started at Paystack, so it must not stay "initialized".
      const reason = error instanceof Error ? error.message : String(error);
      try {
        await markPaymentFailed(reference, `initialize: ${reason}`);
      } catch (markError) {
        console.error(`Could not mark payment ${reference} as failed:`, markError);
      }
      if (error instanceof PaystackError) {
        console.error(`Paystack initialize failed for ${reference}:`, error.message);
        throw new ServiceUnavailableError("Payment could not be started. Please try again.");
      }
      throw error;
    }

    // Started at Paystack: from here the payment is settled by verify or the webhook.
    await setPaymentAuthorizationUrl(reference, authorizationUrl);
    return res.status(201).json({ success: true, reference, authorizationUrl });
  } catch (error) {
    return next(error);
  }
};

/**
 * Called when the buyer returns from Paystack. The result comes from
 * Paystack's verify API, never from the browser.
 */
export const verifyPayment = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = requireUserId(req);
    const reference = String(req.params.reference);
    if (!REFERENCE_PATTERN.test(reference)) throw new NotFoundError("Payment not found.");

    const payment = await findPaymentByReference(reference);
    if (!payment || payment.userId !== userId) throw new NotFoundError("Payment not found.");

    let outcome;
    try {
      const verified = await verifyTransaction(reference);
      outcome = await confirmPayment(reference, {
        status: verified.status,
        amountMinor: verified.amountMinor,
        currency: verified.currency,
        payload: verified.raw,
      });
    } catch (error) {
      if (error instanceof PaystackError) {
        console.error(`Paystack verify failed for ${reference}:`, error.message);
        throw new ServiceUnavailableError(
          "We could not confirm your payment yet. Please check your order shortly.",
        );
      }
      throw error;
    }

    const order = await findUserOrder(payment.orderId, userId);
    return res.status(200).json({
      success: true,
      outcome,
      order: order && toApiOrder(order),
    });
  } catch (error) {
    return next(error);
  }
};

/**
 * Paystack webhook. Needs the raw body for the signature check. Responds 200
 * once an event is handled (or deliberately ignored) and 500 on failures so
 * Paystack retries.
 */
export const paystackWebhook = async (req: Request, res: Response) => {
  const rawBody = req.body;
  if (!Buffer.isBuffer(rawBody)) {
    return res.status(400).json({ status: "error", message: "Expected a raw body." });
  }

  let signatureValid: boolean;
  try {
    signatureValid = isValidWebhookSignature(rawBody, req.get("x-paystack-signature"));
  } catch (error) {
    console.error("Paystack webhook cannot be verified:", error);
    return res.status(500).json({ status: "error", message: "Webhook not configured." });
  }
  if (!signatureValid) {
    return res.status(401).json({ status: "error", message: "Invalid signature." });
  }

  let event: { event?: unknown; data?: { reference?: unknown } };
  try {
    event = JSON.parse(rawBody.toString("utf8"));
  } catch {
    return res.status(400).json({ status: "error", message: "Invalid JSON." });
  }

  const reference = event.data?.reference;
  if (event.event !== "charge.success" || typeof reference !== "string") {
    return res.status(200).json({ status: "ignored" });
  }

  try {
    // Re-fetch the transaction so the decision rests on Paystack's API, not
    // only on the webhook body.
    const verified = await verifyTransaction(reference);
    const outcome = await confirmPayment(reference, {
      status: verified.status,
      amountMinor: verified.amountMinor,
      currency: verified.currency,
      payload: verified.raw,
    });
    if (outcome === "amount_mismatch" || outcome === "refund_required") {
      console.warn(`Payment ${reference} needs attention: ${outcome}`);
    }
    return res.status(200).json({ status: "ok", outcome });
  } catch (error) {
    console.error(`Paystack webhook processing failed for ${reference}:`, error);
    return res.status(500).json({ status: "error", message: "Processing failed." });
  }
};
