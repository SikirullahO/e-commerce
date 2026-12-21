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
import { findUserOrder } from "@packages/db/repositories/orders";
import {
  getPaymentProvider,
  isPaymentProviderId,
  PaymentProviderError,
  Verification,
} from "@packages/payments";
import { isUuid } from "@packages/utils/ids";
import { toApiOrder } from "../utils/order-serializer";
import { orderConfig } from "../config";

const REFERENCE_PATTERN = /^ebuy_[a-f0-9]{32}$/;

const callbackUrl = () =>
  `${(process.env.USER_UI_URL || "http://localhost:3000").replace(/\/+$/, "")}/checkout/callback`;

const requireUserId = (req: Request): string => {
  if (!req.user) throw new AuthError();
  return req.user.id;
};

/** The verified result in the form the payment record expects. */
const toConfirmation = (verified: Verification) => ({
  status: verified.outcome,
  amountMinor: verified.amountMinor,
  currency: verified.currency,
  payload: verified.raw,
});

/** Starts an online payment for the buyer's unpaid order with the active provider. */
export const payOrder = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = requireUserId(req);
    if (!isUuid(req.params.orderId)) throw new NotFoundError("Order not found.");

    const providerId = orderConfig.paymentProvider;
    const provider = getPaymentProvider(providerId);
    const order = await findUserOrder(req.params.orderId, userId);
    if (!order) throw new NotFoundError("Order not found.");
    if (!provider.supportsCurrency(order.currency)) {
      throw new ConflictError(`Online payment is not available for orders in ${order.currency}. Choose pay on delivery instead.`);
    }
    const reference = `ebuy_${crypto.randomUUID().replace(/-/g, "")}`;
    const started = await startPayment(req.params.orderId, userId, reference, providerId);
    if (started.status === "not_found") throw new NotFoundError("Order not found.");
    if (started.status === "not_payable") throw new ConflictError(started.reason);

    let authorizationUrl: string;
    try {
      // Sellers with a connected settlement account are paid their share by the provider.
      const split = provider.planSplit(
        started.payment.amountMinor,
        await findOrderSplitParts(req.params.orderId, providerId),
      );
      await setPaymentSplit(reference, split.record);

      ({ authorizationUrl } = await provider.startCheckout({
        email: started.buyerEmail,
        amountMinor: started.payment.amountMinor,
        currency: started.payment.currency,
        reference,
        callbackUrl: callbackUrl(),
        metadata: { orderId: req.params.orderId, orderNumber: started.orderNumber },
        split: split.instruction,
      }));
    } catch (error) {
      // The payment was never started with the provider, so it must not stay "initialized".
      const reason = error instanceof Error ? error.message : String(error);
      try {
        await markPaymentFailed(reference, `initialize: ${reason}`);
      } catch (markError) {
        console.error(`Could not mark payment ${reference} as failed:`, markError);
      }
      if (error instanceof PaymentProviderError) {
        console.error(`${provider.displayName} initialize failed for ${reference}:`, error.message);
        throw new ServiceUnavailableError("Payment could not be started. Please try again.");
      }
      throw error;
    }

    // Started with the provider: from here the payment is settled by verify or the webhook.
    await setPaymentAuthorizationUrl(reference, authorizationUrl);
    return res.status(201).json({ success: true, reference, authorizationUrl });
  } catch (error) {
    return next(error);
  }
};

/**
 * Called when the buyer returns from the provider. The result comes from the
 * provider's verify API (of the provider that took this payment), never from
 * the browser.
 */
export const verifyPayment = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = requireUserId(req);
    const reference = String(req.params.reference);
    if (!REFERENCE_PATTERN.test(reference)) throw new NotFoundError("Payment not found.");

    const payment = await findPaymentByReference(reference);
    if (!payment || payment.userId !== userId) throw new NotFoundError("Payment not found.");

    const provider = getPaymentProvider(payment.provider);
    let outcome;
    try {
      outcome = await confirmPayment(reference, toConfirmation(await provider.verify(reference)));
    } catch (error) {
      if (error instanceof PaymentProviderError) {
        console.error(`${provider.displayName} verify failed for ${reference}:`, error.message);
        throw new ServiceUnavailableError("We could not confirm your payment yet. Please check your order shortly.");
      }
      throw error;
    }

    const order = await findUserOrder(payment.orderId, userId);
    return res.status(200).json({ success: true, outcome, order: order && toApiOrder(order) });
  } catch (error) {
    return next(error);
  }
};

/**
 * Provider webhook (/webhooks/:provider). Needs the raw body for the
 * signature check. Responds 200 once an event is handled (or deliberately
 * ignored) and 500 on failures so the provider retries.
 */
export const paymentWebhook = async (req: Request, res: Response) => {
  const providerId = req.params.provider;
  if (!isPaymentProviderId(providerId)) {
    return res.status(404).json({ status: "error", message: "Unknown provider." });
  }
  const provider = getPaymentProvider(providerId);
  const rawBody = req.body;
  if (!Buffer.isBuffer(rawBody)) {
    return res.status(400).json({ status: "error", message: "Expected a raw body." });
  }

  let event;
  try {
    event = provider.parseWebhook(rawBody, (name) => req.get(name));
  } catch (error) {
    console.error(`${provider.displayName} webhook cannot be verified:`, error);
    return res.status(500).json({ status: "error", message: "Webhook not configured." });
  }
  if (event.status === "invalid_signature") return res.status(401).json({ status: "error", message: "Invalid signature." });
  if (event.status === "malformed") return res.status(400).json({ status: "error", message: "Unreadable event." });
  if (!event.reference) return res.status(200).json({ status: "ignored" });

  const reference = event.reference;
  try {
    // Only the provider that took the payment can settle it.
    const payment = await findPaymentByReference(reference);
    if (!payment || payment.provider !== providerId) return res.status(200).json({ status: "ignored" });

    // Re-fetch the payment so the decision rests on the provider's API, not
    // only on the webhook body.
    const outcome = await confirmPayment(reference, toConfirmation(await provider.verify(reference)));
    if (outcome === "amount_mismatch" || outcome === "refund_required") {
      console.warn(`Payment ${reference} needs attention: ${outcome}`);
    }
    return res.status(200).json({ status: "ok", outcome });
  } catch (error) {
    console.error(`${provider.displayName} webhook processing failed for ${reference}:`, error);
    return res.status(500).json({ status: "error", message: "Processing failed." });
  }
};
