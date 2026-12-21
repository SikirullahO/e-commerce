"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import DeleteDiscountCodeModal from "apps/seller-ui/src/shared/components/modals/delete.discount-codes";
import axiosInstance from "apps/seller-ui/src/utils/axiosInstance";
import { AxiosError } from "axios";
import { Plus, Trash, X } from "lucide-react";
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

  const {
    data: discountCodes = [],
    isLoading,
    isError,
    error: loadError,
    refetch,
  } = useQuery({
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
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-white">Discount Codes</h1>
          <p className="mt-1 text-sm text-gray-400">
            Codes buyers enter at checkout to get money off your products. You can have up to {MAX_DISCOUNT_CODES}.
          </p>
        </div>
        <button
          type="button"
          className="flex items-center gap-2 rounded-lg bg-sky-600 px-4 py-2 font-medium text-white hover:bg-sky-500 disabled:opacity-50"
          onClick={() => setShowModal(true)}
          disabled={isLoading || isError}
        >
          <Plus size={18} aria-hidden /> Create Discount
        </button>
      </div>

      <section aria-labelledby="discounts-heading" className="mt-6 rounded-lg border border-slate-800 bg-slate-900 p-5">
        <h2 id="discounts-heading" className="mb-4 font-semibold text-white">
          Your Discount Codes
        </h2>
        {isLoading ? (
          <p className="text-sm text-slate-400">Loading discount codes…</p>
        ) : isError ? (
          <div role="alert" className="text-sm text-red-400">
            {errorMessage(loadError, "Your discount codes could not be loaded.")}{" "}
            <button type="button" onClick={() => refetch()} className="text-sky-400 underline">
              Try again
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
          <table className="w-full text-sm text-white">
            <thead className="text-slate-400">
              <tr className="border-b border-slate-800">
                <th scope="col" className="p-3 text-left font-medium">Title</th>
                <th scope="col" className="p-3 text-left font-medium">Type</th>
                <th scope="col" className="p-3 text-left font-medium">Value</th>
                <th scope="col" className="p-3 text-left font-medium">Code</th>
                <th scope="col" className="p-3 text-left font-medium">Actions</th>
              </tr>
            </thead>
            <tbody>
              {discountCodes?.map((discount: any) => (
                <tr
                  key={discount?.id}
                  className="border-b border-slate-800 transition hover:bg-slate-800/50"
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
                  <td className="p-3 font-mono">{discount.discountCode}</td>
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
          </div>
        )}

        {!isLoading && !isError && discountCodes?.length === 0 && (
          <p className="pt-2 text-sm text-slate-400">
            You have no discount codes yet.
          </p>
        )}
      </section>

      {/* Create Discount modal */}
      {showModal && (
        <div
          className="fixed top-0 left-0 w-full h-full bg-black/60 flex items-center justify-center z-50"
          onKeyDown={(event) => event.key === "Escape" && closeCreate()}
        >
          <div role="dialog" aria-modal="true" aria-labelledby="create-discount-title" className="w-[450px] max-w-[calc(100vw-2rem)] rounded-lg border border-slate-800 bg-slate-900 p-6 shadow-lg">
            <div className="flex justify-between items-center border-b border-slate-800 pb-3">
              <h3 id="create-discount-title" className="text-lg font-semibold text-white">Create Discount Code</h3>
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
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white focus:border-sky-500 focus:outline-none"
                    >
                      <option value="percentage">Percentage (%)</option>
                      <option value="flat">Flat amount (₦)</option>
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
                className="mt-4 flex w-full items-center justify-center gap-2 rounded-lg bg-sky-600 py-2 font-medium text-white hover:bg-sky-500 disabled:opacity-50"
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
