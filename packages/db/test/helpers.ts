import { closePool, query } from "../index";

/** Empties every application table between tests. */
export const resetTables = async () => {
  // The audit log and seller payouts refuse TRUNCATE through their triggers
  // (they are append-only), so the test database bypasses triggers for this
  // one transaction (needs the superuser test connection). Admin data keeps
  // the built-in roles that migrations create.
  await query(`
    BEGIN;
    SET LOCAL session_replication_role = replica;
    TRUNCATE users, user_addresses, cart_items, orders, shop_orders, order_items, payments, sellers, shops, shop_reviews, discount_codes, products,
      product_images, product_discount_codes, user_analytics, user_actions,
      product_analytics, processed_events, shop_followers, seller_payout_accounts, product_reviews, notifications,
      seller_payouts, seller_payout_items, admins, admin_audit_events,
      ai_agent_sessions, ai_agent_audit_events, ai_approval_requests, ai_approval_events, ai_customer_memory, ai_seller_memory,
      auth_sessions, scheduled_job_runs
    RESTART IDENTITY CASCADE;
    COMMIT;
  `);
  await query("DELETE FROM admin_roles WHERE NOT is_builtin");
  // Categories go back to the list the migration seeds.
  await query(`
    DELETE FROM product_categories WHERE parent_id IS NOT NULL;
    DELETE FROM product_categories;
    INSERT INTO product_categories (name)
      VALUES ('Electronics'), ('Fashion'), ('Home & Kitchen'), ('Sports & Fitness');
    INSERT INTO product_categories (parent_id, name)
    SELECT top.id, sub.name
    FROM product_categories top
    JOIN (VALUES ('Electronics', 'Mobiles'), ('Electronics', 'Laptops'), ('Electronics', 'Accessories'),
                 ('Electronics', 'Gaming'), ('Fashion', 'Men'), ('Fashion', 'Women'), ('Fashion', 'Kids'),
                 ('Fashion', 'Footwear'), ('Home & Kitchen', 'Furniture'), ('Home & Kitchen', 'Appliances'),
                 ('Home & Kitchen', 'Decor'), ('Sports & Fitness', 'Gym Equipment'),
                 ('Sports & Fitness', 'Outdoor Sports'), ('Sports & Fitness', 'Wearables'))
         AS sub(parent, name) ON sub.parent = top.name;
  `);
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
