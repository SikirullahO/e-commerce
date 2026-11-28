import {
  AuthError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "@packages/error-handler";
import imagekit from "@packages/libs/imagekit";
import redis from "@packages/libs/redis";
import {
  createDiscountCode,
  deleteSellerDiscountCode,
  DiscountCodeTakenError,
  filterSellerDiscountCodeIds,
  listDiscountCodesForSeller,
} from "@packages/db/repositories/discount-codes";
import {
  browseLiveProducts,
  countLiveProducts,
  createProduct as insertProduct,
  deleteShopProductImage,
  findImageAttachment,
  findLiveProductBySlug,
  getBrowseFacets,
  ImageAlreadyUsedError,
  listLiveProducts,
  listShopProducts,
  restoreShopProduct,
  searchLiveProducts,
  SlugTakenError,
  softDeleteShopProduct,
} from "@packages/db/repositories/products";
import { getSiteConfig } from "@packages/db/repositories/site-config";
import type { AuthenticatedSeller } from "@packages/middleware/types";
import { isUuid } from "@packages/utils/ids";
import { Request, Response, NextFunction } from "express";
import Stripe from "stripe";
import { DEFAULT_CURRENCY, fromMinorUnits } from "@packages/utils/money";
import {
  parseBrowseQuery,
  parseDiscountCodeInput,
  parseImageDataUrl,
  parsePagination,
  parseProductInput,
} from "../utils/product.validation";
import { sanitizeRichText } from "@packages/utils/sanitize";
import {
  toApiDiscountCode,
  toApiProduct,
  toApiSearchResult,
} from "../utils/serializers";

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!, {
  apiVersion: "2026-02-25.clover",
});

const PRODUCT_DELETION_GRACE_MS = 24 * 60 * 60 * 1000;
const UNATTACHED_UPLOAD_TTL_SECONDS = 24 * 60 * 60;
const MAX_SEARCH_RESULTS = 10;
const MAX_SEARCH_QUERY_LENGTH = 100;

const requireSeller = (req: Request): AuthenticatedSeller => {
  if (!req.seller) throw new AuthError();
  return req.seller;
};

const requireShopId = (req: Request): string => {
  const seller = requireSeller(req);
  if (!seller.shop) {
    throw new ForbiddenError("Please create your shop first.");
  }
  return seller.shop.id;
};

const uploadOwnerKey = (fileId: string) => `product_upload:${fileId}`;

/** Route parameter that must be a record id; anything else is "not found". */
const requireId = (value: unknown, notFoundMessage: string): string => {
  if (!isUuid(value)) throw new NotFoundError(notFoundMessage);
  return value;
};

// get product categories
export const getCategories = async (
  _req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const config = await getSiteConfig();
    if (!config) {
      throw new NotFoundError("Categories not found");
    }

    return res.status(200).json({
      categories: config.categories,
      subCategories: config.subCategories,
    });
  } catch (error) {
    return next(error);
  }
};

// create a discount code
export const createDiscountCodes = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const seller = requireSeller(req);
    const input = parseDiscountCodeInput(req.body);

    const discountCode = await createDiscountCode({ ...input, sellerId: seller.id });

    return res
      .status(201)
      .json({ success: true, discount_code: toApiDiscountCode(discountCode) });
  } catch (error) {
    if (error instanceof DiscountCodeTakenError) {
      return next(
        new ConflictError("Discount code already available please use a different code!"),
      );
    }
    return next(error);
  }
};

// list the seller's discount codes
export const getDiscountCodes = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const seller = requireSeller(req);
    const codes = await listDiscountCodesForSeller(seller.id);

    return res
      .status(200)
      .json({ success: true, discount_codes: codes.map(toApiDiscountCode) });
  } catch (error) {
    return next(error);
  }
};

// delete one of the seller's discount codes
export const deleteDiscountCode = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const seller = requireSeller(req);
    const id = requireId(req.params.id, "Discount code not found!");

    // Another seller's code is reported exactly like a missing one.
    if (!(await deleteSellerDiscountCode(id, seller.id))) {
      throw new NotFoundError("Discount code not found!");
    }

    return res
      .status(200)
      .json({ success: true, message: "Discount code successfully deleted" });
  } catch (error) {
    return next(error);
  }
};

// upload product image
export const uploadProductImage = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const seller = requireSeller(req);
    const { base64, extension } = parseImageDataUrl(req.body.fileName);

    const response = await imagekit.upload({
      file: base64,
      fileName: `product-${Date.now()}.${extension}`,
      folder: "/products",
    });

    // Remember who uploaded the file so only they can delete it before it
    // is attached to a product.
    await redis.set(
      uploadOwnerKey(response.fileId),
      seller.id,
      "EX",
      UNATTACHED_UPLOAD_TTL_SECONDS,
    );

    return res.status(201).json({
      success: true,
      file_url: response.url,
      fileId: response.fileId,
    });
  } catch (error) {
    return next(error);
  }
};

// delete product image
export const deleteProductImage = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const seller = requireSeller(req);
    const { fileId } = req.body;
    if (typeof fileId !== "string" || !fileId.trim()) {
      throw new ValidationError("fileId is required.");
    }

    const attachment = await findImageAttachment(fileId);
    if (attachment) {
      if (attachment.shopId !== seller.shop?.id) {
        throw new ForbiddenError("You can only delete your own images.");
      }
    } else if ((await redis.get(uploadOwnerKey(fileId))) !== seller.id) {
      throw new ForbiddenError("You can only delete your own images.");
    }

    await imagekit.deleteFile(fileId);
    if (attachment && seller.shop) {
      await deleteShopProductImage(fileId, seller.shop.id);
    }
    await redis.del(uploadOwnerKey(fileId));

    return res.status(200).json({ success: true });
  } catch (error) {
    return next(error);
  }
};

// create product
export const createProduct = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const seller = requireSeller(req);
    const shopId = requireShopId(req);
    const input = parseProductInput(req.body);

    const ownedCodeIds = await filterSellerDiscountCodeIds(
      seller.id,
      input.discountCodeIds,
    );
    if (ownedCodeIds.length !== input.discountCodeIds.length) {
      throw new ValidationError("One or more discount codes are invalid.");
    }

    const product = await insertProduct({ ...input, shopId });

    await Promise.all(
      input.images.map((image) => redis.del(uploadOwnerKey(image.fileId))),
    );

    return res.status(201).json({ success: true, newProduct: toApiProduct(product) });
  } catch (error) {
    if (error instanceof SlugTakenError) {
      return next(new ConflictError("Slug already exists! Please use a different slug."));
    }
    if (error instanceof ImageAlreadyUsedError) {
      return next(new ConflictError("An image is already used by another product."));
    }
    return next(error);
  }
};

// get logged in seller products
export const getShopProducts = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const shopId = requireShopId(req);
    const products = await listShopProducts(shopId);
    return res.status(200).json({ success: true, products: products.map(toApiProduct) });
  } catch (error) {
    return next(error);
  }
};

// delete product (soft delete with a restore window)
export const deleteProduct = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const shopId = requireShopId(req);
    const productId = requireId(req.params.productId, "Product not found!");

    const result = await softDeleteShopProduct(
      productId,
      shopId,
      new Date(Date.now() + PRODUCT_DELETION_GRACE_MS),
    );
    if (result.status === "not_found") throw new NotFoundError("Product not found!");
    if (result.status === "already_deleted") {
      throw new ValidationError("Product is already deleted!");
    }

    return res.status(200).json({
      success: true,
      message:
        "Product is scheduled for deletion in 24 hours. You can restore it within this period if you change your mind.",
      deletedProduct: result.purgeAfter,
    });
  } catch (error) {
    return next(error);
  }
};

// restore deleted product
export const restoreProduct = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const shopId = requireShopId(req);
    const productId = requireId(req.params.productId, "Product not found!");

    const result = await restoreShopProduct(productId, shopId);
    if (result === "not_found") throw new NotFoundError("Product not found!");
    if (result === "not_deleted") {
      throw new ValidationError("Product is not in deleted state!");
    }

    return res
      .status(200)
      .json({ success: true, message: "Product restored successfully." });
  } catch (error) {
    return next(error);
  }
};

// get seller stripe information
export const getStripeAccount = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const seller = requireSeller(req);

    if (!seller.stripeAccountId) {
      return res.status(200).json({
        success: true,
        connected: false,
        message: "Stripe account not linked.",
      });
    }

    const stripeAccount = await stripe.accounts.retrieve(seller.stripeAccountId);

    return res.status(200).json({
      success: true,
      connected: true,
      stripeId: seller.stripeAccountId,
      chargesEnabled: stripeAccount.charges_enabled,
      payoutsEnabled: stripeAccount.payouts_enabled,
      detailsSubmitted: stripeAccount.details_submitted,
    });
  } catch (error) {
    return next(error);
  }
};

// get all products
export const getAllProducts = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const { page, limit, skip } = parsePagination(req.query);
    const type =
      typeof req.query.type === "string" ? req.query.type.toLowerCase() : "";
    const order = type === "latest" ? "latest" : "top_sales";

    const [products, total, top10Products] = await Promise.all([
      listLiveProducts({ order, limit, offset: skip }),
      countLiveProducts(),
      listLiveProducts({ order: "top_sales", limit: 10, offset: 0 }),
    ]);

    res.set("Cache-Control", "no-store");

    return res.status(200).json({
      products: products.map(toApiProduct),
      top10By: type === "latest" ? "latest" : "topSales",
      top10Products: top10Products.map(toApiProduct),
      total,
      currentPage: page,
      totalPages: Math.ceil(total / limit),
    });
  } catch (error) {
    return next(error);
  }
};

/** Storefront listing with filters, sorting and pagination. */
export const browseProducts = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { filters, page } = parseBrowseQuery(req.query);
    const { items, total } = await browseLiveProducts(filters);
    return res.status(200).json({
      products: items.map(toApiProduct),
      total,
      currentPage: page,
      totalPages: Math.ceil(total / filters.limit),
    });
  } catch (error) {
    return next(error);
  }
};

/** The colours, sizes and price range the storefront can filter by. */
export const getProductFilters = async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const facets = await getBrowseFacets(DEFAULT_CURRENCY);
    return res.status(200).json({
      colors: facets.colors,
      sizes: facets.sizes,
      currency: DEFAULT_CURRENCY,
      maxPrice: fromMinorUnits(facets.maxPriceMinor, DEFAULT_CURRENCY),
    });
  } catch (error) {
    return next(error);
  }
};

// search products by title or tag
export const searchProducts = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const query =
      typeof req.query.q === "string"
        ? req.query.q.trim().slice(0, MAX_SEARCH_QUERY_LENGTH)
        : "";
    if (!query) {
      return res.status(200).json({ success: true, products: [] });
    }

    const results = await searchLiveProducts(query, MAX_SEARCH_RESULTS);
    return res
      .status(200)
      .json({ success: true, products: results.map(toApiSearchResult) });
  } catch (error) {
    return next(error);
  }
};

// get product details
export const getProductDetails = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const product = await findLiveProductBySlug(String(req.params.slug));
    if (!product) {
      throw new NotFoundError("Product not found!");
    }

    const apiProduct = toApiProduct(product);
    return res.status(200).json({
      success: true,
      product: {
        ...apiProduct,
        // Sanitized on write; sanitized again here for older records.
        detailed_description: sanitizeRichText(apiProduct.detailed_description),
      },
    });
  } catch (error) {
    return next(error);
  }
};
