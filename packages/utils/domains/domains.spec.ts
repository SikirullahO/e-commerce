import { parseShopDomain, TxtResolver, verificationRecord, verifyShopDomain } from ".";

const OWN = ["ebuy.ng"];

describe("parseShopDomain", () => {
  it("accepts real domains, cleaned up from what sellers paste", () => {
    expect(parseShopDomain("Shop.AdaFabrics.ng", OWN)).toEqual({ ok: true, domain: "shop.adafabrics.ng" });
    expect(parseShopDomain("https://www.ada-fabrics.com/about?x=1", OWN)).toEqual({ ok: true, domain: "www.ada-fabrics.com" });
    expect(parseShopDomain("adafabrics.com.ng.", OWN)).toEqual({ ok: true, domain: "adafabrics.com.ng" });
    expect(parseShopDomain("xn--80ak6aa92e.com", OWN)).toEqual({ ok: true, domain: "xn--80ak6aa92e.com" });
  });

  it("refuses IP addresses, local names, Ebuy's own domains and malformed names", () => {
    for (const bad of ["192.168.0.1", "localhost", "shop.localhost", "printer.local", "ebuy.ng", "shop.ebuy.ng", "-bad.com", "bad-.com", "a..com", "nodot", "under_score.com", "a.b.c1", 42]) {
      expect(parseShopDomain(bad, OWN)).toMatchObject({ ok: false });
    }
  });
});

describe("verifyShopDomain", () => {
  const record = verificationRecord("shop.ada.ng", "a".repeat(32));
  const resolver = (txt: string[][] | Error, cname: string[] | Error = [], a: Record<string, string[]> = {}): TxtResolver => ({
    resolveTxt: async (name) => {
      expect(name).toBe("_ebuy-verify.shop.ada.ng");
      if (txt instanceof Error) throw txt;
      return txt;
    },
    resolveCname: async () => {
      if (cname instanceof Error) throw cname;
      return cname;
    },
    resolve4: async (name) => a[name] ?? [],
  });

  it("passes only with the exact token, even when the record arrives in chunks", async () => {
    expect(await verifyShopDomain("shop.ada.ng", "a".repeat(32), "shops.ebuy.ng", resolver([["ebuy-verification=", "a".repeat(32)]], ["shops.ebuy.ng."])))
      .toEqual({ ok: true, pointsToEbuy: true });
    expect(record.value).toBe(`ebuy-verification=${"a".repeat(32)}`);
    expect(await verifyShopDomain("shop.ada.ng", "a".repeat(32), "shops.ebuy.ng", resolver([["ebuy-verification=bbbb"]])))
      .toEqual({ ok: false, pointsToEbuy: false, error: "The TXT record was found but has a different value." });
  });

  it("explains missing records and DNS trouble", async () => {
    const missing = Object.assign(new Error("not found"), { code: "ENOTFOUND" });
    const slow = Object.assign(new Error("timeout"), { code: "ETIMEOUT" });
    expect(await verifyShopDomain("shop.ada.ng", "a".repeat(32), "shops.ebuy.ng", resolver(missing, missing))).toMatchObject({
      ok: false,
      error: expect.stringMatching(/No TXT record found yet/),
    });
    expect(await verifyShopDomain("shop.ada.ng", "a".repeat(32), "shops.ebuy.ng", resolver(slow))).toMatchObject({
      ok: false,
      error: expect.stringMatching(/did not answer in time/),
    });
  });

  it("accepts a root domain's ALIAS record answering with Ebuy's addresses", async () => {
    const ok = [["ebuy-verification=" + "a".repeat(32)]];
    const alias = resolver(ok, [], { "shop.ada.ng": ["203.0.113.7"], "shops.ebuy.ng": ["203.0.113.7", "203.0.113.8"] });
    expect(await verifyShopDomain("shop.ada.ng", "a".repeat(32), "shops.ebuy.ng", alias)).toEqual({ ok: true, pointsToEbuy: true });
    const elsewhere = resolver(ok, [], { "shop.ada.ng": ["198.51.100.1"], "shops.ebuy.ng": ["203.0.113.7"] });
    expect(await verifyShopDomain("shop.ada.ng", "a".repeat(32), "shops.ebuy.ng", elsewhere)).toEqual({ ok: true, pointsToEbuy: false });
  });
});
