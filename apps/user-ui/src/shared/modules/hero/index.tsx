"use client";

import Link from "next/link";
import React from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, ShieldCheck, ShoppingBag, Store, Truck } from "lucide-react";
import { fetchProductPage } from "apps/user-ui/src/api/catalog";
import ProductImage from "apps/user-ui/src/shared/components/product-image";

/** Best-selling products that have a photo, shown beside the headline. */
const useShowcase = () =>
  useQuery({
    queryKey: ["hero-showcase"],
    queryFn: () => fetchProductPage("sort=top_sales&limit=12"),
    select: (page) => page.products.filter((product) => product.images[0]?.url).slice(0, 3),
    staleTime: 5 * 60 * 1000,
  });

const Hero = () => {
  const showcase = useShowcase();
  const products = showcase.data ?? [];

  return (
    <section
      aria-labelledby="hero-heading"
      className="bg-gradient-to-br from-brand-dark via-brand to-brand-light text-white"
    >
      <div className="md:w-[80%] w-[90%] mx-auto py-16 md:py-24 grid md:grid-cols-2 gap-12 items-center">
        <div>
          <p className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1 text-sm">
            <Store size={16} aria-hidden="true" />
            Shops from across Nigeria, in one place
          </p>
          <h1
            id="hero-heading"
            className="mt-5 font-Poppins text-4xl md:text-6xl font-bold leading-tight"
          >
            Shop smarter, <br />
            <span className="text-amber-300">buy with confidence</span>
          </h1>
          <p className="mt-5 text-lg text-white/80 max-w-md">
            Discover products from trusted sellers and pay securely online with Paystack or
            on delivery where the seller offers it.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link
              href="/products"
              className="inline-flex items-center gap-2 rounded-md bg-white px-6 py-3 font-semibold text-brand hover:bg-amber-50"
            >
              Shop now <ArrowRight size={18} aria-hidden="true" />
            </Link>
            <Link
              href="/offers"
              className="inline-flex items-center gap-2 rounded-md border border-white/40 px-6 py-3 font-semibold hover:bg-white/10"
            >
              See offers
            </Link>
          </div>
          <ul className="mt-10 grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm text-white/85">
            <li className="flex items-center gap-2">
              <ShieldCheck size={18} className="text-amber-300" aria-hidden="true" />
              Secure payments with Paystack
            </li>
            <li className="flex items-center gap-2">
              <Truck size={18} className="text-amber-300" aria-hidden="true" />
              Track every order to your door
            </li>
          </ul>
        </div>

        <div className="hidden md:block" aria-hidden={products.length === 0}>
          {products.length > 0 ? (
            <div className="grid grid-cols-2 grid-rows-2 gap-4 h-[420px]">
              {products.map((product, index) => (
                <Link
                  key={product.id}
                  href={`/product/${product.slug}`}
                  className={`group relative overflow-hidden rounded-2xl bg-white/10 ${
                    index === 0 ? "row-span-2" : ""
                  }`}
                >
                  <ProductImage
                    src={product.images[0].url}
                    alt={product.title}
                    tone="dark"
                    className="h-full w-full object-cover group-hover:scale-105 transition-transform duration-300"
                  />
                  <span className="absolute bottom-0 inset-x-0 bg-gradient-to-t from-black/70 to-transparent p-3 text-sm font-medium line-clamp-1">
                    {product.title}
                  </span>
                </Link>
              ))}
            </div>
          ) : (
            <div className="mx-auto flex h-[360px] w-[360px] items-center justify-center rounded-full bg-white/10">
              <div className="flex h-[240px] w-[240px] items-center justify-center rounded-full bg-white/10">
                <ShoppingBag size={96} strokeWidth={1.25} className="text-amber-300" />
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
};

export default Hero;
