import { NextFunction, Request, Response } from "express";
import imagekit from "@packages/libs/imagekit";
import { AuthError, ForbiddenError, NotFoundError } from "@packages/error-handler";
import { findShopForOwner } from "@packages/db/repositories/shop-directory";
import { setShopImage, updateShopProfile } from "@packages/db/repositories/shops";
import { parseImageDataUrl } from "../utils/product.validation";
import { parseShopImageKind, parseShopProfileInput } from "../utils/shop-profile.validation";
import { toApiShop } from "./shop.controller";

/** The signed-in seller's own shop id; the shop always comes from the session. */
const requireOwnShopId = (req: Request): string => {
  if (!req.seller) throw new AuthError();
  if (!req.seller.shop) throw new ForbiddenError("Please create your shop first.");
  return req.seller.shop.id;
};

const loadShop = async (shopId: string) => {
  const shop = await findShopForOwner(shopId);
  if (!shop) throw new NotFoundError("Shop not found.");
  return toApiShop(shop);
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
    const shopId = requireOwnShopId(req);
    const input = parseShopProfileInput(req.body);
    if (!(await updateShopProfile(shopId, input))) throw new NotFoundError("Shop not found.");
    return res.status(200).json({ success: true, shop: await loadShop(shopId) });
  } catch (error) {
    return next(error);
  }
};

const deleteStoredImage = async (fileId: string, reason: string) => {
  try {
    await imagekit.deleteFile(fileId);
  } catch (error) {
    // Not fatal for the seller; the file is only left unused in storage.
    console.error(`Could not delete ${reason} image ${fileId}:`, error);
  }
};

// upload a new avatar or cover image
export const uploadOwnShopImage = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const shopId = requireOwnShopId(req);
    const kind = parseShopImageKind(req.params.kind);
    const { base64, extension } = parseImageDataUrl(req.body.image);

    const uploaded = await imagekit.upload({
      file: base64,
      fileName: `shop-${kind}-${Date.now()}.${extension}`,
      folder: "/shops",
    });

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
