import {
  AuthError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ServiceUnavailableError,
  ValidationError,
} from "@packages/error-handler";
import { deleteImage, ImageStorageError, uploadImage } from "@packages/libs/imagekit";
import redis from "@packages/libs/redis";
import {
  createDiscountCode,
  deleteSellerDiscountCode,
  DiscountCodeLimitError,
  DiscountCodeTakenError,
  filterSellerDiscountCodeIds,
  MAX_DISCOUNT_CODES_PER_SELLER,
  listDiscountCodesForSeller,
} from "@packages/db/repositories/discount-codes";
import {
  browseLiveProducts,
  countLiveProducts,
  createProduct as insertProduct,
  deleteShopProductImage,
  findImageAttachment,
  findLiveProductBySlug,
  findShopProductDetails,
  getBrowseFacets,
  ImageAlreadyUsedError,
  listLiveProducts,
  listShopProducts,
  restoreShopProduct,
  searchLiveProducts,
  SlugTakenError,
  ProductChangedError,
  softDeleteShopProduct,
  updateShopProduct,
} from "@packages/db/repositories/products";
import { CategoryNotListedError, getCategoryLists } from "@packages/db/repositories/categories";
import type { AuthenticatedSeller } from "@packages/middleware/types";
import { isUuid } from "@packages/utils/ids";
import { Request, Response, NextFunction } from "express";
import { DEFAULT_CURRENCY, fromMinorUnits } from "@packages/utils/money";
import {
  parseBrowseQuery,
  parseDiscountCodeInput,
  parseImageDataUrl,
  parsePagination,
  parseProductInput,
  ProductInput,
} from "../utils/product.validation";
import { sanitizeRichText } from "@packages/utils/sanitize";
import {
  toApiDiscountCode,
  toApiProduct,
  toApiSearchResult,
} from "../utils/serializers";

const PRODUCT_DELETION_GRACE_MS = 24 * 60 * 60 * 1000;
const UNATTACHED_UPLOAD_TTL_SECONDS = 24 * 60 * 60;
const MAX_SEARCH_RESULTS = 10;
const MAX_SEARCH_QUERY_LENGTH = 100;

const requireSeller = (req: Request): AuthenticatedSeller => {
  if (!req.seller) throw new AuthError();
  return req.seller;
};

/** The seller's shop id, for reading; also allowed while the shop is closed. */
const requireOwnShopId = (req: Request): string => {
  const seller = requireSeller(req);
  if (!seller.shop) {
    throw new ForbiddenError("Please create your shop first.");
  }
  return seller.shop.id;
};

/** The seller's shop id, for changes; refused while the shop is closed. */
const requireShopId = (req: Request): string => {
  const shopId = requireOwnShopId(req);
  if (req.seller?.shop?.closedAt) {
    throw new ForbiddenError("Your shop is closed. Restore it in Settings to make changes.");
  }
  return shopId;
};

const uploadOwnerKey = (fileId: string) => `product_upload:${fileId}`;

/**
 * An upload not yet attached to a product: who uploaded it, and where it is
 * served. `url` is null for uploads recorded before the address was kept
 * (the value was just the seller's id): those can still be deleted, but must
 * be uploaded again to go on a product.
 */
type PendingUpload = { sellerId: string; url: string | null };

const readPendingUpload = async (fileId: string): Promise<PendingUpload | null> => {
  const raw = await redis.get(uploadOwnerKey(fileId));
  if (!raw) return null;
  if (!raw.startsWith("{")) return { sellerId: raw, url: null };
  try {
    const value = JSON.parse(raw) as Partial<PendingUpload>;
    if (typeof value.sellerId === "string" && typeof value.url === "string") {
      return { sellerId: value.sellerId, url: value.url };
    }
  } catch {
    // Not ours: treat as unknown.
  }
  return null;
};

/** The same stored file; a query (ImageKit transformations) may differ. */
const sameStoredFile = (given: string, stored: string) => {
  try {
    const a = new URL(given);
    const b = new URL(stored);
    return a.origin === b.origin && a.pathname === b.pathname;
  } catch {
    return false;
  }
};

/** Image storage failures: logged in full, shown to the seller in plain words. */
const imageStorageFailed = (error: unknown, action: string) => {
  if (!(error instanceof ImageStorageError)) return error;
  console.error(`Product image ${action} failed:`, error.message);
  if (action === "upload" && error.fileRejected) {
    return new ValidationError("This image could not be used. Please choose another PNG, JPEG, WebP or GIF image.");
  }
  return new ServiceUnavailableError(`The image could not be ${action === "upload" ? "uploaded" : "deleted"} right now. Please try again.`);
};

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
    const lists = await getCategoryLists();
    return res.status(200).json({
      categories: lists.categories,
      subCategories: lists.subCategories,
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
    if (error instanceof DiscountCodeLimitError) {
      return next(
        new ValidationError(`You can have at most ${MAX_DISCOUNT_CODES_PER_SELLER} discount codes. Delete one to add another.`),
      );
    }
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

    let response;
    try {
      response = await uploadImage({ base64, fileName: `product-${Date.now()}.${extension}`, folder: "/products" });
    } catch (error) {
      throw imageStorageFailed(error, "upload");
    }

    // Remember who uploaded the file so only they can delete it before it
    // is attached to a product.
    const pending: PendingUpload = { sellerId: seller.id, url: response.url };
    await redis.set(
      uploadOwnerKey(response.fileId),
      JSON.stringify(pending),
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
    } else if ((await readPendingUpload(fileId))?.sellerId !== seller.id) {
      throw new ForbiddenError("You can only delete your own images.");
    }

    try {
      await deleteImage(fileId);
    } catch (error) {
      throw imageStorageFailed(error, "delete");
    }
    if (attachment && seller.shop) {
      await deleteShopProductImage(fileId, seller.shop.id);
    }
    await redis.del(uploadOwnerKey(fileId));

    return res.status(200).json({ success: true });
  } catch (error) {
    return next(error);
  }
};

/**
 * A product may only use images its seller uploaded (and not yet used), at
 * the address the upload returned, or images it already has (`attached`,
 * by file id), at their own address; and only the seller's discount codes.
 * So a product never points at someone else's file.
 */
const requireOwnImagesAndCodes = async (
  sellerId: string,
  input: ProductInput,
  attached: Map<string, string> = new Map(),
) => {
  const owned = await Promise.all(
    input.images.map(async (image) => {
      const attachedUrl = attached.get(image.fileId);
      if (attachedUrl !== undefined) return sameStoredFile(image.url, attachedUrl);
      const upload = await readPendingUpload(image.fileId);
      return upload?.sellerId === sellerId && upload.url !== null && sameStoredFile(image.url, upload.url);
    }),
  );
  if (!owned.every(Boolean)) {
    throw new ValidationError("Please upload the product images again: one of them is no longer available.");
  }

  const ownedCodeIds = await filterSellerDiscountCodeIds(sellerId, input.discountCodeIds);
  if (ownedCodeIds.length !== input.discountCodeIds.length) {
    throw new ValidationError("One or more discount codes are invalid.");
  }
};

/** A product save failed on a rule the seller can fix: say which. */
const productSaveError = (error: unknown) => {
  if (error instanceof SlugTakenError) {
    return new ConflictError("Slug already exists! Please use a different slug.");
  }
  if (error instanceof ImageAlreadyUsedError) {
    return new ConflictError("An image is already used by another product.");
  }
  if (error instanceof CategoryNotListedError) {
    return new ValidationError(error.message);
  }
  return error;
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
    await requireOwnImagesAndCodes(seller.id, input);

    const product = await insertProduct({ ...input, shopId });

    await Promise.all(
      input.images.map((image) => redis.del(uploadOwnerKey(image.fileId))),
    );

    return res.status(201).json({ success: true, newProduct: toApiProduct(product) });
  } catch (error) {
    return next(productSaveError(error));
  }
};

// one of the seller's own products (drafts too), for editing
export const getOwnProduct = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const shopId = requireOwnShopId(req);
    const productId = requireId(req.params.productId, "Product not found.");
    const product = await findShopProductDetails(shopId, productId);
    if (!product) throw new NotFoundError("Product not found.");
    return res.status(200).json({ success: true, product: toApiProduct(product) });
  } catch (error) {
    return next(error);
  }
};

// edit one of the seller's own products
export const updateProduct = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const seller = requireSeller(req);
    const shopId = requireShopId(req);
    const productId = requireId(req.params.productId, "Product not found.");
    const current = await findShopProductDetails(shopId, productId);
    if (!current) throw new NotFoundError("Product not found.");

    const expectedStock = Number(req.body.expected_stock);
    if (!Number.isInteger(expectedStock) || expectedStock < 0) {
      throw new ValidationError("expected_stock is required: the stock shown when editing began.");
    }
    // Prices stay in the product's currency (its offers are priced in it), and
    // the slug stays: orders and shared links point at it.
    const input = parseProductInput({ ...req.body, currency: current.currency, slug: current.slug });
    const attached = new Map(current.images.map((image) => [image.fileId, image.url]));
    await requireOwnImagesAndCodes(seller.id, input, attached);

    const { slug: _slug, currency: _currency, ...fields } = input;
    const result = await updateShopProduct({
      ...fields,
      shopId,
      productId,
      expectedStock,
      keptFileIds: input.images.map((image) => image.fileId).filter((fileId) => attached.has(fileId)),
    });
    if (result.status === "not_found") throw new NotFoundError("Product not found.");
    if (result.status === "stock_changed") {
      throw new ConflictError(
        `The stock changed to ${result.stock} while you were editing (an order or another change). Check it and save again.`,
        { code: "stock_changed", stock: result.stock },
      );
    }
    if (result.status === "below_offer") {
      throw new ValidationError(
        `An offer sells this product at ${new Intl.NumberFormat("en-NG", { style: "currency", currency: current.currency }).format(
          fromMinorUnits(result.offerPriceMinor, current.currency),
        )}: the sale price must stay above it.`,
      );
    }

    // New images are now attached; files no longer used are deleted (not fatal: only storage is left over).
    await Promise.all(input.images.map((image) => redis.del(uploadOwnerKey(image.fileId))));
    const deletions = await Promise.allSettled(result.removedFileIds.map((fileId) => deleteImage(fileId)));
    deletions.forEach((outcome, i) => {
      if (outcome.status === "rejected") {
        console.error(`Could not delete removed product image ${result.removedFileIds[i]}:`, outcome.reason);
      }
    });

    return res.status(200).json({ success: true, product: toApiProduct(result.product) });
  } catch (error) {
    if (error instanceof ProductChangedError) {
      return next(new ConflictError("This product was changed in another window while you were editing. Reload it and try again."));
    }
    return next(productSaveError(error));
  }
};

// get logged in seller products
export const getShopProducts = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const shopId = requireOwnShopId(req);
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
