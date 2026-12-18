import { NextFunction, Request, Response } from "express";
import { deleteImage, ImageStorageError, uploadImage } from "@packages/libs/imagekit";
import {
  AuthError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ServiceUnavailableError,
  ValidationError,
} from "@packages/error-handler";
import { findShopForOwner } from "@packages/db/repositories/shop-directory";
import {
  closeShop,
  findShopSettings,
  restoreShop,
  setLowStockThreshold,
  setShopImage,
  updateShopProfile,
} from "@packages/db/repositories/shops";
import { parseImageDataUrl } from "../utils/product.validation";
import { parseShopImageKind, parseShopProfileInput } from "../utils/shop-profile.validation";
import { toApiShop } from "./shop.controller";

/** The signed-in seller's own shop id; the shop always comes from the session. */
const requireOwnShopId = (req: Request): string => {
  if (!req.seller) throw new AuthError();
  if (!req.seller.shop) throw new ForbiddenError("Please create your shop first.");
  return req.seller.shop.id;
};

/** Restore window after a seller deletes their shop. */
export const SHOP_RESTORE_DAYS = 30;
const MAX_LOW_STOCK_THRESHOLD = 100_000;

/** Like requireOwnShopId, but refuses changes while the shop is closed. */
const requireOpenOwnShopId = (req: Request): string => {
  const shopId = requireOwnShopId(req);
  if (req.seller?.shop?.closedAt) {
    throw new ForbiddenError("Your shop is closed. Restore it in Settings to make changes.");
  }
  return shopId;
};

/** The shop as buyers see it, plus the owner-only settings and closing state. */
const loadShop = async (shopId: string) => {
  const [shop, settings] = await Promise.all([findShopForOwner(shopId), findShopSettings(shopId)]);
  if (!shop || !settings) throw new NotFoundError("Shop not found.");
  return { ...toApiShop(shop), ...settings };
};

// the seller's own shop, as buyers see it
export const getOwnShop = async (req: Request, res: Response, next: NextFunction) => {
  try {
    return res.status(200).json({ success: true, shop: await loadShop(requireOwnShopId(req)) });
  } catch (error) {
    return next(error);
  }
};

// edit shop profile
export const updateOwnShop = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const shopId = requireOpenOwnShopId(req);
    const input = parseShopProfileInput(req.body);
    if (!(await updateShopProfile(shopId, input))) throw new NotFoundError("Shop not found.");
    return res.status(200).json({ success: true, shop: await loadShop(shopId) });
  } catch (error) {
    return next(error);
  }
};

const deleteStoredImage = async (fileId: string, reason: string) => {
  try {
    await deleteImage(fileId);
  } catch (error) {
    // Not fatal for the seller; the file is only left unused in storage.
    console.error(`Could not delete ${reason} image ${fileId}:`, error);
  }
};

// upload a new avatar or cover image
export const uploadOwnShopImage = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const shopId = requireOpenOwnShopId(req);
    const kind = parseShopImageKind(req.params.kind);
    const { base64, extension } = parseImageDataUrl(req.body.image);

    let uploaded;
    try {
      uploaded = await uploadImage({ base64, fileName: `shop-${kind}-${Date.now()}.${extension}`, folder: "/shops" });
    } catch (error) {
      if (!(error instanceof ImageStorageError)) throw error;
      console.error("Shop image upload failed:", error.message);
      if (error.fileRejected) {
        throw new ValidationError("This image could not be used. Please choose another PNG, JPEG, WebP or GIF image.");
      }
      throw new ServiceUnavailableError("The image could not be uploaded right now. Please try again.");
    }

    let result;
    try {
      result = await setShopImage(shopId, kind, { url: uploaded.url, fileId: uploaded.fileId });
    } catch (error) {
      await deleteStoredImage(uploaded.fileId, "unsaved shop");
      throw error;
    }
    if (!result) {
      await deleteStoredImage(uploaded.fileId, "unsaved shop");
      throw new NotFoundError("Shop not found.");
    }
    if (result.previousFileId) await deleteStoredImage(result.previousFileId, "replaced shop");

    return res.status(200).json({ success: true, shop: await loadShop(shopId) });
  } catch (error) {
    return next(error);
  }
};

// settings: low-stock alert threshold
export const updateOwnShopSettings = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const shopId = requireOpenOwnShopId(req);
    const threshold = Number(req.body?.lowStockThreshold);
    if (!Number.isInteger(threshold) || threshold < 0 || threshold > MAX_LOW_STOCK_THRESHOLD) {
      throw new ValidationError(
        `The low-stock threshold must be a whole number from 0 to ${MAX_LOW_STOCK_THRESHOLD}.`,
      );
    }
    if (!(await setLowStockThreshold(shopId, threshold))) throw new NotFoundError("Shop not found.");
    return res.status(200).json({ success: true, shop: await loadShop(shopId) });
  } catch (error) {
    return next(error);
  }
};

// delete (close) the shop; it can be restored for SHOP_RESTORE_DAYS
export const closeOwnShop = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const shopId = requireOwnShopId(req);
    const confirmName = typeof req.body?.confirmName === "string" ? req.body.confirmName.trim() : "";
    if (confirmName !== req.seller?.shop?.name.trim()) {
      throw new ValidationError("Type your shop name exactly to confirm.");
    }
    const result = await closeShop(shopId, SHOP_RESTORE_DAYS);
    if (result.status === "not_found") throw new NotFoundError("Shop not found.");
    if (result.status === "already_closed") throw new ConflictError("Your shop is already closed.");
    if (result.status === "has_open_orders") {
      throw new ConflictError(
        "Finish or cancel your open orders before deleting your shop. Buyers are waiting on them.",
      );
    }
    return res.status(200).json({ success: true, shop: await loadShop(shopId) });
  } catch (error) {
    return next(error);
  }
};

// restore a closed shop within its restore window
export const restoreOwnShop = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const shopId = requireOwnShopId(req);
    const result = await restoreShop(shopId);
    if (result.status === "not_found") throw new NotFoundError("Shop not found.");
    if (result.status === "not_closed") throw new ConflictError("Your shop is open.");
    if (result.status === "window_passed") {
      throw new ConflictError("The restore period has ended, so this shop can no longer be restored.");
    }
    return res.status(200).json({ success: true, shop: await loadShop(shopId) });
  } catch (error) {
    return next(error);
  }
};
