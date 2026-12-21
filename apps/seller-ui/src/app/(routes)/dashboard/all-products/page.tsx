"use client";
import React, { useMemo, useState } from "react";
import {
  useReactTable,
  getCoreRowModel,
  getFilteredRowModel,
  flexRender,
} from "@tanstack/react-table";

import {
  Search,
  Trash,
  Pencil,
  RotateCcw,
  ExternalLink,
  Plus,
  Star,
  ChevronRight,
  ImageOff,
} from "lucide-react";

import Link from "next/link";
import toast from "react-hot-toast";

import axiosInstance from "apps/seller-ui/src/utils/axiosInstance";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Image from "next/image";
import DeleteConfirmationModal from "apps/seller-ui/src/shared/components/modals/delete.confirmation.modal";
import { fetchOwnShop, SHOP_QUERY_KEY } from "apps/seller-ui/src/shared/modules/shop/shop-api";

const DEFAULT_LOW_STOCK_THRESHOLD = 10;
const STOREFRONT = (process.env.NEXT_PUBLIC_USER_UI_LINK || "http://localhost:3000").replace(/\/+$/, "");
const storefrontLink = (slug: string) => `${STOREFRONT}/product/${encodeURIComponent(slug)}`;

const errorMessage = (error: any, fallback: string) => error?.response?.data?.message || fallback;

const money = (amount: number, currency = "NGN") =>
  new Intl.NumberFormat("en-NG", { style: "currency", currency }).format(amount);

const fetchProducts = async () => {
  const response = await axiosInstance.get("/product/api/get-shop-products");
  return response?.data?.products;
};

const deleteProduct = async (productId: string) => {
  await axiosInstance.delete(`/product/api/delete-product/${productId}`);
};

const restoreProduct = async (productId: string) => {
  await axiosInstance.put(`/product/api/restore-product/${productId}`);
};

const ProductList = () => {
  const [globalFilter, setGlobalFilter] = useState("");
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [selectedProduct, setSelectedProduct] = useState<any>();

  const queryClient = useQueryClient();
  // The seller's own low-stock threshold, from Settings.
  const shop = useQuery({ queryKey: SHOP_QUERY_KEY, queryFn: fetchOwnShop });
  const lowStockThreshold = shop.data?.lowStockThreshold ?? DEFAULT_LOW_STOCK_THRESHOLD;

  const { data: products = [], isLoading } = useQuery({
    queryKey: ["shop-products"],
    queryFn: fetchProducts,
    staleTime: 1000 * 60 * 5, // 5 minutes
  });

  // Delete product mutation
  const deleteMutation = useMutation({
    mutationFn: deleteProduct,

    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["shop-products"] });
      setShowDeleteModal(false);
    },
    onError: (error) => toast.error(errorMessage(error, "The product could not be deleted. Please try again.")),
  });

  //   Restore product mutation
  const restoreMutation = useMutation({
    mutationFn: restoreProduct,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["shop-products"] });
      setShowDeleteModal(false);
    },
    onError: (error) => toast.error(errorMessage(error, "The product could not be restored. Please try again.")),
  });

  const columns = useMemo(
    () => [
      {
        accessorKey: "image",
        header: "Image",
        cell: ({ row }: any) => {
          const url = row.original.images[0]?.url;
          // Products can be saved without a photo: show a placeholder.
          if (!url) {
            return (
              <span className="flex w-12 h-12 items-center justify-center rounded-md bg-slate-800 text-slate-500">
                <ImageOff size={18} aria-hidden="true" />
                <span className="sr-only">No photo</span>
              </span>
            );
          }
          return (
            <Image
              src={url}
              alt={row.original.title}
              width={200}
              height={200}
              // ImageKit already serves sized, compressed images.
              unoptimized
              className="w-12 h-12 rounded-md object-cover"
            />
          );
        },
      },
      {
        accessorKey: "name",
        header: "Product Name",
        cell: ({ row }: any) => {
          const truncatedTitle =
            row.original.title.length > 25
              ? `${row.original.title.substring(0, 25)}...`
              : row.original.title;

          const link = (
            <Link
              href={storefrontLink(row.original.slug)}
              className=" text-blue-600 hover:underline"
              title={row.original.title}
            >
              {truncatedTitle}
            </Link>
          );
          // An admin took it down: buyers cannot see it until Ebuy restores it.
          if (row.original.removedAt) {
            return (
              <div>
                <span title={row.original.title}>{truncatedTitle}</span>
                <span className="mt-1 block max-w-xs text-xs text-red-400">
                  Taken down by Ebuy: {row.original.removalReason}
                </span>
              </div>
            );
          }
          return link;
        },
      },
      {
        accessorKey: "price",
        header: "Price",
        cell: ({ row }: any) => (
          <span>{money(row.original.sale_price, row.original.currency)}</span>
        ),
      },

      {
        accessorKey: "stock",
        header: "Stock",
        cell: ({ row }: any) => (
          <span
            className={
              row.original.stock <= lowStockThreshold ? "text-red-400" : "text-white"
            }
          >
            {row.original.stock} left
            {row.original.stock <= lowStockThreshold && (
              <span className="ml-2 rounded bg-red-500/15 px-1.5 py-0.5 text-xs">
                {row.original.stock === 0 ? "Out of stock" : "Low stock"}
              </span>
            )}
          </span>
        ),
      },
      {
        accessorKey: "category",
        header: "Category",
      },
      {
        accessorKey: "totalSales",
        header: "Total Sales",
        cell: ({ row }: any) => (
          <span className="text-white">{row.original.totalSales ?? 0}</span>
        ),
      },
      {
        accessorKey: "ratings",
        header: "Rating",
        cell: ({ row }: any) =>
          row.original.ratings > 0 ? (
            <div className="flex items-center gap-1 text-yellow-400">
              <Star fill="#facc15" size={16} />{" "}
              <span className="text-white">{row.original.ratings.toFixed(1)}</span>
            </div>
          ) : (
            <span className="text-gray-400">No ratings yet</span>
          ),
      },
      {
        header: "Actions",
        cell: ({ row }: any) => (
          <div className="flex gap-3">
            {!row.original.removedAt && !row.original.isDeleted && (
              <a
                href={storefrontLink(row.original.slug)}
                target="_blank"
                rel="noreferrer"
                aria-label={`View ${row.original.title} in the store`}
                className="text-blue-400 hover:text-blue-300 transition"
              >
                <ExternalLink size={18} aria-hidden />
              </a>
            )}
            {!row.original.isDeleted && (
              <Link
                href={`/dashboard/edit-product/${row.original.id}`}
                aria-label={`Edit ${row.original.title}`}
                className="text-yellow-400 hover:text-yellow-300 transition"
              >
                <Pencil size={18} aria-hidden />
              </Link>
            )}
            <button
              type="button"
              className={`${row.original.isDeleted ? "text-green-400 hover:text-green-300" : "text-red-400 hover:text-red-300"} transition`}
              onClick={() => openDeleteModal(row.original)}
              aria-label={`${row.original.isDeleted ? "Restore" : "Delete"} ${row.original.title}`}
            >
              {row.original.isDeleted ? <RotateCcw size={18} aria-hidden /> : <Trash size={18} aria-hidden />}
            </button>
          </div>
        ),
      },
    ],
    [lowStockThreshold],
  );

  const table = useReactTable({
    data: products,
    columns,
    getCoreRowModel: getCoreRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    globalFilterFn: "includesString",
    state: { globalFilter },
    onGlobalFilterChange: setGlobalFilter,
  });

  const openDeleteModal = (product: any) => {
    setSelectedProduct(product);
    setShowDeleteModal(true);
  };

  return (
    <div className="w-full min-h-screen p-8">
      {/* Header */}
      <div className="flex flex-wrap justify-between items-center gap-3 mb-1">
        <h1 className="text-2xl font-semibold text-white">All Products</h1>
        <Link
          href="/dashboard/create-product"
          className="inline-flex items-center gap-2 rounded-md bg-sky-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-sky-500 outline-none focus-visible:ring-2 focus-visible:ring-sky-300"
        >
          <Plus size={16} aria-hidden="true" /> Add product
        </Link>
      </div>

      {/* Breadcrumb */}
      <div className="flex items-center mb-4">
        <Link href={"/dashboard"} className="text-blue-400 cursor-pointer">
          Dashboard
        </Link>
        <ChevronRight size={20} className="text-gray-200" />
        <span className="text-white">All Products</span>
      </div>

      {/* Search Bar */}
      <div className="mb-4 flex items-center bg-gray-900 p-2 rounded-md flex-1">
        <Search size={18} className="text-gray-400 mr-2" />
        <input
          type="text"
          placeholder="Search products..."
          value={globalFilter}
          onChange={(e) => setGlobalFilter(e.target.value)}
          className="w-full bg-transparent text-white focus:outline-none"
        />
      </div>

      {/* Table */}
      <div className="bg-gray-900 rounded-lg overflow-x-auto p-4">
        {isLoading ? (
          <p className="text-center text-white">Loading products...</p>
        ) : (
          <table className="w-full text-white">
            <thead>
              {table.getHeaderGroups().map((headerGroup) => (
                <tr key={headerGroup.id} className="border-b border-gray-800">
                  {headerGroup.headers.map((header) => (
                    <th key={header.id} className="p-3 text-left">
                      {header.isPlaceholder
                        ? null
                        : flexRender(
                            header.column.columnDef.header,
                            header.getContext(),
                          )}
                    </th>
                  ))}
                </tr>
              ))}
            </thead>
            <tbody>
              {table.getRowModel().rows.map((row) => (
                <tr
                  key={row.id}
                  className="hover:bg-gray-900 border-b border-gray-800 transition"
                >
                  {row.getVisibleCells().map((cell) => (
                    <td key={cell.id} className="p-3">
                      {flexRender(
                        cell.column.columnDef.cell,
                        cell.getContext(),
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {showDeleteModal && (
          <DeleteConfirmationModal
            product={selectedProduct}
            onClose={() => setShowDeleteModal(false)}
            onConfirm={() => deleteMutation.mutate(selectedProduct?.id)}
            onRestore={() => restoreMutation.mutate(selectedProduct?.id)}
            pending={deleteMutation.isPending || restoreMutation.isPending}
          />
        )}
      </div>
    </div>
  );
};

export default ProductList;
