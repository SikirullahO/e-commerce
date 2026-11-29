import { closePool, query } from "../index";

/** Empties every application table between tests. */
export const resetTables = async () => {
  await query(`
    TRUNCATE users, user_addresses, cart_items, orders, shop_orders, order_items, payments, sellers, shops, shop_reviews, discount_codes, products,
      product_images, product_discount_codes, user_analytics, user_actions,
      product_analytics, processed_events, shop_followers, seller_payout_accounts, product_reviews, notifications
    RESTART IDENTITY CASCADE
  `);
  // Admin data: keep the built-in roles that migrations create. The audit log
  // refuses TRUNCATE through its triggers, so the test database bypasses
  // them for this one statement (needs the superuser test connection).
  await query(`
    BEGIN;
    SET LOCAL session_replication_role = replica;
    TRUNCATE admins, admin_audit_events RESTART IDENTITY CASCADE;
    COMMIT;
  `);
  await query("DELETE FROM admin_roles WHERE NOT is_builtin");
};

/**
 * New sellers wait for an admin's review and are hidden from buyers until
 * then; tests that need a trading shop verify the seller first.
 */
export const verifySeller = async (sellerId: string) => {
  if (!/^[0-9a-f-]{36}$/.test(sellerId)) throw new Error("not a seller id");
  // Triggers are skipped so tests do not get an "approved" notification.
  await query(`
    BEGIN;
    SET LOCAL session_replication_role = replica;
    UPDATE sellers SET verification_status = 'verified', verified_at = now() WHERE id = '${sellerId}';
    COMMIT;
  `);
};

export { closePool };
