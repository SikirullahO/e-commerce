const applyAnalyticsEvent = jest.fn();
jest.mock("@packages/db/repositories/analytics", () => ({
  applyAnalyticsEvent: (...args: unknown[]) => applyAnalyticsEvent(...args),
}));

import type { UserEvent } from "@packages/utils/kafka/events";
import { processUserEvent } from "./analytics.service";

const event: UserEvent = {
  eventId: "evt-1",
  userId: "3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b",
  action: "product_view",
  productId: "4a3c9d2f-0b5e-4f70-9c8b-2d3e4f5a6b7c",
  occurredAt: "2026-01-01T00:00:00.000Z",
};

const pgError = (code: string) => Object.assign(new Error("pg"), { code });

describe("processUserEvent", () => {
  beforeEach(() => jest.spyOn(console, "warn").mockImplementation(() => undefined));

  it("passes the event timestamp as a Date", async () => {
    applyAnalyticsEvent.mockResolvedValue(true);
    expect(await processUserEvent(event)).toBe("applied");
    expect(applyAnalyticsEvent.mock.calls[0][0].occurredAt).toEqual(
      new Date("2026-01-01T00:00:00.000Z"),
    );
  });

  it("reports redeliveries as duplicates", async () => {
    applyAnalyticsEvent.mockResolvedValue(false);
    expect(await processUserEvent(event)).toBe("duplicate");
  });

  it("skips events whose buyer or product no longer exists", async () => {
    applyAnalyticsEvent.mockRejectedValue(pgError("23503"));
    expect(await processUserEvent(event)).toBe("skipped");
  });

  it("rethrows other failures so the message is retried", async () => {
    applyAnalyticsEvent.mockRejectedValue(pgError("57P01"));
    await expect(processUserEvent(event)).rejects.toThrow("pg");
  });
});
