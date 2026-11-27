import {
  AuthError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "@packages/error-handler";
import imagekit from "@packages/libs/imagekit";
import { prisma } from "@packages/libs/prisma";
import redis from "@packages/libs/redis";
import type { AuthenticatedSeller } from "@packages/middleware/types";
import { Request, Response, NextFunction } from "express";
import { Prisma } from "generated/prisma/client";
import Stripe from "stripe";
import {
  parseDiscountCodeInput,
  parseImageDataUrl,
  parsePagination,
  parseProductInput,
} from "../utils/product.validation";
import { sanitizeRichText } from "../utils/sanitize";

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!, {
  apiVersion: "2026-02-25.clover",
});

const PRODUCT_DELETION_GRACE_MS = 24 * 60 * 60 * 1000;
const UNATTACHED_UPLOAD_TTL_SECONDS = 24 * 60 * 60;

/** Products visible to buyers. */
const publicProductFilter: Prisma.productsWhereInput = {
  isDeleted: false,
  status: "Active",
};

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

const isObjectId = (value: unknown): value is string =>
  typeof value === "string" && /^[a-f0-9]{24}$/i.test(value);

// get product categories
export const getCategories = async (
  _req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const config = await prisma.site_config.findFirst();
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

// Create discount codes
export const createDiscountCodes = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const seller = requireSeller(req);
    const input = parseDiscountCodeInput(req.body);

    const existing = await prisma.discount_codes.findUnique({
      where: { discountCode: input.discountCode },
    });
    if (existing) {
      throw new ValidationError(
        "Discount code already available please use a different code!",
      );
    }

    const discount_code = await prisma.discount_codes.create({
      data: { ...input, sellerId: seller.id },
    });

    res.status(201).json({ success: true, discount_code });
  } catch (error) {
    return next(error);
  }
};

// get discount codes
export const getDiscountCodes = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const seller = requireSeller(req);
    const discount_codes = await prisma.discount_codes.findMany({
      where: { sellerId: seller.id },
      orderBy: { createdAt: "desc" },
    });

    res.status(200).json({ success: true, discount_codes });
  } catch (error) {
    return next(error);
  }
};

// delete discount code
export const deleteDiscountCode = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const seller = requireSeller(req);
    const { id } = req.params;
    if (!isObjectId(id)) throw new NotFoundError("Discount code not found!");

    const discountCode = await prisma.discount_codes.findUnique({
      where: { id },
      select: { id: true, sellerId: true },
    });

    if (!discountCode) {
      throw new NotFoundError("Discount code not found!");
    }
    if (discountCode.sellerId !== seller.id) {
      throw new ForbiddenError("You can only delete your own discount codes.");
    }

    await prisma.discount_codes.delete({ where: { id } });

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

    res.status(201).json({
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

    const attached = await prisma.images.findFirst({
      where: { file_id: fileId },
      select: { id: true, products: { select: { shopId: true } } },
    });

    if (attached) {
      if (!attached.products || attached.products.shopId !== seller.shop?.id) {
        throw new ForbiddenError("You can only delete your own images.");
      }
    } else {
      const uploader = await redis.get(uploadOwnerKey(fileId));
      if (uploader !== seller.id) {
        throw new ForbiddenError("You can only delete your own images.");
      }
    }

    await imagekit.deleteFile(fileId);
    if (attached) {
      await prisma.images.delete({ where: { id: attached.id } });
    }
    await redis.del(uploadOwnerKey(fileId));

    res.status(200).json({ success: true });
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

    const slugTaken = await prisma.products.findUnique({
      where: { slug: input.slug },
      select: { id: true },
    });
    if (slugTaken) {
      throw new ValidationError(
        "Slug already exists! Please use a different slug.",
      );
    }

    const validCodeIds = input.discountCodeIds.filter(isObjectId);
    const ownedCodes = validCodeIds.length
      ? await prisma.discount_codes.findMany({
          where: { id: { in: validCodeIds }, sellerId: seller.id },
          select: { id: true },
        })
      : [];
    if (ownedCodes.length !== input.discountCodeIds.length) {
      throw new ValidationError("One or more discount codes are invalid.");
    }

    const newProduct = await prisma.products.create({
      data: {
        title: input.title,
        short_description: input.short_description,
        detailed_description: input.detailed_description,
        warranty: input.warranty,
        slug: input.slug,
        shopId,
        tags: input.tags,
        cashOnDelivery: input.cashOnDelivery,
        brand: input.brand,
        video_url: input.video_url,
        category: input.category,
        subCategory: input.subCategory,
        colors: input.colors,
        sizes: input.sizes,
        discount_codes: ownedCodes.map((code) => code.id),
        stock: input.stock,
        sale_price: input.sale_price,
        regular_price: input.regular_price,
        totalSales: 0,
        status: input.status,
        custom_properties: input.custom_properties as unknown as Prisma.InputJsonValue,
        custom_specifications:
          input.custom_specifications as unknown as Prisma.InputJsonValue,
        images: {
          create: input.images.map((img) => ({
            file_id: img.fileId,
            url: img.file_url,
          })),
        },
      },
      include: { images: true },
    });

    await Promise.all(
      input.images.map((img) => redis.del(uploadOwnerKey(img.fileId))),
    );

    res.status(201).json({ success: true, newProduct });
  } catch (error) {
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
    const products = await prisma.products.findMany({
      where: { shopId },
      include: { images: true },
      orderBy: { createdAt: "desc" },
    });
    res.status(200).json({ success: true, products });
  } catch (error) {
    return next(error);
  }
};

const findOwnedProduct = async (req: Request) => {
  const shopId = requireShopId(req);
  const { productId } = req.params;
  if (!isObjectId(productId)) throw new NotFoundError("Product not found!");

  const product = await prisma.products.findUnique({
    where: { id: productId },
    select: { id: true, shopId: true, isDeleted: true },
  });

  if (!product) {
    throw new NotFoundError("Product not found!");
  }
  if (product.shopId !== shopId) {
    throw new ForbiddenError("You can only manage your own products.");
  }
  return product;
};

// delete product (soft delete with a restore window)
export const deleteProduct = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const product = await findOwnedProduct(req);
    if (product.isDeleted) {
      throw new ValidationError("Product is already deleted!");
    }

    const deletedProduct = await prisma.products.update({
      where: { id: product.id },
      data: {
        isDeleted: true,
        deletedAt: new Date(Date.now() + PRODUCT_DELETION_GRACE_MS),
      },
    });

    return res.status(200).json({
      success: true,
      message:
        "Product is scheduled for deletion in 24 hours. You can restore it within this period if you change your mind.",
      deletedProduct: deletedProduct.deletedAt,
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
    const product = await findOwnedProduct(req);
    if (!product.isDeleted) {
      throw new ValidationError("Product is not in deleted state!");
    }

    await prisma.products.update({
      where: { id: product.id },
      data: { isDeleted: false, deletedAt: null },
    });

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

    const orderBy: Prisma.productsOrderByWithRelationInput =
      type === "latest" ? { createdAt: "desc" } : { totalSales: "desc" };

    const [products, total, top10Products] = await Promise.all([
      prisma.products.findMany({
        skip,
        take: limit,
        include: { images: true, Shop: true },
        where: publicProductFilter,
        orderBy,
      }),
      prisma.products.count({ where: publicProductFilter }),
      prisma.products.findMany({
        take: 10,
        where: publicProductFilter,
        orderBy: { totalSales: "desc" },
        include: { images: true, Shop: true },
      }),
    ]);

    res.set("Cache-Control", "no-store");

    res.status(200).json({
      products,
      top10By: type === "latest" ? "latest" : "topSales",
      top10Products,
      total,
      currentPage: page,
      totalPages: Math.ceil(total / limit),
    });
  } catch (error) {
    return next(error);
  }
};

const MAX_SEARCH_RESULTS = 10;
const MAX_SEARCH_QUERY_LENGTH = 100;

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

    const products = await prisma.products.findMany({
      where: {
        ...publicProductFilter,
        OR: [
          { title: { contains: query, mode: "insensitive" } },
          { tags: { has: query.toLowerCase() } },
        ],
      },
      select: { id: true, title: true, slug: true, sale_price: true },
      take: MAX_SEARCH_RESULTS,
      orderBy: { totalSales: "desc" },
    });

    return res.status(200).json({ success: true, products });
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
    const { slug } = req.params;
    const product = await prisma.products.findFirst({
      where: { slug, ...publicProductFilter },
      include: { images: true, Shop: true },
    });

    if (!product) {
      throw new NotFoundError("Product not found!");
    }

    res.status(200).json({
      success: true,
      product: {
        ...product,
        detailed_description: sanitizeRichText(product.detailed_description),
      },
    });
  } catch (error) {
    return next(error);
  }
};
