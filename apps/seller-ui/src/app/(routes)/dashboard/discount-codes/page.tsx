"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import DeleteDiscountCodeModal from "apps/seller-ui/src/shared/components/modals/delete.discount-codes";
import axiosInstance from "apps/seller-ui/src/utils/axiosInstance";
import { AxiosError } from "axios";
import { ChevronRight, Plus, Trash, X } from "lucide-react";
import Link from "next/link";
import Input from "packages/components/input";
import React, { useState } from "react";
import { Controller, useForm } from "react-hook-form";
import toast from "react-hot-toast";

const MAX_DISCOUNT_CODES = 8;

const errorMessage = (error: unknown, fallback: string) =>
  (error as AxiosError<{ message?: string }>)?.response?.data?.message || fallback;

const money = (amount: number, currency?: string | null) =>
  new Intl.NumberFormat("en-NG", { style: "currency", currency: currency || "NGN" }).format(amount);

const Page = () => {
  const [showModal, setShowModal] = useState(false);
  const [selectedDiscount, setSelectedDiscount] = useState<any>();
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const queryClient = useQueryClient();

  const { data: discountCodes = [], isLoading } = useQuery({
    queryKey: ["shop-discounts"],
    queryFn: async () => {
      const res = await axiosInstance.get("/product/api/get-discount-codes");
      return res?.data?.discount_codes || [];
    },
  });

  const {
    register,
    handleSubmit,
    control,
    reset,
    watch,
    formState: { errors },
  } = useForm({
    defaultValues: {
      public_name: "",
      discountType: "percentage",
      discountValue: "",
      discountCode: "",
    },
  });

  const createDiscountCodeMutation = useMutation({
    mutationFn: async (data: any) => {
      await axiosInstance.post("/product/api/create-discount-code", data);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["shop-discounts"] });
      reset();
      setShowModal(false);
      toast.success("Discount code created.");
    },
  });
  const discountType = watch("discountType");

  const closeCreate = () => {
    setShowModal(false);
    createDiscountCodeMutation.reset();
  };

  const deleteDiscountCodeMutation = useMutation({
    mutationFn: async (discountId: string) => {
      await axiosInstance.delete(
        `/product/api/delete-discount-code/${discountId}`,
      );
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["shop-discounts"] });
      setShowDeleteModal(false);
    },
    onError: (error) => toast.error(errorMessage(error, "The discount code could not be deleted. Please try again.")),
  });

  const handleDeleteClick = async (discount: any) => {
    setSelectedDiscount(discount);
    setShowDeleteModal(true);
  };

  const onSubmit = (data: any) => {
    if (discountCodes.length >= MAX_DISCOUNT_CODES) {
      toast.error(`You can have at most ${MAX_DISCOUNT_CODES} discount codes. Delete one to add another.`);
      return;
    }
    createDiscountCodeMutation.mutate(data);
  };

  return (
    <div className="w-full min-h-screen p-8">
      <div className="flex justify-between items-center mb-1">
        <h2 className="text-2xl text-white font-semibold">Discount Codes</h2>
        <button
          type="button"
          className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-lg flex items-center gap-2"
          onClick={() => setShowModal(true)}
        >
          <Plus size={18} aria-hidden /> Create Discount
        </button>
      </div>
      {/* Breadcrumbs */}
      <nav aria-label="Breadcrumb" className="flex items-center text-white">
        <Link href={"/dashboard"} className="text-[#80Deea] cursor-pointer">
          Dashboard
        </Link>
        <ChevronRight size={20} className="opacity-[.8]" aria-hidden />
        <span aria-current="page">Discount Codes</span>
      </nav>

      <div className="mt-8 bg-gray-900 p-6 rounded-lg shadow-lg">
        <h3 className="text-lg font-semibold text-white mb-4">
          Your Discount Codes
        </h3>
        {isLoading ? (
          <p className="text-gray-400 text-center">Loading discounts ...</p>
        ) : (
          <table className="w-full text-white">
            <thead>
              <tr className="border-b border-gray-800">
                <th className="p-3 text-left">Title</th>
                <th className="p-3 text-left">Type</th>
                <th className="p-3 text-left">Value</th>
                <th className="p-3 text-left">Code</th>
                <th className="p-3 text-left">Actions</th>
              </tr>
            </thead>
            <tbody>
              {discountCodes?.map((discount: any) => (
                <tr
                  key={discount?.id}
                  className="border-b border-gray-800 hover:bg-gray-800 transition"
                >
                  <td className="p-3">{discount?.public_name}</td>
                  <td className="p-3 capitalize">
                    {discount.discountType === "percentage"
                      ? "Percentage (%)"
                      : `Flat amount (${discount.currency ?? "NGN"})`}
                  </td>
                  <td className="p-3">
                    {discount.discountType === "percentage"
                      ? `${discount.discountValue}%`
                      : money(discount.discountValue, discount.currency)}
                  </td>
                  <td className="p-3">{discount.discountCode}</td>
                  <td className="p-3">
                    <button
                      type="button"
                      onClick={() => handleDeleteClick(discount)}
                      aria-label={`Delete ${discount.discountCode}`}
                      className="text-red-400 hover:text-red-300 transition"
                    >
                      <Trash size={18} aria-hidden />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {!isLoading && discountCodes?.length === 0 && (
          <p className="text-gray-400 w-full pt-4 block text-center">
            No Discount Codes Available!
          </p>
        )}
      </div>

      {/* Create Discount modal */}
      {showModal && (
        <div
          className="fixed top-0 left-0 w-full h-full bg-black bg-opacity-50 flex items-center justify-center z-50"
          onKeyDown={(event) => event.key === "Escape" && closeCreate()}
        >
          <div role="dialog" aria-modal="true" aria-labelledby="create-discount-title" className="bg-gray-800 p-6 rounded-lg w-[450px] shadow-lg">
            <div className="flex justify-between items-center border-b border-gray-700 pb-3">
              <h3 id="create-discount-title" className="text-xl text-white">Create Discount Code</h3>
              <button
                type="button"
                onClick={closeCreate}
                aria-label="Close"
                className="text-gray-400 hover:text-white"
              >
                <X size={22} aria-hidden />
              </button>
            </div>

            <form onSubmit={handleSubmit(onSubmit)} className="mt-4">
              {/* Title */}
              <Input
                label="Title (Public Name)"
                autoFocus
                {...register("public_name", { required: "Title is required" })}
              />
              {errors.public_name && (
                <p className="text-red-500 text-xs mt-1">
                  {errors.public_name.message}
                </p>
              )}

              {/* Discount Type */}
              <div className="mt-2">
                <label htmlFor="discount-type" className="block font-semibold text-gray-300 mb-1">
                  Discount Type
                </label>
                <Controller
                  name="discountType"
                  control={control}
                  render={({ field }) => (
                    <select
                      {...field}
                      id="discount-type"
                      className="w-full border outline-none border-gray-700 bg-transparent"
                    >
                      <option value="percentage" className="bg-black">Percentage (%)</option>
                      <option value="flat" className="bg-black">Flat amount (₦)</option>
                    </select>
                  )}
                />
              </div>

              {/* Discount Value */}
              <div className="mt-2">
                <Input
                  label={discountType === "flat" ? "Amount off (₦)" : "Percentage off"}
                  inputMode="decimal"
                  {...register("discountValue", {
                    required: "Value is required",
                    validate: (value) => {
                      const amount = Number(value);
                      if (!Number.isFinite(amount) || amount <= 0) return "Enter a number above 0";
                      if (discountType === "percentage" && amount > 100) return "A percentage can be at most 100";
                      return true;
                    },
                  })}
                />
                {errors.discountValue && (
                  <p className="text-red-500 text-xs mt-1">{errors.discountValue.message}</p>
                )}
              </div>

              {/* Discount Code */}
              <div className="mt-2">
                <Input
                  label="Discount Code"
                  placeholder="e.g. LAUNCH10"
                  {...register("discountCode", {
                    required: "Discount Code is required",
                  })}
                />
                {errors.discountCode && (
                  <p className="text-red-500 text-xs mt-1">{errors.discountCode.message}</p>
                )}
              </div>
              <button
                type="submit"
                disabled={createDiscountCodeMutation.isPending}
                className="mt-4 w-full bg-blue-600 hover:bg-blue-700 text-white py-2 rounded-md font-semibold flex items-center justify-center gap-2"
              >
                <Plus size={18} aria-hidden />
                {createDiscountCodeMutation?.isPending
                  ? "Creating ... "
                  : "Create"}
              </button>
              {createDiscountCodeMutation.isError && (
                <p role="alert" className="text-red-400 text-sm mt-2">
                  {errorMessage(createDiscountCodeMutation.error, "The discount code could not be created. Please try again.")}
                </p>
              )}
            </form>
          </div>
        </div>
      )}

      {showDeleteModal && selectedDiscount && (
        <DeleteDiscountCodeModal
          discount={selectedDiscount}
          onClose={() => setShowDeleteModal(false)}
          onConfirm={() =>
            deleteDiscountCodeMutation.mutate(selectedDiscount?.id)
          }
          pending={deleteDiscountCodeMutation.isPending}
        />
      )}
    </div>
  );
};

export default Page;
