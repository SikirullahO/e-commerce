import { ValidationError } from "@packages/error-handler";
import { parseEventInput } from "./event.validation";

const NOW = Date.parse("2026-11-28T12:00:00Z");
const HOUR = 60 * 60 * 1000;
const at = (offsetMs: number) => new Date(NOW + offsetMs).toISOString();
const PRODUCT = "11111111-1111-4111-8111-111111111111";

const valid = { productId: PRODUCT, offerPrice: "4500.50", startsAt: at(0), endsAt: at(48 * HOUR) };

describe("parseEventInput", () => {
  it("converts the naira price to kobo and parses the times", () => {
    expect(parseEventInput(valid, NOW)).toEqual({
      productId: PRODUCT,
      offerPriceMinor: 450050,
      currency: "NGN",
      startsAt: new Date(NOW),
      endsAt: new Date(NOW + 48 * HOUR),
    });
  });

  it("accepts a start a few minutes ago, as submitted from a form", () => {
    expect(() => parseEventInput({ ...valid, startsAt: at(-5 * 60 * 1000) }, NOW)).not.toThrow();
  });

  it.each([
    [{ ...valid, productId: "x" }, "Choose a product for the event."],
    [{ ...valid, offerPrice: "abc" }, "Enter the offer price in naira, e.g. 4500 or 4500.50."],
    [{ ...valid, offerPrice: "10.123" }, "Enter the offer price in naira, e.g. 4500 or 4500.50."],
    [{ ...valid, offerPrice: "0" }, "The offer price must be more than zero."],
    [{ ...valid, startsAt: "" }, "Start is required."],
    [{ ...valid, endsAt: "soon" }, "End is not a valid date and time."],
    [{ ...valid, startsAt: at(-2 * HOUR) }, "The event cannot start in the past."],
    [{ ...valid, endsAt: at(0) }, "The event must end after it starts."],
    [{ ...valid, endsAt: at(91 * 24 * HOUR) }, "An event can last at most 90 days."],
    [{ ...valid, startsAt: at(400 * 24 * HOUR), endsAt: at(401 * 24 * HOUR) }, "The event must start within 365 days."],
  ])("rejects %#", (body, message) => {
    expect(() => parseEventInput(body, NOW)).toThrow(new ValidationError(message));
  });
});
