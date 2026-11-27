import { closePool, resetTables } from "../test/helpers";
import { query } from "../index";
import {
  createSeller,
  createUser,
  EmailTakenError,
  findSellerCredentialsByEmail,
  findSellerWithShopById,
  findUserByEmail,
  findUserById,
  findUserCredentialsByEmail,
  setSellerStripeAccountIfUnset,
  updateUserPassword,
} from "./accounts";
import { getSiteConfig } from "./site-config";

beforeEach(resetTables);
afterAll(closePool);

const newSeller = () =>
  createSeller({
    name: "Ada",
    email: "ada@example.com",
    passwordHash: "hash",
    phoneNumber: "+2348000000000",
    country: "NG",
  });

describe("users", () => {
  it("creates a user without exposing the password hash", async () => {
    const user = await createUser({ name: "Bola", email: "bola@example.com", passwordHash: "h" });

    expect(user).toMatchObject({ name: "Bola", email: "bola@example.com" });
    expect(user).not.toHaveProperty("passwordHash");
    expect(await findUserById(user.id)).toEqual(user);
    expect(await findUserByEmail("bola@example.com")).toEqual(user);
  });

  it("returns credentials only from the dedicated query", async () => {
    await createUser({ name: "Bola", email: "bola@example.com", passwordHash: "h" });
    expect(await findUserCredentialsByEmail("bola@example.com")).toMatchObject({
      passwordHash: "h",
    });
  });

  it("rejects a duplicate email", async () => {
    await createUser({ name: "A", email: "a@example.com", passwordHash: null });
    await expect(
      createUser({ name: "B", email: "a@example.com", passwordHash: null }),
    ).rejects.toBeInstanceOf(EmailTakenError);
  });

  it("reports whether a password update matched an account", async () => {
    await createUser({ name: "A", email: "a@example.com", passwordHash: "old" });
    expect(await updateUserPassword("a@example.com", "new")).toBe(true);
    expect(await updateUserPassword("ghost@example.com", "new")).toBe(false);
    expect((await findUserCredentialsByEmail("a@example.com"))?.passwordHash).toBe("new");
  });
});

describe("sellers", () => {
  it("loads a seller with their shop in one query", async () => {
    const seller = await newSeller();
    expect((await findSellerWithShopById(seller.id))?.shop).toBeNull();

    await query(
      "INSERT INTO shops (seller_id, name, category, address) VALUES ($1, 'Ada Store', 'Fashion', 'Lagos')",
      [seller.id],
    );

    const loaded = await findSellerWithShopById(seller.id);
    expect(loaded?.shop).toMatchObject({ name: "Ada Store", sellerId: seller.id, rating: 0 });
    expect(loaded?.shop?.createdAt).toBeInstanceOf(Date);
    expect(loaded).not.toHaveProperty("passwordHash");
  });

  it("returns credentials only from the dedicated query", async () => {
    await newSeller();
    expect((await findSellerCredentialsByEmail("ada@example.com"))?.passwordHash).toBe("hash");
  });

  it("never overwrites an existing Stripe account", async () => {
    const seller = await newSeller();
    expect(await setSellerStripeAccountIfUnset(seller.id, "acct_1")).toBe("acct_1");
    expect(await setSellerStripeAccountIfUnset(seller.id, "acct_2")).toBe("acct_1");
  });
});

describe("site config", () => {
  it("returns the seeded categories", async () => {
    const config = await getSiteConfig();
    expect(config?.categories).toContain("Electronics");
    expect(config?.subCategories.Fashion).toContain("Men");
  });
});
