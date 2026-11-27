import axiosInstance from "apps/user-ui/src/utils/axiosInstance";
import React from "react";

const fetchProductDetails = async (slug: string) => {
  const response = await axiosInstance.get(`/product/api/get-product/${slug}`);
  return response.data.product;
};

export async function generateMetadata({
  params,
}: {
  params: { slug: string };
}): Promise<Metadata> {
  const product = await fetchProductDetails(params.slug);

  return {
    title: `${product?.title} | Becodemy Marketplace`,
    description:
      product?.short_description ||
      "Discover high-quality products on Becodemy Marketplace.",
    openGraph: {
      title: product?.title,
      description: product?.short_description || "",
      images: [product?.images?.[0]?.url || "/default-image.jpg"],
      type: "website",
    },
    twitter: {
      card: "summary_large_image",
      title: product?.title,
      description: product?.short_description || "",
      images: [product?.images?.[0]?.url || "/default-image.jpg"],
    },
  };
}

const Page = async ({ params }: { params: { slug: string } }) => {
  const productDetails = await fetchProductDetails(params?.slug);

  return <ProductDetails productDetails={productDetails} />
};

export default Page;
