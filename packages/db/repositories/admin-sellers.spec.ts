import { closePool, resetTables, verifySeller } from "../test/helpers";
import { createSession, isSessionActive } from "./auth-sessions";
import { query } from "../index";
import { createSeller, findSellerWithShopById } from "./accounts";
import { createShop } from "./shops";
import { createProduct, countLiveProducts } from "./products";
import { findPublicShop } from "./shop-directory";
import { getPlatformStats } from "./admin-orders";
import {
  findSellerForAdmin,
  listSellersForAdmin,
  requestSellerReview,
  reviewSeller,
  setSellerSuspension,
} from "./admin-sellers";

beforeEach(resetTables);
afterAll(closePool);

let n = 0;

const newSeller = async (name = "Ada", withShop = true) => {
  n += 1;
  const seller = await createSeller({
    name,
    email: `seller${n}@example.com`,
    passwordHash: "h",
    phoneNumber: "08012345678",
    country: "NG",
  });
  if (!withShop) return { seller, shop: null };
  const shop = await createShop({
    sellerId: seller.id,
    name: `${name}'s Shop`,
    bio: "b",
    category: "Fashion",
    address: "1 Road, Lagos",
    openingHours: "9-5",
  });
  await createProduct({
    shopId: shop.id,
    title: "Ankara shirt",
    slug: `ankara-${n}`,
    category: "Fashion",
    subCategory: "Men",
    shortDescription: "d",
    detailedDescription: "",
    tags: [],
    colors: [],
    sizes: [],
    customSpecifications: [],
    customProperties: [],
    currency: "NGN",
    regularPriceMinor: 500000,
    salePriceMinor: 500000,
    stock: 5,
    cashOnDelivery: true,
    status: "Active",
    images: [],
    discountCodeIds: [],
  });
  return { seller, shop };
};

const admin = async () => {
  const [row] = await query<{ id: string }>(
    `INSERT INTO admins (name, email, password_hash, role_id)
     VALUES ('A', 'reviewer@example.com', 'h', (SELECT id FROM admin_roles WHERE name = 'Super admin'))
     RETURNING id`,
  );
  return { id: row.id, email: "reviewer@example.com" };
};

const sellerNotifications = (sellerId: string) =>
  query<{ kind: string; body: string }>(
    "SELECT kind, body FROM notifications WHERE seller_id = $1 ORDER BY created_at",
    [sellerId],
  );

const auditActions = async () =>
  (await query<{ action: string }>("SELECT action FROM admin_audit_events ORDER BY id")).map((r) => r.action);

describe("seller verification", () => {
  it("hides a new seller's shop and products from buyers until an admin verifies them", async () => {
    const actor = await admin();
    const { seller, shop } = await newSeller();
    expect((await findSellerWithShopById(seller.id))?.verificationStatus).toBe("pending");
    expect(await countLiveProducts()).toBe(0);
    expect(await findPublicShop(shop!.id)).toBeNull();

    expect(await reviewSeller(seller.id, actor, { verify: true })).toBe("verified");
    expect(await countLiveProducts()).toBe(1);
    expect(await findPublicShop(shop!.id)).not.toBeNull();
    expect((await sellerNotifications(seller.id)).map((x) => x.kind)).toEqual(["seller_verified"]);
    expect(await auditActions()).toEqual(["seller.verified"]);

    expect(await reviewSeller(seller.id, actor, { verify: true })).toBe("already_verified");
    expect(await reviewSeller(seller.id, actor, { reject: "x" })).toBe("not_pending");
  });

  it("rejects with a reason, and the seller can ask for another review", async () => {
    const actor = await admin();
    const { seller } = await newSeller();

    expect(await requestSellerReview(seller.id)).toBe(false); // only after a rejection
    expect(await reviewSeller(seller.id, actor, { reject: "The shop address is incomplete." })).toBe("rejected");
    const [note] = await sellerNotifications(seller.id);
    expect(note.kind).toBe("seller_rejected");
    expect(note.body).toContain("The shop address is incomplete.");
    expect(await countLiveProducts()).toBe(0);

    expect(await requestSellerReview(seller.id)).toBe(true);
    // The admin reviewing again still sees why it was rejected before.
    expect((await findSellerForAdmin(seller.id))?.seller).toMatchObject({
      verificationStatus: "pending",
      verificationNote: "The shop address is incomplete.",
    });

    expect(await reviewSeller(seller.id, actor, { verify: true })).toBe("verified");
    expect((await findSellerForAdmin(seller.id))?.seller.verificationNote).toBeNull();
    expect(await auditActions()).toEqual(["seller.rejected", "seller.verified"]);
  });

  it("cannot verify a seller who has no shop yet, or one that does not exist", async () => {
    const actor = await admin();
    const { seller } = await newSeller("Bisi", false);
    expect(await reviewSeller(seller.id, actor, { verify: true })).toBe("no_shop");
    // Not in the review queue (nothing to review yet), but listed under All.
    expect(await listSellersForAdmin({ status: "pending", limit: 10, offset: 0 })).toEqual([]);
    expect((await listSellersForAdmin({ limit: 10, offset: 0 })).map((s) => s.name)).toEqual(["Bisi"]);
    expect((await getPlatformStats()).sellersAwaitingReview).toBe(0);
    expect(await reviewSeller("00000000-0000-4000-8000-000000000000", actor, { verify: true })).toBe(
      "not_found",
    );
    expect(await auditActions()).toEqual([]);
  });
});

describe("seller suspension", () => {
  it("does not tell a suspended seller that buyers can see their shop when verified", async () => {
    const actor = await admin();
    const { seller } = await newSeller();
    await setSellerSuspension(seller.id, actor, { suspend: "Under investigation." });
    expect(await reviewSeller(seller.id, actor, { verify: true })).toBe("verified");
    const verified = (await sellerNotifications(seller.id)).find((x) => x.kind === "seller_verified");
    expect(verified?.body).toContain("stays hidden from buyers while your shop is suspended");
    expect(await countLiveProducts()).toBe(0);
  });

  it("hides a verified seller at once and brings them back when lifted", async () => {
    const actor = await admin();
    const { seller, shop } = await newSeller();
    await verifySeller(seller.id);
    expect(await countLiveProducts()).toBe(1);

    const sellerSession = await createSession("seller", seller.id, "Chrome on Windows");
    expect(await setSellerSuspension(seller.id, actor, { suspend: "Counterfeit goods reported." })).toBe("done");
    expect(await countLiveProducts()).toBe(0);
    // A suspended seller is signed out everywhere.
    expect(await isSessionActive(sellerSession.session.id, "seller", seller.id)).toBe(false);
    expect(await findPublicShop(shop!.id)).toBeNull();
    expect(await setSellerSuspension(seller.id, actor, { suspend: "again" })).toBe("unchanged");

    expect(await setSellerSuspension(seller.id, actor, { reinstate: true })).toBe("done");
    expect(await countLiveProducts()).toBe(1);
    expect(await setSellerSuspension(seller.id, actor, { reinstate: true })).toBe("unchanged");

    expect((await sellerNotifications(seller.id)).map((x) => x.kind)).toEqual([
      "seller_suspended",
      "seller_reinstated",
    ]);
    expect(await auditActions()).toEqual(["seller.suspended", "seller.reinstated"]);
    expect(
      await setSellerSuspension("00000000-0000-4000-8000-000000000000", actor, { reinstate: true }),
    ).toBe("not_found");
  });
});

describe("seller lists", () => {
  it("filters by status, searches, and lists the review queue oldest first", async () => {
    const actor = await admin();
    const first = await newSeller("Chidi");
    const second = await newSeller("Dayo");
    const verified = await newSeller("Efe");
    await verifySeller(verified.seller.id);
    const suspended = await newSeller("Funke");
    await verifySeller(suspended.seller.id);
    await setSellerSuspension(suspended.seller.id, actor, { suspend: "Reason." });
    await query("UPDATE sellers SET created_at = now() - interval '1 day' WHERE id = $1", [first.seller.id]);

    const page = { limit: 10, offset: 0 };
    expect((await listSellersForAdmin({ status: "pending", ...page })).map((s) => s.name)).toEqual([
      "Chidi",
      "Dayo",
    ]);
    expect((await listSellersForAdmin({ status: "verified", ...page })).map((s) => s.name)).toEqual(["Efe"]);
    expect((await listSellersForAdmin({ status: "suspended", ...page })).map((s) => s.name)).toEqual(["Funke"]);
    expect(await listSellersForAdmin(page)).toHaveLength(4);
    // Search by shop name, case-insensitive; wildcards are taken literally.
    expect((await listSellersForAdmin({ search: "dayo's", ...page })).map((s) => s.id)).toEqual([
      second.seller.id,
    ]);
    expect(await listSellersForAdmin({ search: "%", ...page })).toEqual([]);

    const [row] = await listSellersForAdmin({ search: "Chidi", ...page });
    expect(row).toMatchObject({ shopName: "Chidi's Shop", productCount: 1, payoutReady: false, shopClosed: false });
  });

  it("shows one seller with their shop, payout account summary and counts", async () => {
    const { seller } = await newSeller();
    await query(
      `INSERT INTO seller_payout_accounts (seller_id, bank_code, bank_name, account_name, account_number_last4,
         provider_account_code)
       VALUES ($1, '058', 'GTBank', 'Ada Obi', '1234', 'ACCT_x')`,
      [seller.id],
    );
    const detail = await findSellerForAdmin(seller.id);
    expect(detail?.shop?.name).toBe("Ada's Shop");
    expect(detail?.payoutAccount).toEqual({
      bankName: "GTBank",
      accountName: "Ada Obi",
      accountNumberLast4: "1234",
      connected: true,
    });
    expect(detail?.counts).toEqual({ products: 1, liveProducts: 1, orders: 0, deliveredOrders: 0 });
    expect(await findSellerForAdmin("00000000-0000-4000-8000-000000000000")).toBeNull();
  });
});
