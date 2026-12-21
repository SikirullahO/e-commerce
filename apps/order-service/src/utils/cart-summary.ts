import type { CartLine } from "@packages/db/repositories/cart";
import { fromMinorUnits } from "@packages/utils/money";

export type LineProblem = "unavailable" | "insufficient_stock";

export interface CartSummaryLine extends CartLine {
  lineTotalMinor: number;
  problem: LineProblem | null;
}

export interface CartSummary {
  lines: CartSummaryLine[];
  itemCount: number;
  /** Subtotal per currency, in minor units, of lines that can be bought. */
  subtotalsMinor: Record<string, number>;
  /** True when every line can be bought and all use one currency. */
  canCheckout: boolean;
}

const problemFor = (line: CartLine): LineProblem | null => {
  if (!line.available) return "unavailable";
  if (line.quantity > line.stock) return "insufficient_stock";
  return null;
};

/** Computes line totals and subtotals in integer minor units. */
export const summarizeCart = (lines: CartLine[]): CartSummary => {
  const subtotalsMinor: Record<string, number> = {};
  let itemCount = 0;

  const summaryLines = lines.map((line) => {
    const lineTotalMinor = line.unitPriceMinor * line.quantity;
    const problem = problemFor(line);
    if (!problem) {
      subtotalsMinor[line.currency] = (subtotalsMinor[line.currency] ?? 0) + lineTotalMinor;
      itemCount += line.quantity;
    }
    return { ...line, lineTotalMinor, problem };
  });

  return {
    lines: summaryLines,
    itemCount,
    subtotalsMinor,
    canCheckout:
      summaryLines.length > 0 &&
      summaryLines.every((line) => line.problem === null) &&
      Object.keys(subtotalsMinor).length === 1,
  };
};

/** JSON shape for clients: amounts in major units alongside their currency. */
export const toApiCart = (summary: CartSummary) => ({
  items: summary.lines.map((line) => ({
    id: line.id,
    productId: line.productId,
    title: line.title,
    slug: line.slug,
    image: line.imageUrl,
    shopId: line.shopId,
    shopName: line.shopName,
    quantity: line.quantity,
    selectedOptions: { color: line.selectedColor, size: line.selectedSize },
    currency: line.currency,
    unitPrice: fromMinorUnits(line.unitPriceMinor, line.currency),
    lineTotal: fromMinorUnits(line.lineTotalMinor, line.currency),
    stock: line.stock,
    problem: line.problem,
  })),
  itemCount: summary.itemCount,
  subtotals: Object.entries(summary.subtotalsMinor).map(([currency, minor]) => ({
    currency,
    amount: fromMinorUnits(minor, currency),
  })),
  canCheckout: summary.canCheckout,
});
