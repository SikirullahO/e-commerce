import { expect, test } from "@playwright/test";
import { SELLER_UI } from "./helpers.ts";

/** The policies are published, linked from every storefront page, and shown where people agree to them. */

const POLICIES = [
  { link: "Terms of Service", heading: "Terms of Service", path: "/terms" },
  { link: "Privacy Policy", heading: "Privacy Policy", path: "/privacy" },
  { link: "Returns and Refunds", heading: "Returns and Refunds", path: "/returns" },
  { link: "Seller Terms", heading: "Seller Terms", path: "/seller-terms" },
];

test("each policy opens from the footer", async ({ page }) => {
  for (const policy of POLICIES) {
    await page.goto("/");
    await page.getByRole("contentinfo").getByRole("link", { name: policy.link, exact: true }).click();
    await page.waitForURL(policy.path);
    await expect(page.getByRole("heading", { level: 1, name: policy.heading })).toBeVisible();
    await expect(page.getByText(/Last updated/)).toBeVisible();
  }
});

test("the policies state the business settings", async ({ page }) => {
  await page.goto("/seller-terms");
  await expect(page.getByText("commission of 5% of the price of the goods")).toBeVisible();
  await page.goto("/returns");
  await expect(page.getByText("within 7 days of delivery").first()).toBeVisible();
});

test("signing up shows what people agree to", async ({ page }) => {
  await page.goto("/signup");
  await expect(page.getByRole("link", { name: "Terms of Service" }).first()).toHaveAttribute("href", "/terms");
  await page.goto(`${SELLER_UI}/signup`);
  await expect(page.getByRole("link", { name: "Seller Terms" })).toHaveAttribute("href", "http://localhost:3000/seller-terms");
});
