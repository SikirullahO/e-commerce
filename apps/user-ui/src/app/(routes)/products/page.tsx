import type { Metadata } from "next";
import React, { Suspense } from "react";
import ProductBrowser from "apps/user-ui/src/shared/modules/catalog/product-browser";

export const metadata: Metadata = { title: "All Products | Ebuy" };

const ProductsPage = () => (
  <Suspense>
    <ProductBrowser title="All Products" />
  </Suspense>
);

export default ProductsPage;
