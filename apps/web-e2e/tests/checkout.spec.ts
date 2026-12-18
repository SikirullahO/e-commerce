import { expect, Page, test } from "@playwright/test";
import { closeDb, createBuyer, latestOrder } from "../setup/db.mjs";
import { SEED } from "../setup/env.mjs";
import { ADDRESS, Buyer, signIn } from "./helpers.ts";

/**
 * Checkout, end to end: the buyer adds the product from its page, saves a
 * delivery address and places the order. Online payments go through a fake
 * Paystack (setup/fake-paystack.mjs); the order is marked paid only by the
 * server, from Paystack's signed webhook and verify API, never by the page.
 *
 * Money: ₦25,000 item + ₦1,500 delivery (one shop, no delivery rates set).
 */

const TOTAL = "₦26,500.00";

const buyOneAndCheckout = async (page: Page, buyer: Buyer) => {
  await signIn(page, buyer);
  await page.goto(`/product/${SEED.product.slug}`);
  await page.getByRole("button", { name: "Add to Cart" }).first().click();
  await expect(page.getByRole("link", { name: "Cart, 1 item" })).toBeVisible();

  await page.goto("/checkout");
  await expect(page.getByRole("heading", { name: "Checkout" })).toBeVisible();
  // A new buyer has no address: the form is shown straight away.
  await page.getByLabel("Full name").fill(ADDRESS.fullName);
  await page.getByLabel("Phone number").fill(ADDRESS.phoneNumber);
  await page.getByLabel("Address", { exact: true }).fill(ADDRESS.line1);
  await page.getByLabel("City").fill(ADDRESS.city);
  await page.getByLabel("State").selectOption(ADDRESS.state);
  await page.getByRole("button", { name: "Save address" }).click();
  await expect(page.getByRole("radio", { name: new RegExp(ADDRESS.line1) })).toBeChecked();

  // The total for this address, with the delivery fee, is shown before placing the order.
  await expect(page.getByText(TOTAL).first()).toBeVisible();
};

let buyer: Buyer;
test.beforeEach(async () => {
  buyer = await createBuyer();
});
test.afterAll(async () => {
  await closeDb();
});

test("paying online: the order is paid only once Paystack confirms it", async ({ page }) => {
  await buyOneAndCheckout(page, buyer);
  await page.getByRole("radio", { name: /Pay online/ }).check();
  await page.getByRole("button", { name: "Place order and pay" }).click();

  // On Paystack's page: the order exists, its stock is held, and it is not paid.
  await expect(page.getByRole("heading", { name: "Fake Paystack (browser tests)" })).toBeVisible();
  await expect(page.getByText("Pay NGN 26,500 to Ebuy")).toBeVisible();
  const before = await latestOrder(buyer.id);
  expect(before).toMatchObject({ status: "pending_payment", paymentStatus: "initialized", totalMinor: 2_650_000, shippingMinor: 150_000 });

  await page.getByRole("button", { name: "Pay", exact: true }).click();
  await page.waitForURL(/\/checkout\/callback\?/);
  await expect(page.getByRole("heading", { name: "Payment successful" })).toBeVisible();
  expect(await latestOrder(buyer.id)).toMatchObject({ status: "paid", paymentStatus: "succeeded", shopOrderStatus: "processing" });
});

test("cancelling on Paystack leaves the order unpaid", async ({ page }) => {
  await buyOneAndCheckout(page, buyer);
  await page.getByRole("radio", { name: /Pay online/ }).check();
  await page.getByRole("button", { name: "Place order and pay" }).click();
  await page.getByRole("button", { name: "Cancel payment" }).click();

  await page.waitForURL(/\/checkout\/callback\?/);
  await expect(page.getByRole("heading", { name: "Payment not completed" })).toBeVisible();
  const order = await latestOrder(buyer.id);
  expect(order.status).toBe("pending_payment");
  expect(order.paymentStatus).not.toBe("succeeded");
  // The seller is not asked to pack an unpaid order.
  expect(order.shopOrderStatus).toBe("awaiting_payment");
});

test("paying on delivery places the order at once", async ({ page }) => {
  await buyOneAndCheckout(page, buyer);
  await page.getByRole("radio", { name: "Pay on delivery" }).check();
  await page.getByRole("button", { name: "Place order", exact: true }).click();

  await page.waitForURL(/\/orders\/[0-9a-f-]+\?placed=1/);
  const order = await latestOrder(buyer.id);
  expect(order).toMatchObject({ status: "confirmed", paymentMethod: "cash_on_delivery", paymentStatus: null, shopOrderStatus: "processing", totalMinor: 2_650_000 });
  await expect(page.getByText(order.orderNumber).first()).toBeVisible();
  // The cart is empty once the order is placed.
  await expect(page.getByRole("link", { name: "Cart, 0 items" })).toBeVisible();
});
