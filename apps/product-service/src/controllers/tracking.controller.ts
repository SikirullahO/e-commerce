import crypto from "crypto";
import { NextFunction, Request, Response } from "express";
import {
  AuthError,
  NotFoundError,
  ValidationError,
} from "@packages/error-handler";
import { findProductShopId } from "@packages/db/repositories/products";
import { applyAnalyticsEvent } from "@packages/db/repositories/analytics";
import { isUuid } from "@packages/utils/ids";
import {
  CLIENT_USER_EVENT_ACTIONS,
  getProducer,
  isKafkaConfigured,
  optionalText,
  USER_EVENTS_TOPIC,
  UserEvent,
  UserEventAction,
} from "@packages/utils/kafka";

const isClientAction = (value: unknown): value is UserEventAction =>
  typeof value === "string" &&
  (CLIENT_USER_EVENT_ACTIONS as readonly string[]).includes(value);

/**
 * Records a buyer interaction for analytics. The user comes from the session
 * and the shop from the product record, so neither can be forged by clients.
 */
export const trackUserEvent = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    if (!req.user) throw new AuthError();

    const { action, productId } = req.body;
    if (!isClientAction(action)) {
      throw new ValidationError("Unsupported analytics action.");
    }
    if (!isUuid(productId)) {
      throw new ValidationError("A valid productId is required.");
    }

    const shopId = await findProductShopId(productId);
    if (!shopId) throw new NotFoundError("Product not found!");

    const event: UserEvent = {
      eventId: crypto.randomUUID(),
      userId: req.user.id,
      action,
      productId,
      shopId,
      country: optionalText(req.body.country),
      city: optionalText(req.body.city),
      device: optionalText(req.body.device),
      occurredAt: new Date().toISOString(),
    };

    // Without Kafka (e.g. local development) the event is applied directly,
    // through the same exactly-once function the Kafka consumer uses.
    if (!isKafkaConfigured) {
      await applyAnalyticsEvent({ ...event, occurredAt: new Date(event.occurredAt) });
      return res.status(202).json({ success: true });
    }

    const producer = await getProducer();
    await producer.send({
      topic: USER_EVENTS_TOPIC,
      // Keying by user keeps each user's events ordered on one partition.
      messages: [{ key: event.userId, value: JSON.stringify(event) }],
    });

    return res.status(202).json({ success: true });
  } catch (error) {
    return next(error);
  }
};
