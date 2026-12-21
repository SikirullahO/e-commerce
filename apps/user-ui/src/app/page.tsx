"use client";

import React from "react";
import Hero from "../shared/modules/hero";
import SectionTitle from "../shared/components/section/section-title";
import { useQuery } from "@tanstack/react-query";
import axiosInstance from "../utils/axiosInstance";
import ProductCard from "../shared/components/cards/product-card";
import RecommendedProducts from "../shared/modules/recommendations/recommended-products";
import useUser from "../hooks/useUser";
import { fetchForYou, fetchTrending, recommendationKeys } from "../api/recommendations";

const Page = () => {
  const { user, isLoading: userLoading } = useUser();
  const { data: latestProducts, isLoading: latestLoading } = useQuery({
    queryKey: ["latest-products"],
    queryFn: async () => {
      const res = await axiosInstance.get(
        "/product/api/get-all-products?page=1&limit=10&type=latest",
      );
      return res.data.products;
    },
  });

  return (
    <div className="bg-[#f5f5f5]">
      <Hero />
      <div className="md:w-[80%] w-[90%] my-10 m-auto">
        {/* Signed in: picked from their activity; otherwise what is popular now. */}
        {!userLoading &&
          (user ? (
            <RecommendedProducts title="Recommended for you" queryKey={recommendationKeys.forYou} fetcher={() => fetchForYou(10)} />
          ) : (
            <RecommendedProducts title="Trending now" queryKey={recommendationKeys.trending} fetcher={() => fetchTrending(10)} />
          ))}

        <div className="my-8 block">
          <SectionTitle title="Latest Products" />
        </div>

        {!latestLoading && latestProducts?.length > 0 && (
          <div className="m-auto grid grid-cols-1 sm:grid-cols-3 md:grid-cols-4 2xl:grid-cols-5 gap-5">
            {latestProducts.map((product: any) => (
              <ProductCard key={product.id} product={product} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

export default Page;
