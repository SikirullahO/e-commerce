import { closePool, query } from "../index";

/** Empties every application table between tests. */
export const resetTables = async () => {
  await query(`
    TRUNCATE users, user_addresses, cart_items, orders, shop_orders, order_items, payments, sellers, shops, shop_reviews, discount_codes, products,
      product_images, product_discount_codes, user_analytics, user_actions,
      product_analytics, processed_events, shop_followers, seller_payout_accounts, product_reviews, notifications
    RESTART IDENTITY CASCADE
  `);
};

export { closePool };
