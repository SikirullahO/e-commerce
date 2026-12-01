import { redactSensitive } from "./redact";

describe("redactSensitive", () => {
  it("removes card numbers (with or without spaces), security codes, keys, tokens and passwords", () => {
    expect(redactSensitive("card 4084084084084081 and 4084-0840-8408-4081").text).toBe(
      "card [card number removed] and [card number removed]",
    );
    expect(redactSensitive("CVC: 123 and security code is 4567").text).toBe("CVC: [removed] and security code is [removed]");
    expect(redactSensitive("use sk_live_abcdefgh12345678 or sk-proj-abcdefghijklmnopqrstuvwxyz").text).toBe(
      "use [secret key removed] or [secret key removed]",
    );
    expect(redactSensitive("token eyJhbGciOi.eyJzdWIiOi.c2lnbmF0dXJl and Bearer abcdefghijklmnopqrstuvwx").text).toBe(
      "token [token removed] and [token removed]",
    );
    expect(redactSensitive("my PIN is 1234; password=secret").text).toBe("my PIN is [removed]; password=[removed]");
  });

  it("leaves ordinary numbers alone: order numbers, phone numbers, account numbers and prices", () => {
    const message = "Order 1234567890123 to 08031234567, account 0123456789, about 15000 naira";
    expect(redactSensitive(message)).toEqual({ text: message, removed: [] });
  });
});
