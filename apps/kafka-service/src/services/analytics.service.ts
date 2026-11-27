import { prisma } from "@packages/libs/prisma";
import type { UserEvent } from "@packages/utils/kafka";

export const MAX_TRACKED_ACTIONS = 100;

type StoredAction = {
  action: string;
  productId: string | null;
  shopId: string | null;
  timestamp: Date;
};

/** Applies one event to a user's recent-action history. Pure for testability. */
export const applyEventToActions = (
  actions: StoredAction[],
  event: UserEvent,
): StoredAction[] => {
  const productId = event.productId ?? null;
  const entry: StoredAction = {
    action: event.action,
    productId,
    shopId: event.shopId ?? null,
    timestamp: new Date(event.occurredAt),
  };

  let next = actions;
  switch (event.action) {
    case "product_view":
    case "purchase":
      next = [...actions, entry];
      break;
    case "add_to_cart":
    case "add_to_wishlist": {
      const exists = actions.some(
        (item) => item.productId === productId && item.action === event.action,
      );
      next = exists ? actions : [...actions, entry];
      break;
    }
    case "remove_from_cart":
      next = actions.filter(
        (item) => !(item.productId === productId && item.action === "add_to_cart"),
      );
      break;
    case "remove_from_wishlist":
      next = actions.filter(
        (item) =>
          !(item.productId === productId && item.action === "add_to_wishlist"),
      );
      break;
  }

  return next.slice(-MAX_TRACKED_ACTIONS);
};

export const updateUserAnalytics = async (event: UserEvent) => {
  const existing = await prisma.userAnalytics.findUnique({
    where: { userId: event.userId },
    select: { actions: true },
  });

  const actions = applyEventToActions(existing?.actions ?? [], event);
  const profile = {
    ...(event.country && { country: event.country }),
    ...(event.city && { city: event.city }),
    ...(event.device && { device: event.device }),
  };

  await prisma.userAnalytics.upsert({
    where: { userId: event.userId },
    update: { lastVisited: new Date(), actions, ...profile },
    create: {
      userId: event.userId,
      lastVisited: new Date(),
      actions,
      ...profile,
    },
  });
};

const COUNTER_FIELD = {
  product_view: "views",
  add_to_cart: "cartAdds",
  remove_from_cart: "cartAdds",
  add_to_wishlist: "wishListAdds",
  remove_from_wishlist: "wishListAdds",
  purchase: "purchases",
} as const;

export const updateProductAnalytics = async (event: UserEvent) => {
  if (!event.productId) return;

  const field = COUNTER_FIELD[event.action];
  const isDecrement =
    event.action === "remove_from_cart" || event.action === "remove_from_wishlist";
  const now = new Date();

  // Ensure the row exists without touching counters.
  await prisma.productAnalytics.upsert({
    where: { productId: event.productId },
    update: {},
    create: { productId: event.productId, shopId: event.shopId ?? null },
  });

  if (isDecrement) {
    // Never let a counter drop below zero.
    await prisma.productAnalytics.updateMany({
      where: { productId: event.productId, [field]: { gt: 0 } },
      data: { [field]: { decrement: 1 } },
    });
    return;
  }

  await prisma.productAnalytics.update({
    where: { productId: event.productId },
    data: {
      [field]: { increment: 1 },
      ...(event.action === "product_view" && { lastViewAt: now }),
    },
  });
};

export const processUserEvent = async (event: UserEvent) => {
  await updateUserAnalytics(event);
  await updateProductAnalytics(event);
};
