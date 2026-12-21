import { closePool, resetTables } from "../test/helpers";
import { createSeller } from "./accounts";
import { createShop, setShopImage, ShopAlreadyExistsError, updateShopProfile } from "./shops";

beforeEach(resetTables);
afterAll(closePool);

const shopInput = (sellerId: string) => ({
  sellerId,
  name: "Ada Store",
  bio: "Handmade goods",
  category: "Fashion",
  address: "Lagos",
  openingHours: "9-5",
});

describe("createShop", () => {
  it("creates a shop with an optional website", async () => {
    const seller = await createSeller({
      name: "Ada",
      email: "ada@example.com",
      passwordHash: "h",
      phoneNumber: "1",
      country: "NG",
    });

    const shop = await createShop(shopInput(seller.id));
    expect(shop).toMatchObject({ sellerId: seller.id, name: "Ada Store", website: null });
  });

  it("creates only one shop when two requests race", async () => {
    const seller = await createSeller({
      name: "Ada",
      email: "ada@example.com",
      passwordHash: "h",
      phoneNumber: "1",
      country: "NG",
    });

    const results = await Promise.allSettled([
      createShop(shopInput(seller.id)),
      createShop(shopInput(seller.id)),
    ]);

    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(rejected.reason).toBeInstanceOf(ShopAlreadyExistsError);
  });
});

const newShop = async () => {
  const seller = await createSeller({
    name: "Ada",
    email: "ada@example.com",
    passwordHash: "h",
    phoneNumber: "1",
    country: "NG",
  });
  return createShop(shopInput(seller.id));
};

describe("updateShopProfile", () => {
  it("replaces the editable fields and social links", async () => {
    const shop = await newShop();
    const updated = await updateShopProfile(shop.id, {
      name: "Ada Studio",
      bio: "New bio",
      address: "Abuja",
      openingHours: "Mon-Sat 8-6",
      website: "https://ada.example.com",
      socialLinks: [{ type: "instagram", url: "https://instagram.com/ada" }],
    });
    expect(updated).toMatchObject({
      name: "Ada Studio",
      openingHours: "Mon-Sat 8-6",
      website: "https://ada.example.com",
      socialLinks: [{ type: "instagram", url: "https://instagram.com/ada" }],
      category: "Fashion",
    });
  });

  it("returns null for a shop that does not exist", async () => {
    expect(
      await updateShopProfile("00000000-0000-4000-8000-000000000000", {
        name: "x",
        bio: "x",
        address: "x",
        openingHours: "x",
        website: null,
        socialLinks: [],
      }),
    ).toBeNull();
  });
});

describe("setShopImage", () => {
  it("returns the replaced file id so it can be deleted", async () => {
    const shop = await newShop();
    const first = await setShopImage(shop.id, "avatar", { url: "https://x/a1.png", fileId: "a1" });
    expect(first).toMatchObject({ previousFileId: null, shop: { avatarUrl: "https://x/a1.png" } });

    const second = await setShopImage(shop.id, "avatar", { url: "https://x/a2.png", fileId: "a2" });
    expect(second?.previousFileId).toBe("a1");

    // Avatar and cover are tracked separately.
    const cover = await setShopImage(shop.id, "cover", { url: "https://x/c1.png", fileId: "c1" });
    expect(cover).toMatchObject({
      previousFileId: null,
      shop: { avatarUrl: "https://x/a2.png", coverBannerUrl: "https://x/c1.png" },
    });
  });
});
