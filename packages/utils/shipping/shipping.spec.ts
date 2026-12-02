import { deliveryZone, flatShippingFeeMinor, NIGERIAN_STATES, quoteDelivery, toNigerianState } from "./index";

describe("flatShippingFeeMinor", () => {
  it("reads naira as kobo, treats unset as none, and refuses nonsense", () => {
    expect(flatShippingFeeMinor("1500")).toBe(150_000);
    expect(flatShippingFeeMinor("1500.50")).toBe(150_050);
    expect(flatShippingFeeMinor("")).toBe(0);
    expect(flatShippingFeeMinor(" ")).toBe(0);
    expect(() => flatShippingFeeMinor("fifteen hundred")).toThrow(/SHIPPING_FLAT_FEE_PER_SHOP/);
  });
});

describe("Nigerian states", () => {
  it("lists the 36 states and the FCT once each", () => {
    expect(NIGERIAN_STATES).toHaveLength(37);
    expect(new Set(NIGERIAN_STATES).size).toBe(37);
  });

  it("read the ways people type a state", () => {
    expect(toNigerianState("Lagos")).toBe("Lagos");
    expect(toNigerianState("  lagos state ")).toBe("Lagos");
    expect(toNigerianState("Abuja")).toBe("FCT");
    expect(toNigerianState("Federal Capital Territory")).toBe("FCT");
    expect(toNigerianState("Akwa-Ibom")).toBe("Akwa Ibom");
    expect(toNigerianState("CROSS RIVER STATE")).toBe("Cross River");
    expect(toNigerianState("Nassarawa")).toBe("Nasarawa");
    for (const unknown of ["", "Ikeja", "California", null, undefined]) expect(toNigerianState(unknown)).toBeNull();
  });

  it("tell how far a parcel travels", () => {
    expect(deliveryZone("Lagos", "Lagos")).toBe("same_state");
    expect(deliveryZone("Lagos", "Oyo")).toBe("same_region");
    expect(deliveryZone("Lagos", "Kano")).toBe("elsewhere");
    expect(deliveryZone("FCT", "Niger")).toBe("same_region");
  });
});

describe("quoteDelivery", () => {
  const rates = { originState: "Lagos" as const, sameStateMinor: 150_000, sameRegionMinor: 250_000, elsewhereMinor: null };

  it("charge the shop's price for the distance", () => {
    expect(quoteDelivery(rates, { country: "NG", state: "Lagos State" })).toEqual({ delivers: true, zone: "same_state", feeMinor: 150_000 });
    expect(quoteDelivery(rates, { country: "ng", state: "Ogun" })).toEqual({ delivers: true, zone: "same_region", feeMinor: 250_000 });
    expect(quoteDelivery({ ...rates, sameStateMinor: 0 }, { country: "NG", state: "Lagos" })).toMatchObject({ feeMinor: 0 });
  });

  it("refuse where the shop does not deliver, or the address cannot be placed", () => {
    expect(quoteDelivery(rates, { country: "NG", state: "Kano" })).toEqual({ delivers: false, zone: "elsewhere", reason: "zone_not_served" });
    expect(quoteDelivery(rates, { country: "GH", state: "Accra" })).toMatchObject({ delivers: false, reason: "outside_nigeria" });
    expect(quoteDelivery(rates, { country: "NG", state: "Ikeja" })).toMatchObject({ delivers: false, reason: "unknown_state" });
  });
});
