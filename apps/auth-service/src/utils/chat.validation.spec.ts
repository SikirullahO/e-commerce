import { parseMessage, parseMessageId } from "./chat.validation";

const PRODUCT = "11111111-1111-4111-8111-111111111111";

describe("parseMessage", () => {
  it("keeps plain text, normalising line breaks and trimming", () => {
    expect(parseMessage({ body: "  Hello\r\nIs this in stock?  " })).toEqual({
      body: "Hello\nIs this in stock?",
      productId: null,
      orderId: null,
    });
  });

  it("keeps markup as text: it is never rendered as HTML", () => {
    expect(parseMessage({ body: "<b>hi</b>" }).body).toBe("<b>hi</b>");
  });

  it("attaches a product or order by id", () => {
    expect(parseMessage({ body: "About this", productId: PRODUCT, orderId: "" })).toMatchObject({
      productId: PRODUCT,
      orderId: null,
    });
  });

  it("refuses empty, too long, control-character or bad-context messages", () => {
    expect(() => parseMessage({ body: "   " })).toThrow("Write a message");
    expect(() => parseMessage({})).toThrow("Write a message");
    expect(() => parseMessage({ body: "x".repeat(2001) })).toThrow("2,000");
    expect(() => parseMessage({ body: "bell\u0007" })).toThrow("cannot be sent");
    expect(() => parseMessage({ body: "hi", productId: "nope" })).toThrow("product");
    expect(parseMessage({ body: "x".repeat(2000) }).body).toHaveLength(2000);
  });
});

describe("parseMessageId", () => {
  it("reads a non-negative whole number, or nothing", () => {
    expect(parseMessageId(undefined)).toBeUndefined();
    expect(parseMessageId("42")).toBe(42);
    expect(() => parseMessageId("-1")).toThrow();
    expect(() => parseMessageId("1.5")).toThrow();
    expect(() => parseMessageId("abc")).toThrow();
  });
});
