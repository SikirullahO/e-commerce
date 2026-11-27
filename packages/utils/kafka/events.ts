export const USER_EVENT_ACTIONS = [
  "product_view",
  "add_to_cart",
  "remove_from_cart",
  "add_to_wishlist",
  "remove_from_wishlist",
  "purchase",
] as const;

export type UserEventAction = (typeof USER_EVENT_ACTIONS)[number];

/** Actions a buyer's browser may report. Purchases come from order processing. */
export const CLIENT_USER_EVENT_ACTIONS: readonly UserEventAction[] = [
  "product_view",
  "add_to_cart",
  "remove_from_cart",
  "add_to_wishlist",
  "remove_from_wishlist",
];

export interface UserEvent {
  eventId: string;
  userId: string;
  action: UserEventAction;
  productId?: string;
  shopId?: string;
  country?: string;
  city?: string;
  device?: string;
  occurredAt: string;
}

const OBJECT_ID = /^[a-f0-9]{24}$/i;
const MAX_TEXT_LENGTH = 120;

export const isUserEventAction = (value: unknown): value is UserEventAction =>
  typeof value === "string" &&
  (USER_EVENT_ACTIONS as readonly string[]).includes(value);

export const optionalText = (value: unknown): string | undefined => {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim().slice(0, MAX_TEXT_LENGTH);
  return trimmed || undefined;
};

const optionalObjectId = (value: unknown): string | undefined =>
  typeof value === "string" && OBJECT_ID.test(value) ? value : undefined;

/** Parses an event read from Kafka, returning null for malformed payloads. */
export const parseUserEvent = (raw: unknown): UserEvent | null => {
  if (typeof raw !== "object" || raw === null) return null;
  const data = raw as Record<string, unknown>;

  if (typeof data.eventId !== "string" || !data.eventId) return null;
  if (typeof data.userId !== "string" || !OBJECT_ID.test(data.userId)) return null;
  if (!isUserEventAction(data.action)) return null;

  const occurredAt =
    typeof data.occurredAt === "string" && !Number.isNaN(Date.parse(data.occurredAt))
      ? data.occurredAt
      : new Date().toISOString();

  return {
    eventId: data.eventId,
    userId: data.userId,
    action: data.action,
    productId: optionalObjectId(data.productId),
    shopId: optionalObjectId(data.shopId),
    country: optionalText(data.country),
    city: optionalText(data.city),
    device: optionalText(data.device),
    occurredAt,
  };
};
