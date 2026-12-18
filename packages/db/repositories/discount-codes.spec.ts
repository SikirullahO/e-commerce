import { closePool, resetTables } from "../test/helpers";
import { createSeller } from "./accounts";
import {
  createDiscountCode,
  deleteSellerDiscountCode,
  DiscountCodeLimitError,
  DiscountCodeTakenError,
  filterSellerDiscountCodeIds,
  listDiscountCodesForSeller,
} from "./discount-codes";

beforeEach(resetTables);
afterAll(closePool);

const seller = (email: string) =>
  createSeller({ name: "S", email, passwordHash: "h", phoneNumber: "1", country: "NG" });

describe("discount codes", () => {
  it("stores percentage and flat codes with the matching value column", async () => {
    const { id: sellerId } = await seller("a@example.com");

    const percent = await createDiscountCode({
      sellerId,
      publicName: "Launch",
      code: "LAUNCH10",
      discountType: "percentage",
      percentOff: 12.5,
    });
    const flat = await createDiscountCode({
      sellerId,
      publicName: "Flat",
      code: "FLAT500",
      discountType: "flat",
      amountOffMinor: 50000,
      currency: "NGN",
    });

    expect(percent).toMatchObject({ percentOff: 12.5, amountOffMinor: null, currency: null });
    expect(flat).toMatchObject({ percentOff: null, amountOffMinor: 50000, currency: "NGN" });
    expect((await listDiscountCodesForSeller(sellerId)).map((c) => c.code)).toEqual([
      "FLAT500",
      "LAUNCH10",
    ]);
  });

  it("rejects a code that is already in use", async () => {
    const a = await seller("a@example.com");
    const b = await seller("b@example.com");
    const input = { publicName: "X", code: "SAME", discountType: "percentage" as const, percentOff: 5 };

    await createDiscountCode({ ...input, sellerId: a.id });
    await expect(createDiscountCode({ ...input, sellerId: b.id })).rejects.toBeInstanceOf(
      DiscountCodeTakenError,
    );
  });

  it("keeps each seller to 8 codes, even when requests arrive together", async () => {
    const { id: sellerId } = await seller("limit@example.com");
    const { id: otherId } = await seller("other@example.com");
    const code = (owner: string, n: number) =>
      createDiscountCode({ sellerId: owner, publicName: "P", code: `CODE${owner.slice(0, 4).toUpperCase()}${n}`, discountType: "percentage", percentOff: 5 });

    const results = await Promise.allSettled(Array.from({ length: 10 }, (_, n) => code(sellerId, n)));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(8);
    expect(results.filter((r) => r.status === "rejected").map((r) => (r as PromiseRejectedResult).reason)).toEqual([
      expect.any(DiscountCodeLimitError),
      expect.any(DiscountCodeLimitError),
    ]);
    // Another seller's codes are counted separately.
    await expect(code(otherId, 0)).resolves.toMatchObject({ sellerId: otherId });
  });

  it("only lets the owning seller delete or attach a code", async () => {
    const owner = await seller("owner@example.com");
    const other = await seller("other@example.com");
    const code = await createDiscountCode({
      sellerId: owner.id,
      publicName: "X",
      code: "OWNED",
      discountType: "percentage",
      percentOff: 5,
    });

    expect(await filterSellerDiscountCodeIds(other.id, [code.id])).toEqual([]);
    expect(await filterSellerDiscountCodeIds(owner.id, [code.id])).toEqual([code.id]);

    expect(await deleteSellerDiscountCode(code.id, other.id)).toBe(false);
    expect(await listDiscountCodesForSeller(owner.id)).toHaveLength(1);
    expect(await deleteSellerDiscountCode(code.id, owner.id)).toBe(true);
    expect(await listDiscountCodesForSeller(owner.id)).toHaveLength(0);
  });
});
