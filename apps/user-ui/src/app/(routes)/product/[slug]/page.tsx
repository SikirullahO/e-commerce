import type { Metadata } from "next";
import { notFound } from "next/navigation";
import ProductDetails from "apps/user-ui/src/shared/modules/product/product-details";
import { serverApiBase } from "apps/user-ui/src/utils/server-api";

type PageProps = { params: Promise<{ slug: string }> };

const SITE_NAME = "Ebuy";

const fetchProductDetails = async (slug: string) => {
  const response = await fetch(
    `${serverApiBase()}/product/api/get-product/${encodeURIComponent(slug)}`,
    { cache: "no-store" },
  );
  if (response.status === 404) return null;
  if (!response.ok) {
    throw new Error(`Failed to load product (${response.status})`);
  }
  const data = await response.json();
  return data.product ?? null;
};

export async function generateMetadata({
  params,
}: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const product = await fetchProductDetails(slug);
  if (!product) {
    return { title: `Product not found | ${SITE_NAME}` };
  }

  const image = product.images?.[0]?.url;
  const description =
    product.short_description ||
    `Discover high-quality products on ${SITE_NAME}.`;

  return {
    title: `${product.title} | ${SITE_NAME}`,
    description,
    openGraph: {
      title: product.title,
      description,
      images: image ? [image] : [],
      type: "website",
    },
    twitter: {
      card: "summary_large_image",
      title: product.title,
      description,
      images: image ? [image] : [],
    },
  };
}

const Page = async ({ params }: PageProps) => {
  const { slug } = await params;
  const product = await fetchProductDetails(slug);
  if (!product) notFound();

  return <ProductDetails product={product} />;
};

export default Page;
