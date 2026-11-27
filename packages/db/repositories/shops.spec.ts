import { closePool, resetTables } from "../test/helpers";
import { createSeller } from "./accounts";
import { createShop, ShopAlreadyExistsError } from "./shops";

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
