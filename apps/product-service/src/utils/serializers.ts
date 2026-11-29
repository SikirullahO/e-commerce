import type { DiscountCode } from "@packages/db/repositories/discount-codes";
import type {
  Product,
  ProductSearchResult,
  ProductWithShop,
} from "@packages/db/repositories/products";
import { fromMinorUnits } from "@packages/utils/money";

/**
 * Converts repository records into the JSON shapes the storefront and seller
 * dashboard consume. Field names match the existing API; money leaves the
 * service as major-unit numbers (with the currency) and is computed in minor
 * units everywhere else.
 */

export const toApiProduct = (product: Product | ProductWithShop) => ({
  id: product.id,
  shopId: product.shopId,
  title: product.title,
  slug: product.slug,
  category: product.category,
  subCategory: product.subCategory,
  short_description: product.shortDescription,
  detailed_description: product.detailedDescription,
  video_url: product.videoUrl,
  brand: product.brand,
  warranty: product.warranty,
  tags: product.tags,
  colors: product.colors,
  sizes: product.sizes,
  custom_specifications: product.customSpecifications,
  custom_properties: product.customProperties,
  currency: product.currency,
  regular_price: fromMinorUnits(product.regularPriceMinor, product.currency),
  sale_price: fromMinorUnits(product.salePriceMinor, product.currency),
  // The selling price outside events (sale_price is the event price while one runs).
  normal_price: fromMinorUnits(product.normalPriceMinor, product.currency),
  stock: product.stock,
  cashOnDelivery: product.cashOnDelivery ? "yes" : "no",
  status: product.status,
  starting_date: product.startingDate,
  ending_date: product.endingDate,
  ratings: product.rating,
  reviewCount: product.reviewCount,
  totalSales: product.totalSales,
  isDeleted: product.deletedAt !== null,
  // When a deleted product will be permanently removed.
  deletedAt: product.purgeAfter,
  // Taken down by an admin (always null on products buyers can see).
  removedAt: product.removedAt,
  removalReason: product.removalReason,
  discount_codes: product.discountCodeIds,
  images: product.images.map((image) => ({
    id: image.id,
    file_id: image.fileId,
    url: image.url,
  })),
  createdAt: product.createdAt,
  updatedAt: product.updatedAt,
  ...("shop" in product && {
    Shop: {
      id: product.shop.id,
      name: product.shop.name,
      address: product.shop.address,
      ratings: product.shop.rating,
      avatar: product.shop.avatarUrl ? { url: product.shop.avatarUrl } : null,
    },
  }),
});

export const toApiDiscountCode = (code: DiscountCode) => ({
  id: code.id,
  public_name: code.publicName,
  discountCode: code.code,
  discountType: code.discountType,
  // Percentage codes report the percent; flat codes the major-unit amount.
  discountValue:
    code.discountType === "percentage"
      ? code.percentOff
      : fromMinorUnits(code.amountOffMinor ?? 0, code.currency ?? undefined),
  currency: code.currency,
  createdAt: code.createdAt,
});

export const toApiSearchResult = (result: ProductSearchResult) => ({
  id: result.id,
  title: result.title,
  slug: result.slug,
  currency: result.currency,
  sale_price: fromMinorUnits(result.salePriceMinor, result.currency),
});
