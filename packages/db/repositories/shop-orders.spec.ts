import { closePool, resetTables, verifySeller } from "../test/helpers";
import { query } from "../index";
import { createSeller, createUser, Shop } from "./accounts";
import { createShop } from "./shops";
import { createProduct, Product } from "./products";
import { addToCart } from "./cart";
import { createUserAddress } from "./addresses";
import {
  advanceShopOrder,
  cancelUserOrder,
  countUserOrders,
  expireUnpaidOrders,
  findShopOrder,
  findUserOrder,
  listShopOrders,
  placeOrder,
} from "./orders";
import { confirmPayment, startPayment } from "./payments";

beforeEach(resetTables);
afterAll(closePool);

let n = 0;

const setup = async () => {
  const shops: Shop[] = [];
  for (let i = 0; i < 2; i++) {
    n += 1;
    const seller = await createSeller({
      name: "S",
      email: `s${n}@example.com`,
      passwordHash: "h",
      phoneNumber: "1",
      country: "NG",
    });
    await verifySeller(seller.id);
    shops.push(
      await createShop({
        sellerId: seller.id,
        name: `Shop ${n}`,
        bio: "b",
        category: "c",
        address: "a",
        openingHours: "o",
      }),
    );
  }
  const products: Product[] = [];
  for (const shop of shops) {
    n += 1;
    products.push(
      await createProduct({
        shopId: shop.id,
        title: "Item",
        slug: `item-${n}`,
        category: "Fashion",
        subCategory: "Men",
        shortDescription: "d",
        detailedDescription: "",
        tags: ["t"],
        colors: [],
        sizes: [],
        customSpecifications: [],
        customProperties: [],
        currency: "NGN",
        regularPriceMinor: 100000,
        salePriceMinor: 100000,
        stock: 10,
        cashOnDelivery: true,
        status: "Active",
        images: [],
        discountCodeIds: [],
      }),
    );
  }
  const buyer = await createUser({ name: "B", email: `b${n}@example.com`, passwordHash: null });
  const address = await createUserAddress(buyer.id, {
    label: "Home",
    fullName: "Bola",
    phoneNumber: "08012345678",
    line1: "1 Road",
    city: "Ikeja",
    state: "Lagos",
    country: "NG",
    isDefault: true,
  });

  const order = async (paymentMethod: "online" | "cash_on_delivery") => {
    for (const product of products) await addToCart(buyer.id, product.id, 1);
    return (
      await placeOrder({
        userId: buyer.id,
        idempotencyKey: `k-${Math.random()}`,
        paymentMethod,
        address: address!,
        shippingPerShopMinor: 0,
        commissionBps: 1000,
        reservationMinutes: 30,
      })
    ).order;
  };
  return { shops, buyer, order };
};

describe("seller shop orders", () => {
  it("hides unpaid online orders and their address until payment", async () => {
    const { shops, buyer, order } = await setup();
    const unpaid = await order("online");

    expect(await listShopOrders(shops[0].id, { limit: 10, offset: 0 })).toEqual([]);
    const pending = unpaid.shopOrders.find((s) => s.shopId === shops[0].id)!;
    expect((await findShopOrder(pending.id, shops[0].id))?.shippingAddress).toBeNull();

    await startPayment(unpaid.id, buyer.id, "ref-1");
    await confirmPayment("ref-1", {
      status: "success",
      amountMinor: unpaid.totalMinor,
      currency: "NGN",
      payload: {},
    });

    const [visible] = await listShopOrders(shops[0].id, { limit: 10, offset: 0 });
    expect(visible).toMatchObject({ status: "processing", orderNumber: unpaid.orderNumber });
    expect(visible.shippingAddress).toMatchObject({ fullName: "Bola", city: "Ikeja" });
    expect(visible.items).toHaveLength(1);
  });

  it("only shows each shop its own part of an order", async () => {
    const { shops, order } = await setup();
    const placed = await order("cash_on_delivery");
    const [mine] = await listShopOrders(shops[0].id, { limit: 10, offset: 0 });
    const theirs = placed.shopOrders.find((s) => s.shopId === shops[1].id)!;

    expect(mine.shopId).toBe(shops[0].id);
    expect(await findShopOrder(theirs.id, shops[0].id)).toBeNull();
    expect(await advanceShopOrder(theirs.id, shops[0].id, "shipped")).toBe("not_found");
  });

  it("moves through fulfilment one step at a time", async () => {
    const { shops, order } = await setup();
    const placed = await order("cash_on_delivery");
    const mine = placed.shopOrders.find((s) => s.shopId === shops[0].id)!;

    expect(await advanceShopOrder(mine.id, shops[0].id, "shipped")).toBe("invalid_transition");
    expect(await advanceShopOrder(mine.id, shops[0].id, "processing")).toBe("invalid_transition");

    const results = await Promise.all([
      advanceShopOrder(mine.id, shops[0].id, "packed"),
      advanceShopOrder(mine.id, shops[0].id, "packed"),
    ]);
    expect(results.sort()).toEqual(["invalid_transition", "updated"]);

    for (const step of ["shipped", "out_for_delivery", "delivered"] as const) {
      expect(await advanceShopOrder(mine.id, shops[0].id, step)).toBe("updated");
    }
    expect((await findShopOrder(mine.id, shops[0].id))?.status).toBe("delivered");
    expect(
      await listShopOrders(shops[0].id, { status: "delivered", limit: 10, offset: 0 }),
    ).toHaveLength(1);
  });

  it("records every status for the buyer's timeline", async () => {
    const { shops, buyer, order } = await setup();
    const placed = await order("cash_on_delivery");
    const mine = placed.shopOrders.find((s) => s.shopId === shops[0].id)!;
    await advanceShopOrder(mine.id, shops[0].id, "packed");
    await advanceShopOrder(mine.id, shops[0].id, "shipped");

    const reloaded = await findUserOrder(placed.id, buyer.id);
    const history = reloaded!.shopOrders.find((s) => s.id === mine.id)!.statusHistory;
    expect(history.map((event) => event.status)).toEqual(["processing", "packed", "shipped"]);
    expect(history.every((event) => event.at instanceof Date)).toBe(true);
  });

  it("stops the buyer cancelling once a shop has shipped", async () => {
    const { shops, buyer, order } = await setup();
    const packed = await order("cash_on_delivery");
    const packedPart = packed.shopOrders.find((s) => s.shopId === shops[0].id)!;
    await advanceShopOrder(packedPart.id, shops[0].id, "packed");
    expect(await cancelUserOrder(packed.id, buyer.id)).toBe("cancelled");

    const shipped = await order("cash_on_delivery");
    const shippedPart = shipped.shopOrders.find((s) => s.shopId === shops[0].id)!;
    await advanceShopOrder(shippedPart.id, shops[0].id, "packed");
    await advanceShopOrder(shippedPart.id, shops[0].id, "shipped");
    await advanceShopOrder(shippedPart.id, shops[0].id, "out_for_delivery");
    expect(await cancelUserOrder(shipped.id, buyer.id)).toBe("not_cancellable");
  });

  it("counts the buyer's orders by progress", async () => {
    const { shops, buyer, order } = await setup();
    expect(await countUserOrders(buyer.id)).toEqual({ total: 0, inProgress: 0, completed: 0 });

    const done = await order("cash_on_delivery");
    for (const part of done.shopOrders) {
      for (const step of ["packed", "shipped", "out_for_delivery", "delivered"] as const) {
        await advanceShopOrder(part.id, part.shopId, step);
      }
    }
    const open = await order("cash_on_delivery");
    const partlyDone = open.shopOrders.find((s) => s.shopId === shops[0].id)!;
    for (const step of ["packed", "shipped", "out_for_delivery", "delivered"] as const) {
      await advanceShopOrder(partlyDone.id, shops[0].id, step);
    }
    const cancelled = await order("cash_on_delivery");
    await cancelUserOrder(cancelled.id, buyer.id);

    expect(await countUserOrders(buyer.id)).toEqual({ total: 3, inProgress: 1, completed: 1 });

    // An unpaid online order is listed but is not in progress, before or after it expires.
    const unpaid = await order("online");
    expect(await countUserOrders(buyer.id)).toEqual({ total: 4, inProgress: 1, completed: 1 });
    await query("UPDATE orders SET reserved_until = now() - interval '1 minute' WHERE id = $1", [
      unpaid.id,
    ]);
    await expireUnpaidOrders(10);
    expect(await countUserOrders(buyer.id)).toEqual({ total: 4, inProgress: 1, completed: 1 });
  });

  it("never cancels a shop order that a seller ships at the same moment", async () => {
    const { shops, buyer, order } = await setup();
    for (let round = 0; round < 5; round++) {
      const placed = await order("cash_on_delivery");
      const mine = placed.shopOrders.find((s) => s.shopId === shops[0].id)!;
      await advanceShopOrder(mine.id, shops[0].id, "packed");

      const [cancelled, shipped] = await Promise.all([
        cancelUserOrder(placed.id, buyer.id),
        advanceShopOrder(mine.id, shops[0].id, "shipped"),
      ]);
      const status = (await findShopOrder(mine.id, shops[0].id))?.status;
      // Exactly one wins, and the stored status agrees with the winner.
      if (cancelled === "cancelled") {
        expect(shipped).toBe("invalid_transition");
        expect(status).toBe("cancelled");
      } else {
        expect(cancelled).toBe("not_cancellable");
        expect(shipped).toBe("updated");
        expect(status).toBe("shipped");
      }
    }
  });
});
