"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import ImagePlaceHolder, { UploadedImage } from "apps/seller-ui/src/shared/components/image-placeholder";
import { enhancements } from "apps/seller-ui/src/utils/AI.enhancements";
import axiosInstance from "apps/seller-ui/src/utils/axiosInstance";
import { ChevronLeft, Wand, X } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import ColorSelector from "packages/components/color-selector";
import CustomProperties from "packages/components/custom-properties";
import CustomSpecifications from "packages/components/custom-specifications";
import Input from "packages/components/input";
import dynamic from "next/dynamic";
import SizeSelector from "packages/components/size-selector";

import React, { useMemo, useState } from "react";

// Quill accesses `document` when imported, so it must only load in the browser.
const RichTextEditor = dynamic(
  () =>
    import("packages/components/rich-text-editor").then(
      (mod) => mod.RichTextEditor,
    ),
  { ssr: false },
);
import { Controller, useForm } from "react-hook-form";
import toast from "react-hot-toast";

const money = (amount: number, currency?: string | null) =>
  new Intl.NumberFormat("en-NG", { style: "currency", currency: currency || "NGN" }).format(amount);

/** A product as GET /seller/products/:id returns it (the fields the form edits). */
export interface EditableProduct {
  id: string;
  title: string;
  slug: string;
  category: string;
  subCategory: string;
  short_description: string;
  detailed_description: string;
  video_url: string | null;
  brand: string | null;
  warranty: string | null;
  tags: string[];
  colors: string[];
  sizes: string[];
  custom_specifications: { name: string; value: string }[];
  custom_properties: { label: string; values: string[] }[];
  currency: string;
  regular_price: number;
  normal_price: number;
  stock: number;
  cashOnDelivery: "yes" | "no";
  status: "Active" | "Pending" | "Draft";
  discount_codes: string[];
  images: { file_id: string; url: string }[];
}

const formValues = (product: EditableProduct) => ({
  title: product.title,
  short_description: product.short_description,
  tags: product.tags.join(", "),
  warranty: product.warranty ?? "",
  slug: product.slug,
  brand: product.brand ?? "",
  colors: product.colors,
  custom_specifications: product.custom_specifications,
  customProperties: product.custom_properties,
  cash_on_delivery: product.cashOnDelivery,
  category: product.category,
  subCategory: product.subCategory,
  detailed_description: product.detailed_description,
  video_url: product.video_url ?? "",
  regular_price: product.regular_price,
  // Empty when it sells at the regular price, as when it was created.
  sale_price: product.normal_price === product.regular_price ? undefined : product.normal_price,
  stock: product.stock,
  sizes: product.sizes,
  discountCodes: product.discount_codes,
});

/**
 * The seller's product form: creates a product, or edits `product`. While
 * editing, removing an image it already had only takes it off the form; the
 * server deletes the file once the changes are saved.
 */
const ProductForm = ({ product }: { product?: EditableProduct }) => {
  const editing = Boolean(product);
  // New products are priced in naira; an edited one keeps its own currency.
  const currencyLabel = !product || product.currency === "NGN" ? "₦" : product.currency;
  const {
    register,
    control,
    watch,
    setValue,
    handleSubmit,
    formState: { errors, isDirty },
  } = useForm({ defaultValues: product ? formValues(product) : undefined });
  const queryClient = useQueryClient();

  function stripHtml(html: any) {
    const div = document.createElement("div");
    div.innerHTML = html;
    return div.textContent || div.innerText || "";
  }

  const countLetters = (text: string) => {
    return text.replace(/\s+/g, "").length;
  };

  // Up to 8 images; the last slot is empty while there is room for another.
  const MAX_IMAGES = 8;
  const withEmptySlot = (list: UploadedImage[]): (UploadedImage | null)[] =>
    list.length < MAX_IMAGES ? [...list, null] : list;

  const [uploaded, setUploaded] = useState<UploadedImage[]>(
    () => product?.images.map((image) => ({ fileId: image.file_id, file_url: image.url })) ?? [],
  );
  // The images the product already has: removing one waits for the save.
  const [attachedIds] = useState(() => new Set(product?.images.map((image) => image.file_id) ?? []));
  const [uploadingSlot, setUploadingSlot] = useState<number | null>(null);
  const [removing, setRemoving] = useState(false);
  // The image being enhanced: its position, and the effect being previewed.
  const [enhancing, setEnhancing] = useState<number | null>(null);
  const [activeEffect, setActiveEffect] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  // The stock the seller has seen: updated when a sale during editing is reported.
  const [expectedStock, setExpectedStock] = useState(product?.stock ?? 0);
  const imageBusy = uploadingSlot !== null || removing;
  const slots = withEmptySlot(uploaded);

  const router = useRouter();

  const { data, isLoading, isError } = useQuery({
    queryKey: ["categories"],
    queryFn: async () => {
      const res = await axiosInstance.get("/product/api/get-categories");
      return res.data;
    },
    staleTime: 1000 * 60 * 5,
    retry: 2,
  });

  const { data: discountCodes = [], isLoading: discountLoading } = useQuery({
    queryKey: ["shop-discounts"],
    queryFn: async () => {
      const res = await axiosInstance.get("/product/api/get-discount-codes");
      return res?.data?.discount_codes || [];
    },
  });

  const categories = data?.categories || [];
  const subCategoriesData = useMemo(() => data?.subCategories || {}, [data]);
  const selectedCategory = watch("category");
  const regularPrice = watch("regular_price");

  const subcategories = useMemo(() => {
    return selectedCategory ? subCategoriesData[selectedCategory] || [] : [];
  }, [selectedCategory, subCategoriesData]);

  const submitProduct = async (data: any, status: "Active" | "Draft") => {
    if (loading) return;
    if (imageBusy) {
      toast.error("Please wait for the image to finish uploading.");
      return;
    }
    if (uploaded.length === 0) {
      toast.error("Add at least one product image.");
      return;
    }
    const body = {
      ...data,
      // An empty sale price means the product sells at its regular price.
      sale_price: data.sale_price === undefined || Number.isNaN(data.sale_price) ? undefined : data.sale_price,
      images: uploaded,
      status,
    };
    try {
      setLoading(true);
      if (product) {
        // The stock as it was when editing began: a sale since then is never overwritten.
        await axiosInstance.put(`/product/api/seller/products/${product.id}`, { ...body, expected_stock: expectedStock });
        toast.success(status === "Draft" && product.status !== "Draft" ? "Moved to drafts." : "Changes saved.");
      } else {
        await axiosInstance.post("/product/api/create-product", body);
        toast.success(status === "Draft" ? "Draft saved." : "Product created.");
      }
      await queryClient.invalidateQueries({ queryKey: ["shop-products"] });
      router.push("/dashboard/all-products");
    } catch (error: any) {
      toast.error(
        error?.response?.data?.message ||
          (product ? "The changes could not be saved. Please try again." : "Failed to create product. Please try again."),
      );
      // The stock changed meanwhile and the message gave the real number: the next save may set the seller's own.
      const details = error?.response?.data?.details;
      if (product && details?.code === "stock_changed" && Number.isInteger(details.stock)) {
        setExpectedStock(details.stock);
      }
    } finally {
      setLoading(false);
    }
  };

  const convertFileToBase64 = (file: File) => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.readAsDataURL(file);
      reader.onload = () => resolve(reader.result);
      reader.onerror = (error) => reject(error);
    });
  };

  const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

  const handleImageChange = async (file: File, slot: number) => {
    if (imageBusy) return;
    if (file.size > MAX_IMAGE_BYTES) {
      toast.error("That image is larger than 5 MB. Please choose a smaller one.");
      return;
    }
    setUploadingSlot(slot);
    try {
      const fileName = await convertFileToBase64(file);
      const response = await axiosInstance.post("/product/api/upload-product-image", { fileName });
      setUploaded((current) => [...current, { fileId: response.data.fileId, file_url: response.data.file_url }]);
    } catch (error: any) {
      toast.error(error?.response?.data?.message || "The image could not be uploaded. Please try again.");
    } finally {
      setUploadingSlot(null);
    }
  };

  const handleRemoveImage = async (index: number) => {
    const image = uploaded[index];
    if (!image || imageBusy) return;
    if (attachedIds.has(image.fileId)) {
      setUploaded((current) => current.filter((item) => item.fileId !== image.fileId));
      return;
    }
    setRemoving(true);
    try {
      await axiosInstance.delete("/product/api/delete-product-image", { data: { fileId: image.fileId } });
      setUploaded((current) => current.filter((item) => item.fileId !== image.fileId));
    } catch (error: any) {
      toast.error(error?.response?.data?.message || "The image could not be removed. Please try again.");
    } finally {
      setRemoving(false);
    }
  };

  // ImageKit applies an effect from the address (?tr=...), so a preview is the
  // stored image's address plus one effect; nothing is saved until "Use".
  const baseImageUrl = (url: string) => url.split("?")[0];
  const enhancedImage = enhancing === null ? null : uploaded[enhancing];
  const previewUrl = enhancedImage
    ? activeEffect
      ? `${baseImageUrl(enhancedImage.file_url)}?tr=${activeEffect}`
      : enhancedImage.file_url
    : "";

  const openEnhance = (index: number) => {
    setActiveEffect(null);
    setEnhancing(index);
  };
  const closeEnhance = () => {
    setEnhancing(null);
    setActiveEffect(null);
  };
  const applyEnhancedImage = () => {
    if (enhancing === null || !activeEffect) return;
    const fileId = uploaded[enhancing]?.fileId;
    setUploaded((current) =>
      current.map((item) => (item.fileId === fileId ? { ...item, file_url: previewUrl } : item)),
    );
    closeEnhance();
  };

  const onSubmit = (data: any) => submitProduct(data, "Active");
  // Leaving an edit drops unsaved changes, so ask first.
  const confirmLeave = (event: React.MouseEvent) => {
    const imagesChanged =
      uploaded.length !== attachedIds.size || uploaded.some((image) => !attachedIds.has(image.fileId));
    if ((isDirty || imagesChanged) && !window.confirm("Leave without saving your changes?")) event.preventDefault();
  };
  const handleSaveDraft = handleSubmit((data) => submitProduct(data, "Draft"));

  return (
    <form
      className="w-full p-8 text-white"
      onSubmit={handleSubmit(onSubmit)}
    >
      <h1 className="text-2xl font-semibold text-white">
        {editing ? "Edit Product" : "Create Product"}
      </h1>
      <p className="mt-1 text-sm text-gray-400">
        {!editing
          ? "Add photos and details. Publish it now, or save a draft to finish later."
          : product?.status === "Draft"
            ? "This draft is hidden from buyers until you publish it."
            : "Changes show on your storefront as soon as you save them."}
      </p>
      {editing && (
        <Link href="/dashboard/all-products" onClick={confirmLeave} className="mt-2 inline-flex items-center gap-1 text-sm text-sky-400 hover:underline">
          <ChevronLeft size={16} aria-hidden /> Back to all products
        </Link>
      )}

      {/* Content Layout */}
      <div className="mt-6 flex w-full flex-col gap-6 md:flex-row md:items-start">
        {/* Left side - Image upload section */}
        <section aria-label="Product images" className="rounded-lg border border-slate-800 bg-slate-900 p-5 md:w-[35%]">
          <ImagePlaceHolder
            key={slots[0]?.fileId ?? "empty"}
            size="765 x 850"
            image={slots[0]}
            position={1}
            uploading={uploadingSlot === 0}
            busy={imageBusy}
            onImageChange={(file) => handleImageChange(file, 0)}
            onRemove={() => handleRemoveImage(0)}
            onEnhance={() => openEnhance(0)}
          />

          <div className="grid grid-cols-2 gap-3 mt-4">
            {slots.slice(1).map((image, i) => (
              <ImagePlaceHolder
                key={image?.fileId ?? "empty"}
                size="765 x 850"
                small
                image={image}
                position={i + 2}
                uploading={uploadingSlot === i + 1}
                busy={imageBusy}
                onImageChange={(file) => handleImageChange(file, i + 1)}
                onRemove={() => handleRemoveImage(i + 1)}
                onEnhance={() => openEnhance(i + 1)}
              />
            ))}
          </div>
        </section>

        {/* Right side - form inputs */}
        <section aria-label="Product details" className="rounded-lg border border-slate-800 bg-slate-900 p-5 md:w-[65%]">
          <div className="flex w-full flex-col gap-6 lg:flex-row">
            {/* Product Title Input */}
            <div className="lg:w-1/2">
              <Input
                label="Product Title *"
                placeholder="Enter product title"
                {...register("title", { required: "Title is required" })}
              />
              {errors.title && (
                <p className="text-red-500 text-xs mt-1">
                  {errors.title.message as string}
                </p>
              )}

              <div className="mt-2">
                <Input
                  type="textarea"
                  rows={7}
                  cols={10}
                  label="Short Description * (Max 150 words)"
                  placeholder="Enter product description for quick view"
                  {...register("short_description", {
                    required: "Short description is required",
                    validate: (value) => {
                      const wordCount = value.trim().split(/\s+/).length;
                      return (
                        wordCount <= 150 ||
                        `Description cannot exceed 150 words (Current: ${wordCount})`
                      );
                    },
                  })}
                />
                {errors.short_description && (
                  <p className="text-red-500 text-xs mt-1">
                    {errors.short_description.message as string}
                  </p>
                )}
              </div>

              <div className="mt-2">
                <Input
                  label="Tags *"
                  placeholder="apple, flagship"
                  {...register("tags", {
                    required: "Separate related tags with commas.",
                  })}
                />
                {errors.tags && (
                  <p className="text-red-500 text-xs mt-1">
                    {errors.tags.message as string}
                  </p>
                )}
              </div>

              <div className="mt-2">
                <Input
                  label="Warranty *"
                  placeholder="1 Year / No Warranty"
                  {...register("warranty", {
                    required: "Warranty information is required.",
                  })}
                />
                {errors.warranty && (
                  <p className="text-red-500 text-xs mt-1">
                    {errors.warranty.message as string}
                  </p>
                )}
              </div>

              <div className="mt-2">
                <Input
                  label="Slug *"
                  placeholder="product-slug"
                  // Orders and shared links use it, so it stays once the product exists.
                  readOnly={editing}
                  aria-describedby={editing ? "product-slug-fixed" : undefined}
                  className={editing ? "opacity-70 cursor-not-allowed" : ""}
                  {...register("slug", editing ? {} : {
                    required: "Slug is required",
                    pattern: {
                      value: /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
                      message:
                        "Use lowercase letters and numbers, with single hyphens between words (e.g. red-running-shoes).",
                    },
                    minLength: {
                      value: 3,
                      message: "Slug must be at least 3 characters long.",
                    },
                    maxLength: {
                      value: 50,
                      message: "Slug cannot exceed 50 characters.",
                    },
                  })}
                />
                {editing && (
                  <p id="product-slug-fixed" className="text-gray-400 text-xs mt-1">
                    The slug cannot change: orders and shared links use it.
                  </p>
                )}
                {errors.slug && (
                  <p className="text-red-500 text-xs mt-1">
                    {errors.slug.message as string}
                  </p>
                )}
              </div>

              <div className="mt-2">
                <Input
                  label="Brand"
                  placeholder="Apple"
                  {...register("brand")}
                />
                {errors.brand && (
                  <p className="text-red-500 text-xs mt-1">
                    {errors.brand.message as string}
                  </p>
                )}
              </div>

              <div className="mt-2">
                <ColorSelector control={control} errors={errors} />
              </div>

              <div className="mt-2">
                <CustomSpecifications control={control} errors={errors} />
              </div>

              <div className="mt-2">
                <CustomProperties control={control} errors={errors} />
              </div>

              <div className="mt-2">
                <label htmlFor="product-cash-on-delivery" className="block font-semibold text-gray-300 mb-1">
                  Cash On Delivery *
                </label>
                <select
                  id="product-cash-on-delivery"
                  {...register("cash_on_delivery", {
                    required: "Cash on Delivery is required",
                  })}
                  defaultValue="yes"
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white focus:border-sky-500 focus:outline-none"
                >
                  <option value="yes">
                    Yes
                  </option>
                  <option value="no">
                    No
                  </option>
                </select>
                {errors.cash_on_delivery && (
                  <p className="text-red-500 text-xs mt-1">
                    {errors.cash_on_delivery.message as string}
                  </p>
                )}
              </div>
            </div>
            <div className="lg:w-1/2">
              <label htmlFor="product-category" className="block font-semibold text-gray-300 mb-1">
                Category *
              </label>
              {isLoading ? (
                <p className="text-gray-400">Loading categories ...</p>
              ) : isError ? (
                <p className="text-red-500">Failed to load categories</p>
              ) : (
                <Controller
                  name="category"
                  control={control}
                  rules={{ required: "Category is required" }}
                  render={({ field }) => (
                    <select
                      {...field}
                      id="product-category"
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white focus:border-sky-500 focus:outline-none"
                    >
                      <option value="">
                        Select Category
                      </option>
                      {categories?.map((category: string) => (
                        <option
                          value={category}
                          key={category}
                        >
                          {category}
                        </option>
                      ))}
                    </select>
                  )}
                />
              )}
              {errors.category && (
                <p className="text-red-500 text-xs mt-1">
                  {errors.category.message as string}
                </p>
              )}

              <div className="mt-2">
                <label htmlFor="product-subcategory" className="block font-semibold text-gray-300 mb-1">
                  Subcategory *
                </label>
                <Controller
                  name="subCategory"
                  control={control}
                  rules={{ required: "Subcategory is required" }}
                  render={({ field }) => (
                    <select
                      {...field}
                      id="product-subcategory"
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white focus:border-sky-500 focus:outline-none"
                    >
                      <option value="">
                        Select Subcategory
                      </option>
                      {subcategories?.map((subcategory: string) => (
                        <option
                          value={subcategory}
                          key={subcategory}
                        >
                          {subcategory}
                        </option>
                      ))}
                    </select>
                  )}
                />

                {errors.subCategory && (
                  <p className="text-red-500 text-xs mt-1">
                    {errors.subCategory.message as string}
                  </p>
                )}
              </div>

              <div className="mt-2">
                <p id="product-detailed-description" className="block font-semibold text-gray-300 mb-1">
                  Detailed Description * (at least 100 letters)
                </p>
                <Controller
                  name="detailed_description"
                  control={control}
                  rules={{
                    required: "Detailed description is required!",
                    validate: (value) => {
                      const plainText = stripHtml(value);
                      const wordCount = countLetters(plainText);

                      return (
                        wordCount >= 100 ||
                        `Detailed description must be at least 100 letters (Current: ${wordCount})`
                      );
                    },
                  }}
                  render={({ field }) => (
                    <RichTextEditor
                      value={field.value}
                      onChange={field.onChange}
                    />
                  )}
                />
                {errors.detailed_description && (
                  <p className="text-red-500 text-xs mt-1">
                    {errors.detailed_description.message as string}
                  </p>
                )}
              </div>

              <div className="mt-2">
                <Input
                  label="Video URL"
                  placeholder="https://www.youtube.com/embed/xyz123"
                  {...register("video_url", {
                    pattern: {
                      value:
                        /^https:\/\/(www\.)?youtube\.com\/embed\/[a-zA-Z0-9_-]+$/,
                      message:
                        "Invalid Youtube embed URL! Use format: https://www.youtube.com/embed/xyz123",
                    },
                  })}
                />
                {errors.video_url && (
                  <p className="text-red-500 text-xs mt-1">
                    {errors.video_url.message as string}
                  </p>
                )}
              </div>

              <div className="mt-2">
                <Input
                  label={`Regular price (${currencyLabel}) *`}
                  placeholder="e.g. 25000"
                  inputMode="decimal"
                  {...register("regular_price", {
                    valueAsNumber: true,
                    validate: (value) => {
                      if (isNaN(value)) return "Enter the regular price in naira";
                      if (value <= 0) return "Price must be greater than 0";
                      return true;
                    },
                  })}
                />

                {errors.regular_price && (
                  <p className="text-red-500 text-xs mt-1">
                    {errors.regular_price.message as string}
                  </p>
                )}
              </div>

              <div className="mt-2">
                <Input
                  label={`Sale price (${currencyLabel}), optional`}
                  placeholder="Leave empty to sell at the regular price"
                  inputMode="decimal"
                  {...register("sale_price", {
                    valueAsNumber: true,
                    validate: (value) => {
                      if (value === undefined || isNaN(value)) return true;
                      if (value <= 0) return "Sale price must be greater than 0";
                      if (regularPrice && value > regularPrice) {
                        return "Sale price cannot be higher than the regular price";
                      }
                      return true;
                    },
                  })}
                />

                {errors.sale_price && (
                  <p className="text-red-500 text-xs mt-1">
                    {errors.sale_price.message as string}
                  </p>
                )}
              </div>

              <div className="mt-2">
                <Input
                  label="Stock *"
                  placeholder="100"
                  inputMode="numeric"
                  {...register("stock", {
                    required: "Stock is required",
                    valueAsNumber: true,
                    min: { value: 0, message: "Stock cannot be negative" },
                    max: { value: 1_000_000, message: "Stock can be at most 1,000,000" },
                    validate: (value) => {
                      if (isNaN(value)) return "Enter the number in stock";
                      if (!Number.isInteger(value)) {
                        return "Stock must be a whole number!";
                      }
                      return true;
                    },
                  })}
                />

                {errors.stock && (
                  <p className="text-red-500 text-xs mt-1">
                    {errors.stock.message as string}
                  </p>
                )}
              </div>

              <div className="mt-2">
                <SizeSelector control={control} errors={errors} />
              </div>

              <div className="mt-3">
                <p className="block font-semibold text-gray-300 mb-1">
                  Select Discount Codes (optional)
                </p>
                {discountLoading ? (
                  <p className="text-gray-400">Loading discount codes ...</p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {discountCodes?.map((code: any) => (
                      <button
                        key={code.id}
                        type="button"
                        aria-pressed={Boolean(watch("discountCodes")?.includes(code.id))}
                        className={`px-3 py-1 rounded-md text-sm font-semibold border ${watch("discountCodes")?.includes(code.id) ? "bg-sky-600 text-white border-sky-600" : "bg-slate-950 text-gray-300 border-slate-700 hover:bg-slate-800"}`}
                        onClick={() => {
                          const currentSelection = watch("discountCodes") || [];
                          const updatedSelection = currentSelection?.includes(
                            code.id,
                          )
                            ? currentSelection.filter(
                                (id: string) => id !== code.id,
                              )
                            : [...currentSelection, code.id];
                          setValue("discountCodes", updatedSelection);
                        }}
                      >
                        {code?.public_name} (
                        {code.discountType === "percentage" ? `${code.discountValue}%` : money(code.discountValue, code.currency)})
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>
      </div>

      {enhancedImage && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="enhance-title"
          className="fixed top-0 left-0 w-full h-full flex items-center justify-center bg-black/60 z-50"
          onKeyDown={(event) => event.key === "Escape" && closeEnhance()}
        >
          <div className="w-[450px] max-w-[calc(100vw-2rem)] rounded-lg border border-slate-800 bg-slate-900 p-6 text-white">
            <div className="flex justify-between items-center pb-3 mb-4">
              <h2 id="enhance-title" className="text-lg font-semibold">Enhance Product Image</h2>
              <button type="button" onClick={closeEnhance} aria-label="Close" autoFocus>
                <X size={20} />
              </button>
            </div>

            <div className="relative w-full h-[250px] rounded-md overflow-hidden border border-slate-700">
              <Image src={previewUrl} alt="Preview of the enhanced image" fill unoptimized className="object-contain" />
            </div>

            <div className="mt-4 space-y-2">
              <h3 className="text-white text-sm font-semibold">AI Enhancements</h3>
              <p className="text-gray-400 text-xs">ImageKit applies the effect when the image loads; some effects take a few seconds.</p>
              <div className="grid grid-cols-2 gap-3 max-h-[250px] overflow-y-auto">
                {enhancements?.map(({ label, effect }) => (
                  <button
                    key={effect}
                    type="button"
                    aria-pressed={activeEffect === effect}
                    className={`p-2 rounded-md flex items-center gap-2 ${activeEffect === effect ? "bg-sky-600 text-white" : "bg-slate-800 hover:bg-slate-700"}`}
                    onClick={() => setActiveEffect(activeEffect === effect ? null : effect)}
                  >
                    <Wand size={18} aria-hidden />
                    {label}
                  </button>
                ))}
              </div>
              <div className="flex justify-end gap-3 pt-2">
                <button type="button" onClick={closeEnhance} className="rounded-lg bg-slate-800 px-3 py-2 hover:bg-slate-700">
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={applyEnhancedImage}
                  disabled={!activeEffect}
                  className="rounded-lg bg-sky-600 px-3 py-2 font-medium hover:bg-sky-500 disabled:opacity-50"
                >
                  Use this version
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <div className="mt-6 flex justify-end gap-3">
        {editing && (
          <Link href="/dashboard/all-products" onClick={confirmLeave} className="rounded-lg border border-slate-700 px-4 py-2 text-white hover:bg-slate-800">
            Cancel
          </Link>
        )}
        {/* A live product can be moved back to drafts; a draft can be saved as one. */}
        <button
          type="button"
          onClick={handleSaveDraft}
          disabled={loading || imageBusy}
          className="rounded-lg bg-slate-800 px-4 py-2 text-white hover:bg-slate-700 disabled:opacity-50"
        >
          {editing && product?.status !== "Draft" ? "Move to Drafts" : "Save Draft"}
        </button>
        <button
          type="submit"
          className="rounded-lg bg-sky-600 px-4 py-2 font-medium text-white hover:bg-sky-500 disabled:opacity-50"
          disabled={loading || imageBusy}
        >
          {loading ? (editing ? "Saving ..." : "Creating ...") : editing ? (product?.status === "Draft" ? "Publish" : "Save Changes") : "Create"}
        </button>
      </div>
    </form>
  );
};

export default ProductForm;
