import { expect, test } from "@playwright/test";
import { closeDb, createBuyer, latestOrder } from "../setup/db.mjs";
import { placeCashOrder, SELLER_UI, signInSeller } from "./helpers.ts";

/**
 * The seller's side of an order: a buyer's pay-on-delivery order reaches the
 * seller's Orders page, and the seller moves it along step by step. Each
 * step is stored on the order (what the buyer and admins see).
 */

test.afterAll(async () => {
  await closeDb();
});

test("a seller sees a new order and moves it along", async ({ page }) => {
  const buyer = await createBuyer();
  const order = await placeCashOrder(buyer);

  await signInSeller(page);
  await page.goto(`${SELLER_UI}/dashboard/orders`);
  const row = page.getByRole("row").filter({ hasText: order.orderNumber });
  await expect(row).toContainText("Pay on delivery");
  await expect(row).toContainText("To pack");

  await row.getByRole("button", { name: "Mark as packed" }).click();
  await expect(row.getByRole("button", { name: "Mark as shipped" })).toBeVisible();
  expect((await latestOrder(buyer.id)).shopOrderStatus).toBe("packed");

  await row.getByRole("button", { name: "Mark as shipped" }).click();
  await expect(row.getByRole("button", { name: "Mark as out for delivery" })).toBeVisible();
  expect((await latestOrder(buyer.id)).shopOrderStatus).toBe("shipped");

  // The delivery address is there to pack against.
  await row.getByRole("button", { name: `Show details for ${order.orderNumber}` }).click();
  await expect(page.getByText("12 Allen Avenue").first()).toBeVisible();
});

test("the seller site needs a signed-in seller", async ({ page }) => {
  await page.goto(`${SELLER_UI}/dashboard/orders`);
  await page.waitForURL(`${SELLER_UI}/login`);
  await expect(page.getByRole("heading", { name: "Login to Ebuy Seller Centre" })).toBeVisible();
});
