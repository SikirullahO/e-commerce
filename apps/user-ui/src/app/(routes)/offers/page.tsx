import type { Metadata } from "next";
import React, { Suspense } from "react";
import ProductBrowser from "apps/user-ui/src/shared/modules/catalog/product-browser";

export const metadata: Metadata = { title: "Offers | Ebuy" };

const OffersPage = () => (
  <Suspense>
    <ProductBrowser title="Offers" offersOnly />
  </Suspense>
);

export default OffersPage;
