import { randomUUID } from "node:crypto";
import { expect, Page, test } from "@playwright/test";
import { addProduct, closeDb, restoreProduct, setStock, storedProduct } from "../setup/db.mjs";
import { E2E, FAKE_IMAGEKIT_PORT } from "../setup/env.mjs";
import { SELLER_UI, signInSeller } from "./helpers.ts";

/**
 * A seller's products: a discount code, then a product with an uploaded image
 * and that code, which buyers can then see; a failed upload; removing an
 * image; deleting and restoring a product. Images go to the fake ImageKit.
 */

const FAKE_IMAGEKIT = `http://localhost:${FAKE_IMAGEKIT_PORT}`;

// A 1x1 PNG.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);
const image = (name: string) => ({ name, mimeType: "image/png", buffer: PNG });

/** Stores a file in the fake ImageKit as the product service would. */
const storeImage = async (page: Page, name: string) => {
  const response = await page.request.post(`${FAKE_IMAGEKIT}/api/v1/files/upload`, {
    headers: { Authorization: `Basic ${Buffer.from(`${E2E.IMAGEKIT_PRIVATE_KEY}:`).toString("base64")}` },
    multipart: { file: PNG.toString("base64"), fileName: name, folder: "/products" },
  });
  const { fileId, url } = await response.json();
  return { fileId: fileId as string, url: url as string };
};

const storedFiles = async (page: Page): Promise<string[]> =>
  (await (await page.request.get(`${FAKE_IMAGEKIT}/test/files`)).json()).fileIds;

const DESCRIPTION =
  "Waterproof leather upper, cushioned midsole and a grippy rubber outsole for rocky trails. Breathable lining keeps feet dry on long walks.";

test.afterAll(async () => {
  await restoreProduct("e2e-trail-sneaker");
  await closeDb();
});

test("a seller adds a product with an image and a discount code, and buyers see it", async ({ page }) => {
  const run = randomUUID().slice(0, 6);
  const code = `HIKE${run.toUpperCase()}`;
  const title = `E2E Hiking Boot ${run}`;
  const slug = `e2e-hiking-boot-${run}`;

  await signInSeller(page);

  // A discount code, from its own page. The form opens only when asked.
  await page.goto(`${SELLER_UI}/dashboard/discount-codes`);
  await expect(page.getByRole("heading", { name: "Your Discount Codes" })).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("button", { name: "Create Discount" }).click();
  const form = page.getByRole("dialog", { name: "Create Discount Code" });
  await form.getByLabel("Title (Public Name)").fill(`Hiking week ${run}`);
  await form.getByLabel("Percentage off").fill("150");
  await form.getByLabel("Discount Code").fill(code);
  await form.getByRole("button", { name: "Create" }).click();
  await expect(form.getByText("A percentage can be at most 100")).toBeVisible();
  await form.getByLabel("Percentage off").fill("10");
  await form.getByRole("button", { name: "Create" }).click();
  await expect(form).toHaveCount(0);
  await expect(page.getByRole("row").filter({ hasText: code })).toContainText("10%");

  // The product form says what is missing, under each field.
  await page.goto(`${SELLER_UI}/dashboard/create-product`);
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page.getByText("Title is required")).toBeVisible();
  await expect(page.getByText("Short description is required")).toBeVisible();
  await expect(page.getByText("Subcategory is required")).toBeVisible();

  // An image, uploaded to (fake) ImageKit, shows once it is stored.
  await page.getByLabel("Upload image 1").setInputFiles(image("boot.png"));
  await expect(page.getByRole("img", { name: "Product image 1" })).toBeVisible();

  await page.getByLabel("Product Title *").fill(title);
  await page.getByLabel(/Short Description/).fill("A light, waterproof hiking boot.");
  await page.getByLabel("Tags *").fill("boots, hiking");
  await page.getByLabel("Warranty *").fill("6 months");
  // A slug with hyphens, as the storefront's addresses use.
  await page.getByLabel("Slug *").fill(slug);
  await page.getByLabel("Category *", { exact: true }).selectOption("Fashion");
  await page.getByLabel("Subcategory *").selectOption("Footwear");
  await page.locator(".ql-editor").fill(DESCRIPTION);
  await page.getByLabel("Regular price (₦) *").fill("30000");
  // No sale price: it sells at the regular price.
  await page.getByLabel("Stock *").fill("12");
  await page.getByRole("button", { name: `Hiking week ${run} (10%)` }).click();
  await page.getByRole("button", { name: "Create", exact: true }).click();

  await page.waitForURL(`${SELLER_UI}/dashboard/all-products`);
  await expect(page.getByText("Product created.")).toBeVisible();
  await expect(page.getByRole("link", { name: title, exact: true })).toBeVisible();

  const stored = await storedProduct(slug);
  expect(stored).toMatchObject({
    title,
    status: "Active",
    stock: 12,
    regularPriceMinor: 3_000_000,
    salePriceMinor: 3_000_000,
    deleted: false,
    discountCodes: [code],
  });
  expect(stored.imageUrls).toHaveLength(1);
  expect(stored.imageUrls[0]).toMatch(new RegExp(`^${FAKE_IMAGEKIT}/images/`));

  // Buyers see it in the store.
  await page.goto(`/product/${slug}`);
  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
  await expect(page.getByText("₦30,000.00").first()).toBeVisible();
});

test("a failed upload says so, and a removed image is deleted from storage", async ({ page }) => {
  await signInSeller(page);
  await page.goto(`${SELLER_UI}/dashboard/create-product`);

  // ImageKit is down for one upload: the seller is told and no image shows.
  await page.request.post(`${FAKE_IMAGEKIT}/test/fail-next-upload`);
  await page.getByLabel("Upload image 1").setInputFiles(image("first.png"));
  await expect(page.getByText("The image could not be uploaded right now. Please try again.")).toBeVisible();
  await expect(page.getByRole("img", { name: "Product image 1" })).toHaveCount(0);

  // Trying again works; then a second image.
  await page.getByLabel("Upload image 1").setInputFiles(image("first.png"));
  await expect(page.getByRole("img", { name: "Product image 1" })).toBeVisible();
  await page.getByLabel("Upload image 2").setInputFiles(image("second.png"));
  await expect(page.getByRole("img", { name: "Product image 2" })).toBeVisible();
  const second = await page.getByRole("img", { name: "Product image 2" }).getAttribute("src");

  // Removing the first deletes its file; the second moves up, with its own image.
  const first = await page.getByRole("img", { name: "Product image 1" }).getAttribute("src");
  const firstId = first!.split("/images/")[1].split("/")[0];
  expect(await storedFiles(page)).toContain(firstId);
  await page.getByRole("button", { name: "Remove image 1" }).click();
  await expect(page.getByRole("img", { name: "Product image 2" })).toHaveCount(0);
  await expect(page.getByRole("img", { name: "Product image 1" })).toHaveAttribute("src", second!);
  expect(await storedFiles(page)).not.toContain(firstId);

  // The enhance dialog only previews until "Use this version".
  await page.getByRole("button", { name: "Enhance image 1" }).click();
  const dialog = page.getByRole("dialog", { name: "Enhance Product Image" });
  await dialog.getByRole("button", { name: "Remove BG" }).click();
  await dialog.getByRole("button", { name: "Use this version" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("img", { name: "Product image 1" })).toHaveAttribute("src", `${second}?tr=e-removebg`);
});

test("a seller deletes a product and restores it", async ({ page }) => {
  // The seed product, which the other tests buy (afterAll puts it back even if this fails).
  await signInSeller(page);
  await page.goto(`${SELLER_UI}/dashboard/all-products`);
  const row = page.getByRole("row").filter({ hasText: "E2E Trail Sneaker" });

  await row.getByRole("button", { name: "Delete E2E Trail Sneaker" }).click();
  const confirm = page.getByRole("dialog", { name: "Delete Product" });
  await confirm.getByRole("button", { name: "Delete" }).click();
  await expect(row.getByRole("button", { name: "Restore E2E Trail Sneaker" })).toBeVisible();
  expect((await storedProduct("e2e-trail-sneaker")).deleted).toBe(true);

  await row.getByRole("button", { name: "Restore E2E Trail Sneaker" }).click();
  await page.getByRole("dialog", { name: "Restore Product" }).getByRole("button", { name: "Restore" }).click();
  await expect(row.getByRole("button", { name: "Delete E2E Trail Sneaker" })).toBeVisible();
  expect((await storedProduct("e2e-trail-sneaker")).deleted).toBe(false);
});

test("a seller edits a product, and is told of a sale made meanwhile", async ({ page }) => {
  const run = randomUUID().slice(0, 6);
  const title = `E2E Desert Boot ${run}`;
  const slug = `e2e-desert-boot-${run}`;
  const oldImage = await storeImage(page, "old.png");
  await addProduct({ title, slug, stock: 5, priceNaira: 20_000, image: oldImage });

  await signInSeller(page);
  await page.goto(`${SELLER_UI}/dashboard/all-products`);
  await page.getByRole("link", { name: `Edit ${title}` }).click();
  await expect(page.getByRole("heading", { name: "Edit Product" })).toBeVisible();

  // The form opens with what is stored.
  await expect(page.getByLabel("Product Title *")).toHaveValue(title);
  await expect(page.getByLabel("Stock *")).toHaveValue("5");
  await expect(page.getByLabel("Regular price (₦) *")).toHaveValue("20000");
  await expect(page.getByLabel("Category *", { exact: true })).toHaveValue("Fashion");
  await expect(page.getByLabel("Subcategory *")).toHaveValue("Footwear");
  await expect(page.getByRole("button", { name: "Colour #123456" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("Leather", { exact: true })).toBeVisible();
  await expect(page.getByRole("img", { name: "Product image 1" })).toHaveAttribute("src", oldImage.url);
  // Orders and shared links use the slug, so it is fixed.
  await expect(page.getByLabel("Slug *")).toHaveAttribute("readonly", "");

  // A new picture replaces the old one; the old file goes only when the changes are saved.
  await page.getByRole("button", { name: "Remove image 1" }).click();
  await page.getByLabel("Upload image 1").setInputFiles(image("new.png"));
  await expect(page.getByRole("img", { name: "Product image 1" })).toBeVisible();
  expect(await storedFiles(page)).toContain(oldImage.fileId);

  await page.getByLabel("Product Title *").fill(`${title} v2`);
  await page.getByLabel("Regular price (₦) *").fill("22000");
  await page.getByLabel("Sale price (₦), optional").fill("18000");
  await page.getByLabel("Stock *").fill("9");

  // Meanwhile a buyer bought one: the seller is told before their 9 replaces the 4 left.
  await setStock(slug, 4);
  await page.getByRole("button", { name: "Save Changes" }).click();
  await expect(page.getByText("The stock changed to 4 while you were editing")).toBeVisible();
  expect((await storedProduct(slug)).title).toBe(title);

  // Having seen it, the seller keeps 9 (say, a restock) and saves.
  await page.getByRole("button", { name: "Save Changes" }).click();
  await page.waitForURL(`${SELLER_UI}/dashboard/all-products`);
  await expect(page.getByText("Changes saved.")).toBeVisible();
  await expect(page.getByRole("link", { name: `${title} v2`, exact: true })).toBeVisible();

  const stored = await storedProduct(slug);
  expect(stored).toMatchObject({
    title: `${title} v2`,
    regularPriceMinor: 2_200_000,
    salePriceMinor: 1_800_000,
    stock: 9,
    colors: ["#123456"],
    customProperties: [{ label: "Material", values: ["Leather"] }],
  });
  expect(stored.imageUrls).toHaveLength(1);
  expect(stored.imageUrls[0]).not.toBe(oldImage.url);
  expect(await storedFiles(page)).not.toContain(oldImage.fileId);
});
