"use client";

import React from "react";
import { useQuery } from "@tanstack/react-query";
import ProductCard from "apps/user-ui/src/shared/components/cards/product-card";
import SectionTitle from "apps/user-ui/src/shared/components/section/section-title";
import { reasonText, RecommendedProduct } from "apps/user-ui/src/api/recommendations";

/**
 * A titled row of recommended products, each with the reason it is shown.
 * Renders nothing when there is nothing to recommend (never placeholders).
 */
const RecommendedProducts = ({
  title,
  queryKey,
  fetcher,
  enabled = true,
  columns = "sm:grid-cols-3 md:grid-cols-4 2xl:grid-cols-5",
}: {
  title: string;
  queryKey: readonly unknown[];
  fetcher: () => Promise<RecommendedProduct[]>;
  enabled?: boolean;
  columns?: string;
}) => {
  const products = useQuery({ queryKey, queryFn: fetcher, enabled, staleTime: 60_000 });
  // Nothing until there is something to show, so an empty row never flashes in and out.
  if (!enabled || !products.data || products.data.length === 0) return null;

  return (
    <section aria-label={title} className="my-10">
      <div className="mb-6">
        <SectionTitle title={title} />
      </div>
      <div className={`m-auto grid grid-cols-1 gap-5 ${columns}`}>
        {products.data.map((product) => (
          <div key={product.id} className="flex flex-col">
            <ProductCard product={product} />
            <p className="mt-1 px-1 text-xs text-gray-500">{reasonText(product.recommendation)}</p>
          </div>
        ))}
      </div>
    </section>
  );
};

export default RecommendedProducts;
