import { randomUUID } from "node:crypto";
import { expect, Page, request } from "@playwright/test";
import { createBuyer, productIdOf } from "../setup/db.mjs";
import { SEED } from "../setup/env.mjs";

/** What the tests share: signing in on each site, and placing an order without the pages. */

export type Buyer = Awaited<ReturnType<typeof createBuyer>>;

export const SELLER_UI = "http://localhost:3001";
export const ADMIN_UI = "http://localhost:3002";
const GATEWAY = "http://localhost:8081";

/** Signs the buyer in on the storefront and waits for the home page. */
export const signIn = async (page: Page, buyer: Buyer) => {
  await page.goto("/login");
  await page.getByLabel("Email").fill(buyer.email);
  await page.getByLabel("Password", { exact: true }).fill(buyer.password);
  await page.getByRole("button", { name: "Login", exact: true }).click();
  await page.waitForURL("/");
};

/** Signs the seed seller in on the seller site and waits for the dashboard. */
export const signInSeller = async (page: Page) => {
  await page.goto(`${SELLER_UI}/login`);
  await page.getByLabel("Email").fill(SEED.seller.email);
  await page.getByLabel("Password", { exact: true }).fill(SEED.seller.password);
  await page.getByRole("button", { name: "Login", exact: true }).click();
  await page.waitForURL(`${SELLER_UI}/dashboard`);
};

/** Signs the seed admin in on the admin site and waits for the dashboard. */
export const signInAdmin = async (page: Page) => {
  await page.goto(`${ADMIN_UI}/login`);
  await page.getByLabel("Email").fill(SEED.admin.email);
  await page.getByLabel("Password", { exact: true }).fill(SEED.admin.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL(`${ADMIN_UI}/dashboard`);
};

/** A Lagos delivery address, as the address form and API take it. */
export const ADDRESS = {
  fullName: "E2E Buyer",
  phoneNumber: "+234 801 234 5678",
  line1: "12 Allen Avenue",
  city: "Ikeja",
  state: "Lagos",
};

/**
 * Places a pay-on-delivery order for one seed product through the public
 * API, as the storefront does: for tests about what happens after an order.
 */
export const placeCashOrder = async (buyer: Buyer) => {
  const api = await request.newContext({ baseURL: GATEWAY });
  try {
    const call = async (method: "post", path: string, data: unknown, headers: Record<string, string> = {}) => {
      const response = await api[method](path, { data, headers });
      expect(response.ok(), `${path}: ${response.status()} ${await response.text()}`).toBe(true);
      return response.json();
    };
    await call("post", "/api/login-user", { email: buyer.email, password: buyer.password });
    await call("post", "/order/api/cart/items", { productId: await productIdOf(SEED.product.slug), quantity: 1 });
    const { address } = await call("post", "/api/addresses", ADDRESS);
    const { order } = await call(
      "post",
      "/order/api/checkout",
      { addressId: address.id, paymentMethod: "cash_on_delivery" },
      { "Idempotency-Key": `e2e-${randomUUID()}` },
    );
    return order as { id: string; orderNumber: string };
  } finally {
    await api.dispose();
  }
};
