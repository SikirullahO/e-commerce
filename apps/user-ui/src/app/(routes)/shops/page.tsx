import type { Metadata } from "next";
import React, { Suspense } from "react";
import ShopBrowser from "apps/user-ui/src/shared/modules/catalog/shop-browser";

export const metadata: Metadata = { title: "All Shops | Ebuy" };

const ShopsPage = () => (
  <Suspense>
    <ShopBrowser />
  </Suspense>
);

export default ShopsPage;
