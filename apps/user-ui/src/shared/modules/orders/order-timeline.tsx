import React from "react";
import { Check, XCircle } from "lucide-react";
import type { ShopOrder } from "apps/user-ui/src/api/commerce";
import { formatOrderDate } from "./order-status";
import { buildTracking } from "./tracking";

/**
 * Ordered -> Packed -> Shipped -> Out for delivery -> Delivered, for one
 * shop's part of an order. Horizontal on wide screens, vertical on phones.
 */
const OrderTimeline = ({ shopOrder, orderedAt }: { shopOrder: ShopOrder; orderedAt: string }) => {
  const tracking = buildTracking(shopOrder, orderedAt);
  const lastDone = tracking.steps.filter((step) => step.done).length - 1;

  return (
    <div>
      <ol
        aria-label={`Delivery progress for ${shopOrder.shopName}`}
        className="flex flex-col gap-4 sm:flex-row sm:gap-0"
      >
        {tracking.steps.map((step, index) => {
          const lineDone = index < lastDone;
          return (
            <li
              key={step.key}
              aria-current={step.current ? "step" : undefined}
              className="relative flex items-start gap-3 sm:flex-1 sm:flex-col sm:items-start sm:gap-2"
            >
              {index < tracking.steps.length - 1 && (
                <span
                  aria-hidden="true"
                  className={`absolute left-[11px] top-6 h-[calc(100%-0.5rem)] w-0.5 sm:left-6 sm:top-[11px] sm:h-0.5 sm:w-[calc(100%-1.5rem)] ${
                    lineDone ? "bg-brand" : "bg-gray-200"
                  }`}
                />
              )}
              <span
                aria-hidden="true"
                className={`relative z-10 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 ${
                  step.done
                    ? "border-brand bg-brand text-white"
                    : "border-gray-300 bg-white"
                } ${step.current ? "ring-4 ring-brand/20" : ""}`}
              >
                {step.done && <Check size={14} strokeWidth={3} />}
              </span>
              <span className="min-w-0">
                <span
                  className={`block text-sm font-medium ${
                    step.done ? "text-gray-900" : "text-gray-400"
                  }`}
                >
                  {step.label}
                  <span className="sr-only">
                    {step.current ? " (current step)" : step.done ? " (done)" : " (not yet)"}
                  </span>
                </span>
                {step.done && step.at && (
                  <time dateTime={step.at} className="block text-xs text-gray-500">
                    {formatOrderDate(step.at)}
                  </time>
                )}
              </span>
            </li>
          );
        })}
      </ol>
      {tracking.cancelled && (
        <p className="mt-4 flex items-center gap-2 text-sm font-medium text-red-700">
          <XCircle size={16} aria-hidden="true" />
          Cancelled
          {tracking.cancelledAt && (
            <time dateTime={tracking.cancelledAt} className="font-normal text-gray-500">
              {formatOrderDate(tracking.cancelledAt)}
            </time>
          )}
        </p>
      )}
    </div>
  );
};

export default OrderTimeline;
