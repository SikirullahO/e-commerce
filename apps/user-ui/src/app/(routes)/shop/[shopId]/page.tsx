import type { Metadata } from "next";
import ShopProfile from "apps/user-ui/src/shared/modules/shop/shop-profile";
import { serverApiBase } from "apps/user-ui/src/utils/server-api";

type PageProps = { params: Promise<{ shopId: string }> };

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { shopId } = await params;
  try {
    const response = await fetch(
      `${serverApiBase()}/product/api/shops/${encodeURIComponent(shopId)}`,
      { cache: "no-store" },
    );
    if (!response.ok) return { title: "Shop | Ebuy" };
    const { shop } = await response.json();
    return {
      title: `${shop.name} | Ebuy`,
      description: shop.bio ?? `Shop ${shop.name} on Ebuy.`,
    };
  } catch (error) {
    // The page itself reports loading errors; the title falls back.
    console.error("Could not load shop metadata:", error);
    return { title: "Shop | Ebuy" };
  }
}

const ShopPage = async ({ params }: PageProps) => {
  const { shopId } = await params;
  return <ShopProfile shopId={shopId} />;
};

export default ShopPage;
