"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  addCartItem,
  Cart,
  CartItem,
  fetchCart,
  removeCartItem,
  updateCartItem,
} from "../api/commerce";
import { GuestCartLine, useStore } from "../store";
import { trackEvent } from "../utils/trackEvent";
import useDeviceTracking from "./useDeviceTracking";
import useLocationTracking from "./useLocationTracking";
import useUser from "./useUser";

export const CART_QUERY_KEY = ["cart"];

/** What a product page or card passes when adding to the cart. */
export interface AddableProduct {
  id: string;
  title: string;
  slug: string;
  sale_price: number;
  currency?: string;
  stock: number;
  shopId: string;
  images?: { url: string | null }[];
}

const guestLineToItem = (line: GuestCartLine): CartItem => ({
  id: line.productId,
  productId: line.productId,
  title: line.title,
  slug: line.slug,
  image: line.image,
  shopId: line.shopId,
  shopName: "",
  quantity: line.quantity,
  selectedOptions: line.selectedOptions,
  currency: line.currency,
  unitPrice: line.unitPrice,
  // Display only (computed in kobo); the server recomputes every amount at
  // checkout.
  lineTotal: (Math.round(line.unitPrice * 100) * line.quantity) / 100,
  stock: line.stock,
  problem: line.quantity > line.stock ? "insufficient_stock" : null,
});

/**
 * One cart API for the whole storefront. Signed-in shoppers use the
 * server cart (prices and stock are authoritative there); guests use a cart
 * kept in the browser, merged into their account when they sign in.
 */
const useCart = () => {
  const { user } = useUser();
  const signedIn = Boolean(user?.id);
  const queryClient = useQueryClient();
  const location = useLocationTracking();
  const device = useDeviceTracking();

  const guestLines = useStore((state) => state.cart);
  const addGuestCartItem = useStore((state) => state.addGuestCartItem);
  const setGuestCartQuantity = useStore((state) => state.setGuestCartQuantity);
  const removeGuestCartItem = useStore((state) => state.removeGuestCartItem);

  const serverCart = useQuery({
    queryKey: CART_QUERY_KEY,
    queryFn: fetchCart,
    enabled: signedIn,
    staleTime: 30_000,
  });

  const storeCart = (cart: Cart) =>
    queryClient.setQueryData(CART_QUERY_KEY, cart);

  const addMutation = useMutation({
    mutationFn: addCartItem,
    onSuccess: storeCart,
  });
  const updateMutation = useMutation({
    mutationFn: ({ id, quantity }: { id: string; quantity: number }) =>
      updateCartItem(id, quantity),
    onSuccess: storeCart,
  });
  const removeMutation = useMutation({
    mutationFn: removeCartItem,
    onSuccess: storeCart,
  });

  const items: CartItem[] = signedIn
    ? (serverCart.data?.items ?? [])
    : guestLines.map(guestLineToItem);

  const add = async (
    product: AddableProduct,
    quantity = 1,
    options: { color?: string | null; size?: string | null } = {},
  ) => {
    const selectedOptions = {
      color: options.color || null,
      size: options.size || null,
    };
    if (!signedIn) {
      addGuestCartItem({
        productId: product.id,
        title: product.title,
        slug: product.slug,
        image: product.images?.find((image) => image.url)?.url ?? null,
        unitPrice: product.sale_price,
        currency: product.currency ?? "NGN",
        shopId: product.shopId,
        stock: product.stock,
        quantity,
        selectedOptions,
      });
      return;
    }
    await addMutation.mutateAsync({
      productId: product.id,
      quantity,
      selectedOptions,
    });
    trackEvent({
      action: "add_to_cart",
      productId: product.id,
      location,
      device,
    });
  };

  /** `id` is the cart line id (signed in) or the product id (guest). */
  const setQuantity = async (id: string, quantity: number) => {
    if (!signedIn) {
      setGuestCartQuantity(id, quantity);
      return;
    }
    await updateMutation.mutateAsync({ id, quantity });
  };

  const remove = async (id: string) => {
    if (!signedIn) {
      removeGuestCartItem(id);
      return;
    }
    const productId = items.find((item) => item.id === id)?.productId;
    await removeMutation.mutateAsync(id);
    if (productId)
      trackEvent({ action: "remove_from_cart", productId, location, device });
  };

  return {
    signedIn,
    items,
    itemCount: items.reduce(
      (count, item) => count + (item.problem ? 0 : item.quantity),
      0,
    ),
    subtotals: signedIn ? (serverCart.data?.subtotals ?? []) : null,
    canCheckout: signedIn && Boolean(serverCart.data?.canCheckout),
    isLoading: signedIn && serverCart.isLoading,
    isUpdating:
      addMutation.isPending ||
      updateMutation.isPending ||
      removeMutation.isPending,
    contains: (productId: string) =>
      items.some((item) => item.productId === productId),
    add,
    setQuantity,
    remove,
  };
};

export default useCart;
