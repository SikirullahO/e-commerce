import express, { Router } from "express";
import { isUserAuthenticated } from "@packages/middleware/isAuthenticated";
import {
  addCartItem,
  mergeCart,
  removeCartItem,
  updateCartItem,
  viewCart,
} from "../controllers/cart.controller";

const router: Router = express.Router();

router.use("/cart", isUserAuthenticated);
router.get("/cart", viewCart);
router.post("/cart/items", addCartItem);
router.patch("/cart/items/:itemId", updateCartItem);
router.delete("/cart/items/:itemId", removeCartItem);
router.post("/cart/merge", mergeCart);

export default router;
