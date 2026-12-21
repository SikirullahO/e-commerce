import { buildPaymentSplit, estimatePaystackFeeMinor, SplitError } from "./split";

describe("buildPaymentSplit", () => {
  it("pays each connected seller their exact payout and keeps the rest", () => {
    // Two shops: ₦10,000 + ₦1,500 shipping each, 5% commission on goods.
    const split = buildPaymentSplit(2_300_000, [
      { shopOrderId: "so-1", sellerPayoutMinor: 1_100_000, subaccountCode: "ACCT_a" },
      { shopOrderId: "so-2", sellerPayoutMinor: 1_100_000, subaccountCode: "ACCT_b" },
    ]);
    expect(split.paystack).toEqual({
      type: "flat",
      bearer_type: "account",
      subaccounts: [
        { subaccount: "ACCT_a", share: 1_100_000 },
        { subaccount: "ACCT_b", share: 1_100_000 },
      ],
    });
    expect(split.record.platformMinor).toBe(100_000);
    expect(split.record.manual).toEqual([]);
  });

  it("keeps unconnected sellers' payouts with the platform for manual payout", () => {
    const split = buildPaymentSplit(2_300_000, [
      { shopOrderId: "so-1", sellerPayoutMinor: 1_100_000, subaccountCode: "ACCT_a" },
      { shopOrderId: "so-2", sellerPayoutMinor: 1_100_000, subaccountCode: null },
    ]);
    expect(split.paystack?.subaccounts).toEqual([{ subaccount: "ACCT_a", share: 1_100_000 }]);
    expect(split.record.manual).toEqual([{ shopOrderId: "so-2", amountMinor: 1_100_000 }]);
    expect(split.record.platformMinor).toBe(1_200_000);
  });

  it("sends no split when no seller is connected", () => {
    const split = buildPaymentSplit(1_150_000, [
      { shopOrderId: "so-1", sellerPayoutMinor: 1_100_000, subaccountCode: null },
    ]);
    expect(split.paystack).toBeNull();
    expect(split.record.platformMinor).toBe(1_150_000);
  });

  it("merges two parts paid to the same subaccount", () => {
    const split = buildPaymentSplit(1_000, [
      { shopOrderId: "so-1", sellerPayoutMinor: 300, subaccountCode: "ACCT_a" },
      { shopOrderId: "so-2", sellerPayoutMinor: 200, subaccountCode: "ACCT_a" },
    ]);
    expect(split.paystack?.subaccounts).toEqual([{ subaccount: "ACCT_a", share: 500 }]);
    expect(split.record.paidBySplit).toHaveLength(2);
  });

  it("pays sellers manually when the platform share cannot cover the fee", () => {
    // ₦2,000 goods + ₦1,500 shipping, 5% commission: platform keeps ₦100,
    // but Paystack's fee on ₦3,500 is about ₦152.50.
    const split = buildPaymentSplit(350_000, [
      { shopOrderId: "so-1", sellerPayoutMinor: 340_000, subaccountCode: "ACCT_a" },
    ]);
    expect(split.paystack).toBeNull();
    expect(split.record).toEqual({
      paidBySplit: [],
      manual: [{ shopOrderId: "so-1", amountMinor: 340_000 }],
      platformMinor: 350_000,
      note: "platform_share_below_fee",
    });
  });

  it("estimates Paystack's local fee", () => {
    expect(estimatePaystackFeeMinor(200_000)).toBe(3_000); // ₦2,000: 1.5%, no ₦100
    expect(estimatePaystackFeeMinor(1_000_000)).toBe(25_000); // ₦10,000: ₦150 + ₦100
    expect(estimatePaystackFeeMinor(50_000_000)).toBe(200_000); // capped at ₦2,000
  });

  it("refuses payouts above the total or invalid amounts", () => {
    expect(() =>
      buildPaymentSplit(100, [{ shopOrderId: "so-1", sellerPayoutMinor: 101, subaccountCode: "A" }]),
    ).toThrow(SplitError);
    expect(() =>
      buildPaymentSplit(100, [{ shopOrderId: "so-1", sellerPayoutMinor: 1.5, subaccountCode: "A" }]),
    ).toThrow(SplitError);
    expect(() => buildPaymentSplit(0, [])).toThrow(SplitError);
  });
});
