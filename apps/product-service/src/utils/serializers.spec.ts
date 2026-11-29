import type { ProductWithShop } from "@packages/db/repositories/products";
import { toApiDiscountCode, toApiProduct } from "./serializers";

const product: ProductWithShop = {
  id: "p1",
  shopId: "s1",
  title: "Mug",
  slug: "mug",
  category: "Home",
  subCategory: "Decor",
  shortDescription: "A mug",
  detailedDescription: "<p>Ceramic</p>",
  videoUrl: null,
  brand: null,
  warranty: null,
  tags: ["mug"],
  colors: [],
  sizes: [],
  customSpecifications: [],
  customProperties: [],
  currency: "NGN",
  regularPriceMinor: 150050,
  salePriceMinor: 99999,
  normalPriceMinor: 99999,
  reviewCount: 0,
  offerPriceMinor: null,
  stock: 2,
  cashOnDelivery: false,
  status: "Active",
  startingDate: null,
  endingDate: null,
  rating: 4.5,
  totalSales: 3,
  deletedAt: null,
  purgeAfter: null,
  removedAt: null,
  removalReason: null,
  createdAt: new Date("2026-01-01T00:00:00Z"),
  updatedAt: new Date("2026-01-01T00:00:00Z"),
  images: [{ id: "i1", fileId: "f1", url: "https://x/1.jpg", position: 0 }],
  discountCodeIds: [],
  shop: { id: "s1", name: "Shop", address: "Lagos", rating: 4, avatarUrl: null },
};

describe("toApiProduct", () => {
  it("keeps the existing API field names and converts prices", () => {
    const api = toApiProduct(product);
    expect(api).toMatchObject({
      sale_price: 999.99,
      regular_price: 1500.5,
      currency: "NGN",
      short_description: "A mug",
      cashOnDelivery: "no",
      ratings: 4.5,
      isDeleted: false,
      images: [{ id: "i1", file_id: "f1", url: "https://x/1.jpg" }],
      Shop: { id: "s1", name: "Shop", ratings: 4, avatar: null },
    });
  });

  it("omits the shop for seller listings", () => {
    const { shop: _shop, ...withoutShop } = product;
    expect(toApiProduct(withoutShop)).not.toHaveProperty("Shop");
  });

  it("tells the seller when and why a product was taken down", () => {
    const removedAt = new Date("2026-02-01T00:00:00Z");
    expect(toApiProduct({ ...product, removedAt, removalReason: "Counterfeit." })).toMatchObject({
      removedAt,
      removalReason: "Counterfeit.",
    });
  });
});

describe("toApiDiscountCode", () => {
  const base = {
    id: "d1",
    sellerId: "s1",
    publicName: "Sale",
    code: "SALE",
    startsAt: null,
    endsAt: null,
    createdAt: new Date(),
  };

  it("reports the percent for percentage codes", () => {
    expect(
      toApiDiscountCode({
        ...base,
        discountType: "percentage",
        percentOff: 12.5,
        amountOffMinor: null,
        currency: null,
      }),
    ).toMatchObject({ discountValue: 12.5, discountType: "percentage" });
  });

  it("reports the major-unit amount for flat codes", () => {
    expect(
      toApiDiscountCode({
        ...base,
        discountType: "flat",
        percentOff: null,
        amountOffMinor: 50050,
        currency: "NGN",
      }),
    ).toMatchObject({ discountValue: 500.5, currency: "NGN" });
  });
});
