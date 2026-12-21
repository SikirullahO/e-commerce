import { NextFunction, Request, Response } from "express";
import { AuthError, ForbiddenError, NotFoundError, ValidationError } from "@packages/error-handler";
import { endProductEvent, listShopEvents, setProductEvent, ShopEvent } from "@packages/db/repositories/events";
import { isUuid } from "@packages/utils/ids";
import { fromMinorUnits } from "@packages/utils/money";
import { parseEventInput } from "../utils/event.validation";

/** The seller's open shop; events cannot be changed while it is closed. */
const requireOpenShopId = (req: Request): string => {
  if (!req.seller) throw new AuthError();
  const shop = req.seller.shop;
  if (!shop) throw new ForbiddenError("Please create your shop first.");
  if (shop.closedAt) {
    throw new ForbiddenError("Your shop is closed. Restore it in Settings to make changes.");
  }
  return shop.id;
};

const eventStatus = (event: ShopEvent, now: number) =>
  event.endsAt.getTime() <= now ? "ended" : event.startsAt.getTime() > now ? "upcoming" : "running";

const toApiEvent = (event: ShopEvent, now: number) => {
  const money = (minor: number | null) => (minor === null ? null : fromMinorUnits(minor, event.currency));
  return {
    productId: event.productId,
    title: event.title,
    slug: event.slug,
    image: event.imageUrl,
    currency: event.currency,
    salePrice: money(event.salePriceMinor),
    regularPrice: money(event.regularPriceMinor),
    offerPrice: money(event.offerPriceMinor),
    startsAt: event.startsAt,
    endsAt: event.endsAt,
    stock: event.stock,
    status: eventStatus(event, now),
  };
};

// the shop's events
export const listEvents = async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (!req.seller?.shop) throw new ForbiddenError("Please create your shop first.");
    const now = Date.now();
    const events = await listShopEvents(req.seller.shop.id);
    return res.status(200).json({ success: true, events: events.map((e) => toApiEvent(e, now)) });
  } catch (error) {
    return next(error);
  }
};

// create (or replace) an event on one of the seller's products
export const createEvent = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const shopId = requireOpenShopId(req);
    const { productId, ...event } = parseEventInput(req.body);
    const result = await setProductEvent(shopId, productId, event);
    if (result === "not_found") throw new NotFoundError("Product not found.");
    if (result === "wrong_currency") {
      throw new ValidationError("Events can only be set on products priced in naira.");
    }
    if (result === "price_not_lower") {
      throw new ValidationError("The offer price must be lower than the product's normal price.");
    }
    return res.status(201).json({ success: true });
  } catch (error) {
    return next(error);
  }
};

// end an event now
export const endEvent = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const shopId = requireOpenShopId(req);
    if (!isUuid(req.params.productId)) throw new NotFoundError("Event not found.");
    if (!(await endProductEvent(shopId, req.params.productId))) {
      throw new NotFoundError("Event not found.");
    }
    return res.status(200).json({ success: true });
  } catch (error) {
    return next(error);
  }
};
