import { expect, test } from "@playwright/test";
import { closeDb, createBuyer } from "../setup/db.mjs";
import { ADMIN_UI, placeCashOrder, signInAdmin } from "./helpers.ts";

/**
 * The admin site: finding any order on the platform and seeing what Ebuy
 * and the seller get from it (5% commission on the items; the seller is paid
 * the rest, delivery included), and the list of sellers.
 */

test.afterAll(async () => {
  await closeDb();
});

test("an admin finds an order and sees its commission and the seller's payout", async ({ page }) => {
  const buyer = await createBuyer();
  const order = await placeCashOrder(buyer);

  await signInAdmin(page);
  await page.goto(`${ADMIN_UI}/dashboard/orders`);
  await page.getByLabel("Order number").fill(order.orderNumber);
  await page.getByLabel("Order number").press("Enter");
  const row = page.getByRole("row").filter({ hasText: order.orderNumber });
  await expect(row).toContainText(buyer.email);
  await expect(row).toContainText("Pay on delivery");

  await row.getByRole("link", { name: order.orderNumber, exact: true }).click();
  await expect(page.getByRole("heading", { name: order.orderNumber })).toBeVisible();
  const shop = page.getByRole("region", { name: "E2E Trail Shop" });
  await expect(shop).toContainText("E2E Trail Sneaker × 1");
  await expect(shop).toContainText("Commission (5%)");
  // ₦25,000 × 5% = ₦1,250 to Ebuy; ₦26,500 − ₦1,250 = ₦25,250 to the seller.
  await expect(shop.getByRole("definition").filter({ hasText: "1,250" })).toBeVisible();
  await expect(shop.getByRole("definition").filter({ hasText: "25,250" })).toBeVisible();
});

test("an admin sees the verified sellers", async ({ page }) => {
  await signInAdmin(page);
  await page.goto(`${ADMIN_UI}/dashboard/sellers`);
  // The page opens on sellers awaiting review; the seed seller is verified.
  await page.getByRole("tab", { name: "Verified", exact: true }).click();
  await expect(page.getByText("E2E Seller").first()).toBeVisible();
});

test("the admin site needs a signed-in admin", async ({ page }) => {
  await page.goto(`${ADMIN_UI}/dashboard/orders`);
  await page.waitForURL(`${ADMIN_UI}/login`);
  await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
});
