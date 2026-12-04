import { expect, Page, test } from "@playwright/test";
import { cartQuantity, closeDb, createBuyer } from "../setup/db.mjs";
import { SEED } from "../setup/env.mjs";

/**
 * The shopping assistant, end to end: the buyer signs in, asks for a
 * product, the assistant proposes adding it to the cart, and nothing is
 * added until the buyer confirms on the card. Each test has its own buyer.
 */

type Buyer = Awaited<ReturnType<typeof createBuyer>>;

const signIn = async (page: Page, buyer: Buyer) => {
  await page.goto("/login");
  await page.getByLabel("Email").fill(buyer.email);
  await page.getByLabel("Password", { exact: true }).fill(buyer.password);
  await page.getByRole("button", { name: "Login", exact: true }).click();
  await page.waitForURL("/");
};

const openAssistant = async (page: Page) => {
  await page.getByRole("button", { name: "Ask Ebuy" }).click();
  return page.getByRole("dialog", { name: "Ebuy shopping assistant" });
};

const ask = async (page: Page, message: string) => {
  const assistant = page.getByRole("dialog", { name: "Ebuy shopping assistant" });
  await assistant.getByLabel("Message the shopping assistant").fill(message);
  await assistant.getByRole("button", { name: "Send" }).click();
  await expect(assistant.getByText(`Add 1 × "${SEED.product.title}"`, { exact: false })).toBeVisible();
};

const inCart = (buyer: Buyer) => cartQuantity(buyer.id, SEED.product.slug);

let buyer: Buyer;
test.beforeEach(async () => {
  buyer = await createBuyer();
});
test.afterAll(async () => {
  await closeDb();
});

test("signed-out visitors are not offered the assistant", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("link", { name: "Cart, 0 items" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Ask Ebuy" })).toHaveCount(0);
});

test("the assistant proposes adding to the cart, and only the buyer's confirmation adds it", async ({ page }) => {
  await signIn(page, buyer);
  const assistant = await openAssistant(page);
  await ask(page, "Find me a trail sneaker and add it to my cart");
  await expect(assistant.getByText("I've prepared that for you. Please confirm the card below.")).toBeVisible();

  // Proposed, not done: nothing is in the cart until the buyer confirms.
  expect(await inCart(buyer)).toBe(0);

  await assistant.getByRole("button", { name: "Confirm" }).click();
  await expect(assistant.getByText("Done.")).toBeVisible();
  await expect(assistant.getByRole("button", { name: "Confirm" })).toHaveCount(0);
  expect(await inCart(buyer)).toBe(1);
  // The header's count follows straight away.
  await expect(page.getByRole("link", { name: "Cart, 1 item" })).toBeVisible();

  await page.goto("/cart");
  await expect(page.getByText(SEED.product.title).first()).toBeVisible();
});

test("declining a suggestion changes nothing, and the conversation is kept", async ({ page }) => {
  await signIn(page, buyer);
  await openAssistant(page);
  await ask(page, "Find me a trail sneaker");

  // After a reload the conversation and its open suggestion are shown again.
  await page.reload();
  const assistant = await openAssistant(page);
  await expect(assistant.getByText("You: Find me a trail sneaker", { exact: true })).toBeVisible();

  await assistant.getByRole("button", { name: "Not now" }).click();
  await expect(assistant.getByText("Cancelled. Nothing was changed.")).toBeVisible();
  await expect(assistant.getByRole("button", { name: "Confirm" })).toHaveCount(0);
  expect(await inCart(buyer)).toBe(0);
});

test("signing in and out updates the page at once, without a reload", async ({ page }) => {
  await signIn(page, buyer);
  // The header shows the account straight after signing in.
  await expect(page.getByRole("link", { name: "Hello, Sign In" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Ask Ebuy" })).toBeVisible();

  await page.goto("/profile");
  await page.getByRole("button", { name: "Log out" }).click();
  // Home, not the sign-in page.
  await page.waitForURL("/");
  await expect(page.getByRole("link", { name: "Hello, Sign In" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Ask Ebuy" })).toHaveCount(0);
});
