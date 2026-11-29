import { NextFunction, Request, Response } from "express";
import {
  AuthError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from "@packages/error-handler";
import {
  listProductsForAdmin,
  ModerationFilter,
  setProductTakedown,
} from "@packages/db/repositories/admin-products";
import { Actor } from "@packages/db/repositories/admins";
import {
  CategoryChangeError,
  createCategory,
  deleteCategory,
  listCategoriesForAdmin,
  listUnlistedCategoryPairs,
  moveCategoryProducts,
  renameCategory,
} from "@packages/db/repositories/categories";
import { parsePage, parseReason } from "@packages/utils/admin-input";
import { isUuid } from "@packages/utils/ids";
import { fromMinorUnits } from "@packages/utils/money";

const PAGE_SIZE = 25;
const FILTERS: ModerationFilter[] = ["live", "hidden", "taken_down"];

/** The acting admin always comes from the session. */
const actorOf = (req: Request): Actor => {
  if (!req.admin) throw new AuthError();
  return { id: req.admin.id, email: req.admin.email };
};

const productId = (req: Request) => {
  if (!isUuid(req.params.id)) throw new NotFoundError("Product not found.");
  return req.params.id;
};

const wrap =
  (handler: (req: Request, res: Response) => Promise<unknown>) =>
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      await handler(req, res);
    } catch (error) {
      next(error);
    }
  };

/** GET /admin/products?filter=&q=&page= */
export const getProductsForAdmin = wrap(async (req, res) => {
  actorOf(req);
  const filter = typeof req.query.filter === "string" && req.query.filter ? req.query.filter : undefined;
  if (filter && !FILTERS.includes(filter as ModerationFilter)) {
    throw new ValidationError(`filter must be one of: ${FILTERS.join(", ")}`);
  }
  const search = typeof req.query.q === "string" ? req.query.q.trim() : "";
  if (search.length > 100) throw new ValidationError("Search with up to 100 characters.");
  const page = parsePage(req.query.page);

  const rows = await listProductsForAdmin({
    filter: filter as ModerationFilter | undefined,
    search: search || undefined,
    limit: PAGE_SIZE + 1,
    offset: (page - 1) * PAGE_SIZE,
  });
  res.status(200).json({
    success: true,
    products: rows.slice(0, PAGE_SIZE).map(({ salePriceMinor, ...product }) => ({
      ...product,
      price: fromMinorUnits(salePriceMinor, product.currency),
    })),
    page,
    hasMore: rows.length > PAGE_SIZE,
  });
});

/** POST /admin/products/:id/take-down { reason } */
export const postTakeDownProduct = wrap(async (req, res) => {
  const reason = parseReason(req.body?.reason);
  if (!reason) throw new ValidationError("Give a reason the seller will read (5 to 500 characters).");
  const result = await setProductTakedown(productId(req), actorOf(req), { takeDown: reason });
  if (result === "not_found") throw new NotFoundError("Product not found.");
  if (result === "unchanged") throw new ConflictError("This product is already taken down.");
  res.status(200).json({ success: true });
});

/** POST /admin/products/:id/restore */
export const postRestoreProduct = wrap(async (req, res) => {
  const result = await setProductTakedown(productId(req), actorOf(req), { restore: true });
  if (result === "not_found") throw new NotFoundError("Product not found.");
  if (result === "unchanged") throw new ConflictError("This product is not taken down.");
  res.status(200).json({ success: true });
});

// ------------------------------------------------------------- categories

/** A category name: single spaces, 1 to 60 characters, no control characters. */
export const parseCategoryName = (value: unknown): string => {
  const name = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  // eslint-disable-next-line no-control-regex
  if (!name || name.length > 60 || /[\u0000-\u001f\u007f]/.test(name)) {
    throw new ValidationError("Give the category a name of up to 60 characters.");
  }
  return name;
};

const categoryId = (req: Request) => {
  if (!isUuid(req.params.id)) throw new NotFoundError("Category not found.");
  return req.params.id;
};

/** Turns a refused category change into the matching HTTP error. */
const categoryError = (error: unknown) => {
  if (!(error instanceof CategoryChangeError)) return error;
  switch (error.code) {
    case "not_found":
      return new NotFoundError("Category not found.");
    case "duplicate_name":
      return new ConflictError("A category with this name already exists here.");
    case "invalid_parent":
      return new ValidationError("Subcategories can only be added to a top-level category.");
    case "has_subcategories":
      return new ConflictError("Delete or move its subcategories first.");
    case "in_use":
      return new ConflictError(
        `${error.productCount} ${error.productCount === 1 ? "product uses" : "products use"} this category. Move them first.`,
      );
  }
};

const wrapCategory =
  (handler: (req: Request, res: Response) => Promise<unknown>) =>
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      await handler(req, res);
    } catch (error) {
      next(categoryError(error));
    }
  };

/** GET /admin/categories: the tree with usage, plus unlisted pairs from older data. */
export const getCategoriesForAdmin = wrapCategory(async (req, res) => {
  actorOf(req);
  const [categories, unlisted] = await Promise.all([listCategoriesForAdmin(), listUnlistedCategoryPairs()]);
  res.status(200).json({ success: true, categories, unlisted });
});

/** POST /admin/categories { name, parentId? } */
export const postCategory = wrapCategory(async (req, res) => {
  const name = parseCategoryName(req.body?.name);
  const parentId = req.body?.parentId ?? null;
  if (parentId !== null && !isUuid(parentId)) throw new ValidationError("Choose a valid parent category.");
  const id = await createCategory(actorOf(req), { name, parentId });
  res.status(201).json({ success: true, id });
});

/** PUT /admin/categories/:id { name } */
export const putCategory = wrapCategory(async (req, res) => {
  const name = parseCategoryName(req.body?.name);
  const productsUpdated = await renameCategory(actorOf(req), categoryId(req), name);
  res.status(200).json({ success: true, productsUpdated });
});

/** DELETE /admin/categories/:id */
export const removeCategory = wrapCategory(async (req, res) => {
  await deleteCategory(actorOf(req), categoryId(req));
  res.status(200).json({ success: true });
});

/** POST /admin/categories/move { category, subCategory, toSubcategoryId } */
export const postMoveCategoryProducts = wrapCategory(async (req, res) => {
  const category = typeof req.body?.category === "string" ? req.body.category : "";
  const subCategory = typeof req.body?.subCategory === "string" ? req.body.subCategory : "";
  if (!category || !subCategory || category.length > 200 || subCategory.length > 200) {
    throw new ValidationError("Choose the products' current category.");
  }
  if (!isUuid(req.body?.toSubcategoryId)) throw new ValidationError("Choose a subcategory to move them to.");
  const moved = await moveCategoryProducts(actorOf(req), { category, subCategory }, req.body.toSubcategoryId);
  res.status(200).json({ success: true, moved });
});
