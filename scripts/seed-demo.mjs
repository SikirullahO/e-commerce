#!/usr/bin/env node
/**
 * Fills a store with a demo catalogue: two verified shops and 24 products,
 * each with a matching photo, so a fresh deployment has something to show.
 *
 *   SEED_DEMO_PASSWORD=... npm run db:seed-demo
 *
 * Safe to run again: sellers are matched by email, shops by seller and
 * products by slug. A rerun makes the demo visible again (verified seller,
 * open shop, listed products) but keeps prices, stock and descriptions as
 * they are now, so sales and seller edits are never undone. A product that
 * already has a photo keeps it, so photos are uploaded to ImageKit only once.
 * New products stay in Draft until their photo is stored.
 *
 * The sellers are verified directly, so there is no 'seller.verified' entry
 * in the admin audit log for them.
 *
 * The photos are from Unsplash (https://unsplash.com/license) and are copied
 * into your ImageKit library, like images sellers upload themselves.
 */
import "dotenv/config";
import bcrypt from "bcryptjs";
import pg from "pg";

const BCRYPT_ROUNDS = 10;
const MIN_PASSWORD_LENGTH = 8;
const IMAGE_FOLDER = "/demo-products";
const naira = (amount) => amount * 100;

const fail = (message) => {
  console.error(message);
  process.exit(1);
};

const password = process.env.SEED_DEMO_PASSWORD ?? "";
if (password.length < MIN_PASSWORD_LENGTH) fail(`Set SEED_DEMO_PASSWORD (at least ${MIN_PASSWORD_LENGTH} characters).`);
if (!process.env.POSTGRES_URL) fail("Set POSTGRES_URL (see .env.example).");
if (!process.env.IMAGEKIT_PRIVATE_KEY) fail("Set IMAGEKIT_PRIVATE_KEY: the demo photos are stored in ImageKit.");

/** Categories the catalogue uses; any that are missing are added. */
const CATEGORIES = {
  Fashion: ["Footwear", "Men", "Women"],
  Electronics: ["Accessories"],
  "Sports & Fitness": ["Wearables", "Gym Equipment"],
  "Home & Kitchen": ["Cookware", "Dining", "Decor"],
  Beauty: ["Skincare", "Bath & Body"],
  Groceries: ["Pantry", "Beverages"],
};

// [title, category, sub-category, price, regular price (before discount) or null, stock, Unsplash photo id, description, extras]
const SHOPS = [
  {
    seller: { name: "Tunde Bakare", email: "yaba.style@example.com", phone: "+2348030000001" },
    shop: { name: "Yaba Style & Tech", category: "clothing", address: "Herbert Macaulay Way, Yaba, Lagos" },
    products: [
      ["Men's lightweight running shoes", "Fashion", "Footwear", 24_500, 27_000, 18, "1491553895911-0055eca6402d",
        "Breathable mesh trainers with a cushioned sole for road running and the gym. Good for beginners and daily joggers.",
        { sizes: ["40", "41", "42", "43", "44", "45"], tags: ["running", "sneakers", "gym"] }],
      ["Women's trail running shoes", "Fashion", "Footwear", 28_900, null, 9, "1551107696-a4b0c5a0d9a2",
        "Grippy outsole for dusty and wet paths, a padded collar and reflective details for early-morning runs.",
        { sizes: ["37", "38", "39", "40", "41"], tags: ["running", "trail"] }],
      ["Ankara print shirt", "Fashion", "Men", 12_500, null, 25, "1596755094514-f87e34085b2c",
        "Cotton shirt in a bold print. Breathable for Lagos heat, smart enough for owambe.",
        { sizes: ["S", "M", "L", "XL"], tags: ["shirt", "ankara"] }],
      ["Classic white snapback cap", "Fashion", "Men", 7_500, null, 20, "1622445275576-721325763afe",
        "Structured cotton cap with an adjustable strap. Keeps the sun off and goes with everything.",
        { colors: ["White"], tags: ["cap", "hat"] }],
      ["Leather crossbody bag", "Fashion", "Women", 21_000, 24_000, 7, "1566150905458-1bf1fc113f0d",
        "Leather bag with a chain strap and a zip pocket. Fits a phone, wallet and power bank.",
        { colors: ["Pink"], tags: ["bag", "leather"] }],
      ["Laptop backpack, water-resistant", "Electronics", "Accessories", 23_500, null, 12, "1553062407-98eeb64c6a62",
        "Padded 15.6-inch laptop pocket and water-resistant fabric for rainy season.",
        { colors: ["Navy"], tags: ["backpack", "laptop"] }],
      ["Wireless earbuds with charging case", "Electronics", "Accessories", 16_500, 18_000, 30, "1590658268037-6bf12165a8df",
        "Bluetooth 5.3, 24 hours with the case, touch controls and clear calls. Great for commuting.",
        { tags: ["earbuds", "bluetooth", "audio"] }],
      ["Over-ear wireless headphones", "Electronics", "Accessories", 27_500, null, 11, "1505740420928-5e560c06d30e",
        "Soft cushions, 30 hours of battery and a mic for calls. Folds flat for travel.",
        { colors: ["Black"], tags: ["headphones", "audio"] }],
      ["20,000 mAh power bank", "Electronics", "Accessories", 19_900, null, 22, "1609091839311-d5365f9ff1c5",
        "Charges a phone about four times, with USB-C fast charging. For days without power.",
        { tags: ["power bank", "charger"] }],
      ["Smart watch with heart-rate monitor", "Sports & Fitness", "Wearables", 34_000, 38_000, 6, "1523275335684-37898b6baf30",
        "Tracks steps, sleep and heart rate, shows notifications and lasts a week on one charge.",
        { colors: ["White"], tags: ["smart watch", "fitness"] }],
      ["Adjustable dumbbell set (2 × 10 kg)", "Sports & Fitness", "Gym Equipment", 39_000, null, 6, "1638536532686-d610adfc8e5c",
        "Hex dumbbells with knurled handles. Build strength at home without a gym membership.",
        { tags: ["dumbbells", "weights", "home gym"] }],
      ["Yoga mat with carry strap", "Sports & Fitness", "Gym Equipment", 11_000, null, 15, "1601925260368-ae2f83cf8b7f",
        "6 mm non-slip mat that is easy to clean. For yoga, stretching and home workouts.",
        { colors: ["Green", "Teal", "Purple"], tags: ["yoga", "mat"] }],
    ],
  },
  {
    seller: { name: "Ngozi Okafor", email: "mama.home@example.com", phone: "+2348030000002" },
    shop: { name: "Mama's Home & Kitchen", category: "furniture", address: "Allen Avenue, Ikeja, Lagos" },
    products: [
      ["Cooking pot set (3 pieces)", "Home & Kitchen", "Cookware", 32_000, 35_000, 8, "1556909114-f6e7ad7d3136",
        "Three enamel pots with lids, for jollof, stew and soups. Easy to wash.",
        { colors: ["Red"], tags: ["pots", "cookware"] }],
      ["Stainless steel kettle, 2.5 litres", "Home & Kitchen", "Cookware", 9_500, null, 9, "1594213114663-d94db9b17125",
        "Classic stovetop kettle for gas and electric cookers. For tea, pap and instant noodles.",
        { tags: ["kettle", "kitchen"] }],
      ["Ceramic dinner plates (set of 6)", "Home & Kitchen", "Dining", 15_500, null, 14, "1578749556568-bc2c40e68b61",
        "Hand-glazed blue-grey ceramic plates, dishwasher-safe. A practical housewarming gift.",
        { tags: ["plates", "dining", "gift"] }],
      ["Scented soy candle, vanilla", "Home & Kitchen", "Decor", 6_500, null, 35, "1602874801007-bd458bb1b8b6",
        "Hand-poured soy candle with about 30 hours of burn time. A small gift for mum or a friend.",
        { tags: ["candle", "gift"] }],
      ["Throw pillow covers (set of 2)", "Home & Kitchen", "Decor", 7_800, null, 20, "1579656381226-5fc0f0100c3b",
        "Woven covers with tassels. Refresh a living room for little money.",
        { tags: ["pillows", "decor"] }],
      ["Shea butter body cream", "Beauty", "Skincare", 4_500, null, 50, "1620916566398-39f1143ab7be",
        "Unrefined Nigerian shea butter whipped with coconut oil. Deep moisture for dry harmattan skin.",
        { tags: ["shea butter", "skincare"] }],
      ["Handmade soap bars (set of 2)", "Beauty", "Bath & Body", 3_800, null, 45, "1584305574647-0cc949a2bb9f",
        "Cold-process soap made with shea butter and palm kernel oil. Gentle on dry and oily skin.",
        { tags: ["soap", "handmade"] }],
      ["Gift box: skincare set", "Beauty", "Skincare", 14_000, 16_000, 10, "1571781926291-c477ebfd024b",
        "Cleanser, moisturiser and body lotion in a gift box. A ready-made gift for mum, sister or wife.",
        { tags: ["gift", "skincare"] }],
      ["Ofada rice, 5 kg", "Groceries", "Pantry", 9_800, null, 25, "1586201375761-83865001e31c",
        "Locally grown, unpolished ofada rice with its earthy aroma. Perfect with ayamase.",
        { tags: ["rice", "ofada"] }],
      ["Premium honey, 1 litre", "Groceries", "Pantry", 7_200, null, 18, "1471943311424-646960669fbc",
        "Raw, unprocessed honey from Oyo State beekeepers.",
        { tags: ["honey"] }],
      ["Spice gift hamper", "Groceries", "Pantry", 12_000, null, 3, "1596040033229-a9821ebd058d",
        "Suya spice, curry, thyme, crayfish and pepper soup spice. A gift for the cook in the family.",
        { tags: ["spices", "gift"] }],
      ["Ground coffee from Jos Plateau, 500 g", "Groceries", "Beverages", 8_900, null, 12, "1559056199-641a0ac8b55e",
        "Medium roast Arabica grown on the Jos Plateau. Smooth and chocolatey.",
        { tags: ["coffee"] }],
    ],
  },
];

const slugFor = (title) => `${title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")}-demo`;
const photoUrl = (id) => `https://images.unsplash.com/photo-${id}?w=1000&h=1000&fit=crop&q=80&fm=jpg`;

/** Copies a photo into ImageKit from its URL; returns its file id and URL. */
const storePhoto = async (photoId, slug) => {
  const form = new FormData();
  form.append("file", photoUrl(photoId));
  form.append("fileName", `${slug}.jpg`);
  form.append("folder", IMAGE_FOLDER);
  form.append("useUniqueFileName", "true");
  const response = await fetch("https://upload.imagekit.io/api/v1/files/upload", {
    method: "POST",
    headers: { Authorization: imagekitAuth() },
    body: form,
    signal: AbortSignal.timeout(60_000),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || typeof body.fileId !== "string" || typeof body.url !== "string") {
    throw new Error(`ImageKit upload of ${slug} failed (${response.status}): ${body.message ?? "no details"}`);
  }
  return { fileId: body.fileId, url: body.url };
};

const imagekitAuth = () => `Basic ${Buffer.from(`${process.env.IMAGEKIT_PRIVATE_KEY}:`).toString("base64")}`;

/** Fails early when the ImageKit key is wrong, before anything is written. */
const checkImageKit = async () => {
  const response = await fetch("https://api.imagekit.io/v1/files?limit=1", {
    headers: { Authorization: imagekitAuth() },
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`ImageKit rejected IMAGEKIT_PRIVATE_KEY (${response.status}).`);
};

const deletePhoto = async (fileId) => {
  const response = await fetch(`https://api.imagekit.io/v1/files/${encodeURIComponent(fileId)}`, {
    method: "DELETE",
    headers: { Authorization: imagekitAuth() },
    signal: AbortSignal.timeout(20_000),
  }).catch(() => null);
  if (!response?.ok) console.error(`Could not delete the unused ImageKit file ${fileId}; remove it by hand.`);
};

const client = new pg.Client({ connectionString: process.env.POSTGRES_URL });
try {
  await checkImageKit();
} catch (error) {
  fail(error.message);
}
await client.connect();
try {
  // 1. Categories, sellers, shops and products, all or nothing.
  await client.query("BEGIN");
  // An existing category may differ in letter case: products use its stored name.
  const storedName = new Map();
  for (const [name, subs] of Object.entries(CATEGORIES)) {
    let [top] = (
      await client.query(
        "SELECT id, name FROM product_categories WHERE parent_id IS NULL AND lower(name) = lower($1) ORDER BY name = $1 DESC LIMIT 1",
        [name],
      )
    ).rows;
    top ??= (await client.query("INSERT INTO product_categories (name) VALUES ($1) RETURNING id, name", [name])).rows[0];
    storedName.set(name, top.name);
    for (const sub of subs) {
      let [child] = (
        await client.query(
          "SELECT name FROM product_categories WHERE parent_id = $1 AND lower(name) = lower($2) ORDER BY name = $2 DESC LIMIT 1",
          [top.id, sub],
        )
      ).rows;
      child ??= (
        await client.query("INSERT INTO product_categories (parent_id, name) VALUES ($1, $2) RETURNING name", [top.id, sub])
      ).rows[0];
      storedName.set(`${name}/${sub}`, child.name);
    }
  }

  const hash = await bcrypt.hash(password, BCRYPT_ROUNDS);
  const toPhotograph = [];
  for (const { seller, shop, products } of SHOPS) {
    const [{ id: sellerId }] = (
      await client.query(
        `INSERT INTO sellers (name, email, phone_number, country, password_hash, verification_status, verified_at)
         VALUES ($1, $2, $3, 'NG', $4, 'verified', now())
         ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash, verification_status = 'verified',
           verified_at = COALESCE(sellers.verified_at, now()), suspended_at = NULL, suspension_reason = NULL
         RETURNING id`,
        [seller.name, seller.email, seller.phone, hash],
      )
    ).rows;
    const [{ id: shopId }] = (
      await client.query(
        `INSERT INTO shops (seller_id, name, category, address) VALUES ($1, $2, $3, $4)
         ON CONFLICT (seller_id) DO UPDATE SET closed_at = NULL, restore_until = NULL
         RETURNING id`,
        [sellerId, shop.name, shop.category, shop.address],
      )
    ).rows;
    for (const [title, category, subCategory, price, regular, stock, photoId, description, extras] of products) {
      const slug = slugFor(title);
      const [product] = (
        await client.query(
          // A new product waits in Draft for its photo; an existing one is listed again
          // (if it has a photo) without touching what the seller or sales changed.
          `INSERT INTO products (shop_id, title, slug, category, sub_category, short_description, detailed_description,
                                 tags, colors, sizes, regular_price_minor, sale_price_minor, stock, status)
           VALUES ($1, $2, $3, $4, $5, $6, $6, $7, $8, $9, $10, $11, $12, 'Draft')
           ON CONFLICT (slug) DO UPDATE SET deleted_at = NULL, purge_after = NULL, removed_at = NULL, removal_reason = NULL,
             status = CASE WHEN EXISTS (SELECT 1 FROM product_images i WHERE i.product_id = products.id)
                           THEN 'Active' ELSE products.status END
           WHERE products.shop_id = EXCLUDED.shop_id
           RETURNING id, (SELECT count(*) FROM product_images i WHERE i.product_id = products.id)::int AS photos`,
          [shopId, title, slug, storedName.get(category), storedName.get(`${category}/${subCategory}`), description, extras.tags ?? [], extras.colors ?? [], extras.sizes ?? [],
            naira(regular ?? price), naira(price), stock],
        )
      ).rows;
      // The slug belongs to another shop's product: leave it alone.
      if (!product) throw new Error(`The slug ${slug} is already used by a product of another shop.`);
      if (product.photos === 0) toPhotograph.push({ productId: product.id, slug, photoId });
    }
  }
  await client.query("COMMIT");

  // 2. Photos, one product at a time, for products that have none yet.
  for (const item of toPhotograph) {
    const stored = await storePhoto(item.photoId, item.slug);
    try {
      await client.query("BEGIN");
      await client.query("INSERT INTO product_images (product_id, file_id, url, position) VALUES ($1, $2, $3, 0)", [
        item.productId,
        stored.fileId,
        stored.url,
      ]);
      await client.query("UPDATE products SET status = 'Active' WHERE id = $1", [item.productId]);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      await deletePhoto(stored.fileId); // do not leave an unused file in ImageKit
      throw error;
    }
    process.stdout.write(".");
  }
  if (toPhotograph.length) process.stdout.write("\n");

  const products = SHOPS.reduce((sum, entry) => sum + entry.products.length, 0);
  console.log(`Demo catalogue ready: ${SHOPS.length} shops, ${products} products, ${toPhotograph.length} new photos.`);
  console.log(`Seller sign-in: ${SHOPS.map((entry) => entry.seller.email).join(", ")} (password: SEED_DEMO_PASSWORD).`);
} catch (error) {
  await client.query("ROLLBACK").catch(() => undefined);
  console.error(error.message);
  process.exitCode = 1;
} finally {
  await client.end();
}
