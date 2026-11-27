"use client";

import { useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { mergeGuestCart } from "apps/user-ui/src/api/commerce";
import { CART_QUERY_KEY } from "apps/user-ui/src/hooks/useCart";
import useUser from "apps/user-ui/src/hooks/useUser";
import { useStore } from "apps/user-ui/src/store";

/**
 * Moves the cart a shopper built before signing in into their account cart,
 * once, as soon as they are signed in. The browser copy is cleared only after
 * the server accepted it.
 */
const CartSync = () => {
  const { user } = useUser();
  const queryClient = useQueryClient();
  const guestLines = useStore((state) => state.cart);
  const clearGuestCart = useStore((state) => state.clearGuestCart);
  const merging = useRef(false);

  useEffect(() => {
    if (!user?.id || guestLines.length === 0 || merging.current) return;
    merging.current = true;

    mergeGuestCart(
      guestLines.map((line) => ({
        productId: line.productId,
        quantity: line.quantity,
        selectedOptions: line.selectedOptions,
      })),
    )
      .then((cart) => {
        queryClient.setQueryData(CART_QUERY_KEY, cart);
        clearGuestCart();
      })
      .catch((error: unknown) => {
        console.error("Could not move your saved cart to your account:", error);
      })
      .finally(() => {
        merging.current = false;
      });
  }, [user?.id, guestLines, clearGuestCart, queryClient]);

  return null;
};

export default CartSync;
