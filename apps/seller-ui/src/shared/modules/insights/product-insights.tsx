"use client";

import Link from "next/link";
import React from "react";
import { useQuery } from "@tanstack/react-query";
import { Lightbulb } from "lucide-react";
import axiosInstance from "apps/seller-ui/src/utils/axiosInstance";

type InsightKind = "low_conversion" | "abandoned_in_cart" | "restock_soon" | "out_of_stock_demand" | "no_views";

interface Insight {
  productId: string;
  title: string;
  kind: InsightKind;
  views: number;
  cartAdds: number;
  purchases: number;
  unitsSold30d: number;
  stock: number;
}

/** What each suggestion means, from the product's real numbers. */
const advice = (insight: Insight): { text: string; action: string; href: string } => {
  switch (insight.kind) {
    case "out_of_stock_demand":
      return {
        text: `Out of stock, but ${insight.unitsSold30d} sold in the last 30 days.`,
        action: "Restock it so buyers can order again.",
        href: "/dashboard/all-products",
      };
    case "restock_soon":
      return {
        text: `${insight.unitsSold30d} sold in the last 30 days and only ${insight.stock} left.`,
        action: "Restock soon.",
        href: "/dashboard/all-products",
      };
    case "abandoned_in_cart":
      return {
        text: `Added to carts ${insight.cartAdds} times but bought ${insight.purchases} times.`,
        action: "Check the price and delivery cost, or offer a discount code.",
        href: "/dashboard/discount-codes",
      };
    case "low_conversion":
      return {
        text: `Viewed ${insight.views} times but bought ${insight.purchases} times.`,
        action: "Check the photos, description and price.",
        href: "/dashboard/all-products",
      };
    default:
      return {
        text: "No one has viewed it in the last 30 days.",
        action: "Improve the title and photos, or run an event.",
        href: "/dashboard/create-event",
      };
  }
};

/** Suggestions for the seller's products, from their views, carts and sales. */
const ProductInsights = () => {
  const insights = useQuery({
    queryKey: ["seller-product-insights"],
    queryFn: async () => (await axiosInstance.get<{ insights: Insight[] }>("/product/api/seller/product-insights")).data.insights,
    staleTime: 5 * 60_000,
  });
  if (insights.isError || !insights.data) return null;

  return (
    <section aria-labelledby="insights-heading" className="mt-8 rounded-lg border border-slate-800 bg-slate-900 p-5">
      <h2 id="insights-heading" className="flex items-center gap-2 font-semibold">
        <Lightbulb size={18} className="text-amber-300" aria-hidden="true" /> Suggestions for your products
      </h2>
      {insights.data.length === 0 ? (
        <p className="mt-2 text-sm text-slate-400">Nothing needs your attention right now.</p>
      ) : (
        <ul className="mt-3 divide-y divide-slate-800 text-sm">
          {insights.data.map((insight) => {
            const { text, action, href } = advice(insight);
            return (
              <li key={insight.productId} className="flex flex-wrap items-start justify-between gap-3 py-3">
                <div>
                  <p className="font-medium text-white">{insight.title}</p>
                  <p className="text-slate-400">{text} {action}</p>
                </div>
                <Link href={href} className="shrink-0 text-sky-400 hover:underline">Open</Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
};

export default ProductInsights;
