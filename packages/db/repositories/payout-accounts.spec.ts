import { closePool, resetTables } from "../test/helpers";
import { createSeller } from "./accounts";
import { findPayoutAccount, savePayoutAccount } from "./payout-accounts";

beforeEach(resetTables);
afterAll(closePool);

const seller = () =>
  createSeller({
    name: "Seller",
    email: "payout-seller@example.com",
    passwordHash: "h",
    phoneNumber: "08000000000",
    country: "NG",
  });

const details = (sellerId: string, code: string | null) => ({
  sellerId,
  bankCode: "057",
  bankName: "Zenith Bank",
  accountName: "ADA OBI",
  accountNumberLast4: "1234",
  provider: "paystack" as const,
  providerAccountCode: code,
});

describe("payout accounts", () => {
  it("returns null before a seller adds a bank account", async () => {
    const { id } = await seller();
    expect(await findPayoutAccount(id)).toBeNull();
  });

  it("saves and replaces the seller's bank account", async () => {
    const { id } = await seller();
    await savePayoutAccount(details(id, null));
    const updated = await savePayoutAccount({
      ...details(id, "ACCT_abc"),
      bankName: "GTBank",
      accountNumberLast4: "9876",
    });
    expect(updated).toMatchObject({
      bankName: "GTBank",
      accountNumberLast4: "9876",
      provider: "paystack",
      providerAccountCode: "ACCT_abc",
    });
    expect(await findPayoutAccount(id)).toMatchObject({ bankName: "GTBank" });
  });

  it("keeps an existing subaccount when a later save has none", async () => {
    const { id } = await seller();
    await savePayoutAccount(details(id, "ACCT_keep"));
    const saved = await savePayoutAccount(details(id, null));
    expect(saved.providerAccountCode).toBe("ACCT_keep");
  });

  it("rejects an account number suffix that is not four digits", async () => {
    const { id } = await seller();
    await expect(
      savePayoutAccount({ ...details(id, null), accountNumberLast4: "12a4" }),
    ).rejects.toThrow();
  });
});
