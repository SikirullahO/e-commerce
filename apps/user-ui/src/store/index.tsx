import { create } from "zustand";
import { persist } from "zustand/middleware";
import { sendKafkaEvent } from "../actions/track-user";

type Product = {
  id: string;
  title: string;
  price: number;
  image: string;
  quantity?: number;
  shopId: string;
};

type Store = {
  cart: Product[];
  wishlist: Product[];
  addToCart: (
    product: Product,
    user: any,
    location: any,
    deviceInfo: any,
  ) => void;
  removeFromCart: (
    id: string,
    user: any,
    location: any,
    deviceInfo: any,
  ) => void;
  addToWishlist: (
    product: Product,
    user: any,
    location: any,
    deviceInfo: any,
  ) => void;
  removeFromWishlist: (
    id: string,
    user: any,
    location: any,
    deviceInfo: any,
  ) => void;
};

export const useStore = create<Store>()(
  persist(
    (set, get) => ({
      cart: [],
      wishlist: [],

      addToCart: (
        product: Product,
        user: any,
        location: any,
        deviceInfo: any,
      ) => {
        // Implementation for adding to cart
        set((state) => {
          const existingProduct = state.cart?.find(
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
          } else {
            return { cart: [...state.cart, { ...product, quantity: 1 }] };
          }
        });

        // send kafka event
        if (user?.id && location && deviceInfo) {
          sendKafkaEvent({
            userId: user?.id,
            productId: product?.id,
            shopId: product?.shopId,
            action: "add_to_cart",
            country: location?.country || "Unknown",
            city: location?.city || "Unknown",
            device: deviceInfo || "Unknown Device",
          });
        }
      },
      removeFromCart: (
        id: string,
        user: any,
        location: any,
        deviceInfo: any,
      ) => {
        // Implementation for removing from cart
        const removedProduct = get().cart.find((item) => item.id === id);
        if (removedProduct) {
          // Optionally, you can log the removed product details here for analytics
          console.log("Removed from cart:", removedProduct);
        }
        set((state) => {
          return { cart: state.cart?.filter((item) => item.id !== id) };
        });

        // send kafka event
        if (user?.id && location && deviceInfo && removedProduct) {
          sendKafkaEvent({
            userId: user?.id,
            productId: removedProduct?.id,
            shopId: removedProduct?.shopId,
            action: "remove_from_cart",
            country: location?.country || "Unknown",
            city: location?.city || "Unknown",
            device: deviceInfo || "Unknown Device",
          });
        }
      },
      addToWishlist: (
        product: Product,
        user: any,
        location: any,
        deviceInfo: any,
      ) => {
        // Implementation for adding to wishlist
        set((state) => {
          if (state.wishlist.find((item) => item.id === product.id)) {
            return state; // Product already in wishlist, no changes
          }
          return { wishlist: [...state.wishlist, product] };
        });

        if (user?.id && location && deviceInfo) {
          sendKafkaEvent({
            userId: user?.id,
            productId: product?.id,
            shopId: product?.shopId,
            action: "add_to_wishlist",
            country: location?.country || "Unknown",
            city: location?.city || "Unknown",
            device: deviceInfo || "Unknown Device",
          });
        }
      },
      removeFromWishlist: (
        id: string,
        user: any,
        location: any,
        deviceInfo: any,
      ) => {
        // Implementation for removing from wishlist
        const removedProduct = get().wishlist.find((item) => item.id === id);
        if (removedProduct) {
          // Optionally, you can log the removed product details here for analytics
          console.log("Removed from wishlist:", removedProduct);
        }

        set((state) => {
          return { wishlist: state.wishlist.filter((item) => item.id !== id) };
        });

        if (user?.id && location && deviceInfo && removedProduct) {
          sendKafkaEvent({
            userId: user?.id,
            productId: removedProduct?.id,
            shopId: removedProduct?.shopId,
            action: "remove_from_wishlist",
            country: location?.country || "Unknown",
            city: location?.city || "Unknown",
            device: deviceInfo || "Unknown Device",
          });
        }
      },
    }),
    {
      name: "user-storage",
    },
  ),
);
