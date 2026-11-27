import { create } from "zustand";
import { persist } from "zustand/middleware";
import { trackEvent, TrackedAction, TrackingLocation } from "../utils/trackEvent";

type Product = {
  id: string;
  title: string;
  price: number;
  image: string;
  quantity?: number;
  shopId: string;
};

type TrackingUser = { id?: string } | null | undefined;

type Store = {
  cart: Product[];
  wishlist: Product[];
  addToCart: (
    product: Product,
    user: TrackingUser,
    location: TrackingLocation,
    deviceInfo: string,
  ) => void;
  removeFromCart: (
    id: string,
    user: TrackingUser,
    location: TrackingLocation,
    deviceInfo: string,
  ) => void;
  addToWishlist: (
    product: Product,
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

export const useStore = create<Store>()(
  persist(
    (set, get) => ({
      cart: [],
      wishlist: [],

      addToCart: (product, user, location, deviceInfo) => {
        set((state) => {
          const existingProduct = state.cart.find(
            (item) => item.id === product.id,
          );
          if (existingProduct) {
            return {
              cart: state.cart.map((item) =>
                item.id === product.id
                  ? { ...item, quantity: (item.quantity ?? 1) + 1 }
                  : item,
              ),
            };
          }
          return { cart: [...state.cart, { ...product, quantity: 1 }] };
        });

        track("add_to_cart", product.id, user, location, deviceInfo);
      },

      removeFromCart: (id, user, location, deviceInfo) => {
        const removedProduct = get().cart.find((item) => item.id === id);
        set((state) => ({ cart: state.cart.filter((item) => item.id !== id) }));

        if (removedProduct) {
          track("remove_from_cart", removedProduct.id, user, location, deviceInfo);
        }
      },

      addToWishlist: (product, user, location, deviceInfo) => {
        const alreadyListed = get().wishlist.some((item) => item.id === product.id);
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
    },
  ),
);
