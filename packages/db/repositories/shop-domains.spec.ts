import { closePool, resetTables, verifySeller } from "../test/helpers";
import { query } from "../index";
import { createSeller } from "./accounts";
import { createShop } from "./shops";
import { createProduct } from "./products";
import {
  addShopDomain,
  claimManualCheck,
  domainsToRecheck,
  FAILED_CHECKS_BEFORE_OFF,
  findShopDomain,
  recordDomainCheck,
  removeShopDomain,
  removeStaleDomains,
  resolveShopDomain,
  shopHasProduct,
  ShopDomain,
} from "./shop-domains";

beforeEach(resetTables);
afterAll(closePool);

let n = 0;
const newShop = async () => {
  n += 1;
  const seller = await createSeller({ name: "S", email: `s${n}@example.com`, passwordHash: "h", phoneNumber: "1", country: "NG" });
  await verifySeller(seller.id);
  return createShop({ sellerId: seller.id, name: `Shop ${n}`, bio: "b", category: "Fashion", address: "a", openingHours: "o" });
};

const claim = async (shopId: string, domain: string): Promise<ShopDomain> => {
  const added = await addShopDomain(shopId, domain);
  if (added.status !== "added") throw new Error("not added");
  return added.domain;
};

describe("shop domains", () => {
  it("allow one domain per shop, and let several shops claim a domain until one proves it", async () => {
    const a = await newShop();
    const b = await newShop();
    const mine = await claim(a.id, "shop.ada.ng");
    expect(mine).toMatchObject({ domain: "shop.ada.ng", status: "pending" });
    expect(mine.verificationToken).toMatch(/^[a-f0-9]{32}$/);
    expect(await addShopDomain(a.id, "other.ada.ng")).toEqual({ status: "has_domain" });

    // A squatter's claim blocks nobody: each claim has its own token.
    const squatter = await claim(b.id, "shop.ada.ng");
    expect(squatter.verificationToken).not.toBe(mine.verificationToken);

    // The shop whose token is in DNS gets the domain; the other claim is gone.
    expect(await recordDomainCheck(mine.id, { ok: true }, "manual")).toMatchObject({ status: "active" });
    expect(await findShopDomain(b.id)).toBeNull();
    expect(await resolveShopDomain("shop.ada.ng")).toBe(a.id);

    // A later owner of the domain proves it in turn, and it moves to their shop.
    const c = await newShop();
    const next = await claim(c.id, "shop.ada.ng");
    expect(await resolveShopDomain("shop.ada.ng")).toBe(a.id);
    await recordDomainCheck(next.id, { ok: true }, "daily");
    expect(await findShopDomain(a.id)).toBeNull();
    expect(await resolveShopDomain("shop.ada.ng")).toBe(c.id);
  });

  it("let only one of two shops proving a domain at once keep it", async () => {
    const [a, b] = [await newShop(), await newShop()];
    const [da, db] = [await claim(a.id, "race.ng"), await claim(b.id, "race.ng")];
    await Promise.all([recordDomainCheck(da.id, { ok: true }, "manual"), recordDomainCheck(db.id, { ok: true }, "manual")]);
    expect((await query("SELECT count(*)::int AS n FROM shop_domains WHERE domain = 'race.ng'"))[0]).toEqual({ n: 1 });
  });

  it("serve a domain only once verified, and only while the shop is open", async () => {
    const shop = await newShop();
    const domain = await claim(shop.id, "shop.ada.ng");
    expect(await resolveShopDomain("shop.ada.ng")).toBeNull();

    expect(await recordDomainCheck(domain.id, { ok: false, error: "No TXT record found yet." }, "manual")).toMatchObject({
      status: "pending",
      lastCheckError: "No TXT record found yet.",
    });
    expect(await recordDomainCheck(domain.id, { ok: true }, "manual")).toMatchObject({ status: "active", failedChecks: 0, lastCheckError: null });
    expect(await resolveShopDomain("shop.ada.ng")).toBe(shop.id);

    await query("UPDATE shops SET closed_at = now(), restore_until = now() + interval '30 days' WHERE id = $1", [shop.id]);
    expect(await resolveShopDomain("shop.ada.ng")).toBeNull();
    await query("UPDATE shops SET closed_at = NULL, restore_until = NULL WHERE id = $1", [shop.id]);

    expect(await removeShopDomain(shop.id)).toBe(true);
    expect(await resolveShopDomain("shop.ada.ng")).toBeNull();
    expect(await findShopDomain(shop.id)).toBeNull();
  });

  it("stop serving after repeated failed daily checks, never because of the seller's own checks", async () => {
    const shop = await newShop();
    const domain = await claim(shop.id, "shop.ada.ng");
    await recordDomainCheck(domain.id, { ok: true }, "manual");
    // Due for its first daily check: a seller's check does not postpone it.
    expect((await domainsToRecheck(10)).map((d) => d.domain)).toEqual(["shop.ada.ng"]);

    for (let i = 0; i < 5; i += 1) {
      expect(await recordDomainCheck(domain.id, { ok: false, error: "timeout" }, "manual")).toMatchObject({ status: "active", failedChecks: 0 });
    }
    for (let i = 1; i < FAILED_CHECKS_BEFORE_OFF; i += 1) {
      expect(await recordDomainCheck(domain.id, { ok: false, error: "gone" }, "daily")).toMatchObject({ status: "active", failedChecks: i });
    }
    expect(await recordDomainCheck(domain.id, { ok: false, error: "gone" }, "daily")).toMatchObject({ status: "failing" });
    expect(await resolveShopDomain("shop.ada.ng")).toBeNull();
    expect(await domainsToRecheck(10)).toEqual([]);

    // Its next daily check brings it back.
    await query("UPDATE shop_domains SET rechecked_at = now() - interval '1 day'");
    expect((await domainsToRecheck(10)).map((d) => d.domain)).toEqual(["shop.ada.ng"]);
    expect(await recordDomainCheck(domain.id, { ok: true }, "daily")).toMatchObject({ status: "active" });
    expect(await resolveShopDomain("shop.ada.ng")).toBe(shop.id);
    expect(await domainsToRecheck(10)).toEqual([]);
  });

  it("allow one manual check at a time", async () => {
    const shop = await newShop();
    await claim(shop.id, "shop.ada.ng");
    const both = await Promise.all([claimManualCheck(shop.id, 30), claimManualCheck(shop.id, 30)]);
    expect(both.filter(Boolean)).toHaveLength(1);
    expect(await claimManualCheck(shop.id, 30)).toBeNull();
    await query("UPDATE shop_domains SET last_checked_at = now() - interval '31 seconds'");
    expect(await claimManualCheck(shop.id, 30)).not.toBeNull();
    expect(await claimManualCheck((await newShop()).id, 30)).toBeNull();
  });

  it("remove stale claims and long-failing domains", async () => {
    const [a, b, c] = [await newShop(), await newShop(), await newShop()];
    const old = await claim(a.id, "old.ng");
    await claim(b.id, "fresh.ng");
    const failing = await claim(c.id, "gone.ng");
    await recordDomainCheck(failing.id, { ok: true }, "daily");
    await query("UPDATE shop_domains SET created_at = now() - interval '8 days' WHERE id = $1", [old.id]);
    await query("UPDATE shop_domains SET status = 'failing', last_ok_at = now() - interval '31 days' WHERE id = $1", [failing.id]);
    expect(await removeStaleDomains()).toBe(2);
    expect((await query<{ domain: string }>("SELECT domain FROM shop_domains")).map((r) => r.domain)).toEqual(["fresh.ng"]);
  });

  it("tell whether a product belongs to a shop", async () => {
    const [a, b] = [await newShop(), await newShop()];
    await createProduct({
      shopId: a.id,
      title: "Ankara dress",
      slug: "ankara-dress",
      category: "Fashion",
      subCategory: "Men",
      shortDescription: "d",
      detailedDescription: "",
      tags: ["t"],
      colors: [],
      sizes: [],
      customSpecifications: [],
      customProperties: [],
      currency: "NGN",
      regularPriceMinor: 250000,
      salePriceMinor: 199999,
      stock: 5,
      cashOnDelivery: true,
      status: "Active",
      images: [{ fileId: "f-1", url: "https://x/1.jpg" }],
      discountCodeIds: [],
    });
    expect(await shopHasProduct(a.id, "ankara-dress")).toBe(true);
    expect(await shopHasProduct(b.id, "ankara-dress")).toBe(false);
    expect(await shopHasProduct(a.id, "no-such-thing")).toBe(false);
  });
});
