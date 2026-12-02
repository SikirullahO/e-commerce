import { closePool, resetTables, verifySeller } from "../test/helpers";
import { query } from "../index";
import { createSeller } from "./accounts";
import { createShop } from "./shops";
import {
  addShopDomain,
  domainsToRecheck,
  FAILED_CHECKS_BEFORE_OFF,
  findShopDomain,
  recordDomainCheck,
  removeShopDomain,
  resolveShopDomain,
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

describe("shop domains", () => {
  it("allow one domain per shop, and a domain for one shop only", async () => {
    const a = await newShop();
    const b = await newShop();
    const added = await addShopDomain(a.id, "shop.ada.ng");
    expect(added).toMatchObject({ status: "added", domain: { domain: "shop.ada.ng", status: "pending" } });
    if (added.status !== "added") throw new Error("not added");
    expect(added.domain.verificationToken).toMatch(/^[a-f0-9]{32}$/);
    expect(await addShopDomain(a.id, "other.ada.ng")).toEqual({ status: "has_domain" });
    expect(await addShopDomain(b.id, "shop.ada.ng")).toEqual({ status: "taken" });
    // Two shops racing for the same domain: one gets it.
    const c = await newShop();
    const d = await newShop();
    const results = await Promise.all([addShopDomain(c.id, "race.ng"), addShopDomain(d.id, "race.ng")]);
    expect(results.map((r) => r.status).sort()).toEqual(["added", "taken"]);
  });

  it("serve a domain only once verified, and only while the shop is open", async () => {
    const shop = await newShop();
    const added = await addShopDomain(shop.id, "shop.ada.ng");
    if (added.status !== "added") throw new Error("not added");
    expect(await resolveShopDomain("shop.ada.ng")).toBeNull();

    // A failed check leaves it pending; a passing one makes it active.
    expect(await recordDomainCheck(added.domain.id, { ok: false, error: "No TXT record found yet." })).toMatchObject({
      status: "pending",
      lastCheckError: "No TXT record found yet.",
    });
    expect(await recordDomainCheck(added.domain.id, { ok: true })).toMatchObject({ status: "active", failedChecks: 0, lastCheckError: null });
    expect(await resolveShopDomain("shop.ada.ng")).toBe(shop.id);

    await query("UPDATE shops SET closed_at = now(), restore_until = now() + interval '30 days' WHERE id = $1", [shop.id]);
    expect(await resolveShopDomain("shop.ada.ng")).toBeNull();
    await query("UPDATE shops SET closed_at = NULL, restore_until = NULL WHERE id = $1", [shop.id]);

    expect(await removeShopDomain(shop.id)).toBe(true);
    expect(await resolveShopDomain("shop.ada.ng")).toBeNull();
    expect(await findShopDomain(shop.id)).toBeNull();
  });

  it("stop serving after repeated failed daily checks, and come back when the proof does", async () => {
    const shop = await newShop();
    const added = await addShopDomain(shop.id, "shop.ada.ng");
    if (added.status !== "added") throw new Error("not added");
    await recordDomainCheck(added.domain.id, { ok: true });
    for (let i = 1; i < FAILED_CHECKS_BEFORE_OFF; i += 1) {
      expect(await recordDomainCheck(added.domain.id, { ok: false, error: "gone" })).toMatchObject({ status: "active", failedChecks: i });
    }
    expect(await recordDomainCheck(added.domain.id, { ok: false, error: "gone" })).toMatchObject({ status: "failing" });
    expect(await resolveShopDomain("shop.ada.ng")).toBeNull();

    // Due for its next daily check, which brings it back.
    await query("UPDATE shop_domains SET last_checked_at = now() - interval '1 day'");
    expect((await domainsToRecheck(10)).map((d) => d.domain)).toEqual(["shop.ada.ng"]);
    expect(await recordDomainCheck(added.domain.id, { ok: true })).toMatchObject({ status: "active" });
    expect(await resolveShopDomain("shop.ada.ng")).toBe(shop.id);
    expect(await domainsToRecheck(10)).toEqual([]);
  });
});
