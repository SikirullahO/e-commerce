import type { ShopOrder, ShopOrderStatus } from "apps/user-ui/src/api/commerce";

export const TRACKING_STEPS = [
  { key: "ordered", label: "Ordered" },
  { key: "packed", label: "Packed" },
  { key: "shipped", label: "Shipped" },
  { key: "out_for_delivery", label: "Out for delivery" },
  { key: "delivered", label: "Delivered" },
] as const;

export type TrackingStepKey = (typeof TRACKING_STEPS)[number]["key"];

type ActiveStatus = Exclude<ShopOrderStatus, "cancelled">;

/** The step each shop order status has reached. */
const STEP_OF_STATUS: Record<ActiveStatus, number> = {
  awaiting_payment: 0,
  processing: 0,
  packed: 1,
  shipped: 2,
  out_for_delivery: 3,
  delivered: 4,
};

export interface TrackingStep {
  key: TrackingStepKey;
  label: string;
  done: boolean;
  current: boolean;
  /** When the step was reached, if known (UTC ISO string). */
  at: string | null;
}

export interface Tracking {
  cancelled: boolean;
  cancelledAt: string | null;
  steps: TrackingStep[];
}

/**
 * Builds the Ordered -> Delivered timeline for one shop's part of an order.
 * "Ordered" uses the order's own time; later steps use the recorded status
 * history. A cancelled order keeps the steps it reached before cancelling.
 */
export const buildTracking = (shopOrder: ShopOrder, orderedAt: string): Tracking => {
  const reachedAt = new Map<ShopOrderStatus, string>();
  for (const event of shopOrder.statusHistory) {
    if (!reachedAt.has(event.status)) reachedAt.set(event.status, event.at);
  }

  const cancelled = shopOrder.status === "cancelled";
  const lastActive: ActiveStatus = cancelled
    ? ([...shopOrder.statusHistory].reverse().find((event) => event.status !== "cancelled")
        ?.status as ActiveStatus | undefined) ?? "processing"
    : (shopOrder.status as ActiveStatus);
  const reached = STEP_OF_STATUS[lastActive];

  return {
    cancelled,
    cancelledAt: cancelled ? reachedAt.get("cancelled") ?? null : null,
    steps: TRACKING_STEPS.map((step, index) => ({
      key: step.key,
      label: step.label,
      done: index <= reached,
      current: !cancelled && index === reached,
      at:
        index === 0
          ? orderedAt
          : index <= reached
            ? reachedAt.get(step.key as ShopOrderStatus) ?? null
            : null,
    })),
  };
};
