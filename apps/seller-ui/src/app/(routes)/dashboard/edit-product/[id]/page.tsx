"use client";
import { useQuery } from "@tanstack/react-query";
import ProductForm, { EditableProduct } from "apps/seller-ui/src/shared/modules/product/product-form";
import axiosInstance from "apps/seller-ui/src/utils/axiosInstance";
import Link from "next/link";
import { useParams } from "next/navigation";

const Page = () => {
  const { id } = useParams<{ id: string }>();
  const { data: product, isLoading, error } = useQuery({
    queryKey: ["seller-product", id],
    queryFn: async (): Promise<EditableProduct> => {
      const res = await axiosInstance.get(`/product/api/seller/products/${encodeURIComponent(id)}`);
      return res.data.product;
    },
    // Always the stored product (its stock may have changed), and the form is not reset while open.
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
    retry: false,
  });

  if (isLoading) return <p className="p-8 text-gray-400">Loading product…</p>;
  if (error || !product) {
    const notFound = (error as any)?.response?.status === 404;
    return (
      <div className="p-8 text-white">
        <p role="alert">{notFound ? "This product does not exist, or it was deleted." : "The product could not be loaded. Please try again."}</p>
        <Link href="/dashboard/all-products" className="mt-4 inline-block text-[#80Deea]">
          Back to All Products
        </Link>
      </div>
    );
  }
  return <ProductForm key={product.id} product={product} />;
};

export default Page;
