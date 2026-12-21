import { create } from "zustand";
import { persist } from "zustand/middleware";
import {
  trackEvent,
  TrackedAction,
  TrackingLocation,
} from "../utils/trackEvent";

/**
 * Browser-only state: the cart of a shopper who has not signed in (merged
 * into their account cart on sign-in, see CartSync) and the wishlist.
 */

export type GuestCartLine = {
  productId: string;
  title: string;
  slug: string;
  image: string | null;
  unitPrice: number;
  currency: string;
  shopId: string;
  stock: number;
  quantity: number;
  selectedOptions: { color: string | null; size: string | null };
};

type WishlistProduct = {
  id: string;
  title: string;
  shopId: string;
  [key: string]: unknown;
};

type TrackingUser = { id?: string } | null | undefined;

const MAX_LINE_QUANTITY = 99;

type Store = {
  cart: GuestCartLine[];
  wishlist: WishlistProduct[];
  addGuestCartItem: (line: GuestCartLine) => void;
  setGuestCartQuantity: (productId: string, quantity: number) => void;
  removeGuestCartItem: (productId: string) => void;
  clearGuestCart: () => void;
  addToWishlist: (
    product: WishlistProduct,
    user: TrackingUser,
    location: TrackingLocation,
    deviceInfo: string,
  ) => void;
  removeFromWishlist: (
    id: string,
    user: TrackingUser,
    location: TrackingLocation,
    deviceInfo: string,
  ) => void;
};

const track = (
  action: TrackedAction,
  productId: string,
  user: TrackingUser,
  location: TrackingLocation,
  deviceInfo: string,
) => {
  if (!user?.id) return;
  trackEvent({ action, productId, location, device: deviceInfo });
};

const clampQuantity = (quantity: number, stock: number) =>
  Math.max(1, Math.min(quantity, MAX_LINE_QUANTITY, Math.max(stock, 1)));

export const useStore = create<Store>()(
  persist(
    (set, get) => ({
      cart: [],
      wishlist: [],

      addGuestCartItem: (line) =>
        set((state) => {
          const existing = state.cart.find(
            (item) => item.productId === line.productId,
          );
          if (!existing) {
            return {
              cart: [
                ...state.cart,
                { ...line, quantity: clampQuantity(line.quantity, line.stock) },
              ],
            };
          }
          return {
            cart: state.cart.map((item) =>
              item.productId === line.productId
                ? {
                    ...line,
                    quantity: clampQuantity(
                      item.quantity + line.quantity,
                      line.stock,
                    ),
                  }
                : item,
            ),
          };
        }),

      setGuestCartQuantity: (productId, quantity) =>
        set((state) => ({
          cart: state.cart.map((item) =>
            item.productId === productId
              ? { ...item, quantity: clampQuantity(quantity, item.stock) }
              : item,
          ),
        })),

      removeGuestCartItem: (productId) =>
        set((state) => ({
          cart: state.cart.filter((item) => item.productId !== productId),
        })),

      clearGuestCart: () => set({ cart: [] }),

      addToWishlist: (product, user, location, deviceInfo) => {
        const alreadyListed = get().wishlist.some(
          (item) => item.id === product.id,
        );
        if (alreadyListed) return;

        set((state) => ({ wishlist: [...state.wishlist, product] }));
        track("add_to_wishlist", product.id, user, location, deviceInfo);
      },

      removeFromWishlist: (id, user, location, deviceInfo) => {
        const removedProduct = get().wishlist.find((item) => item.id === id);
        set((state) => ({
          wishlist: state.wishlist.filter((item) => item.id !== id),
        }));

        if (removedProduct) {
          track(
            "remove_from_wishlist",
            removedProduct.id,
            user,
            location,
            deviceInfo,
          );
        }
      },
    }),
    {
      name: "user-storage",
      // Version 2 changed the cart line shape; older saved carts are dropped
      // rather than shown with missing prices.
      version: 2,
      migrate: (persisted) => {
        const state = (persisted ?? {}) as Partial<Store>;
        return { ...state, cart: [] } as Store;
      },
    },
  ),
);
