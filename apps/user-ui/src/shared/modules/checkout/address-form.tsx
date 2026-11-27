"use client";

import React from "react";
import { useForm } from "react-hook-form";
import type { AddressInput } from "apps/user-ui/src/api/commerce";

type Props = {
  onSubmit: (input: AddressInput) => void;
  onCancel?: () => void;
  isSaving: boolean;
  /** Existing values when editing an address. */
  initialValues?: AddressInput;
};

const FIELDS: {
  name: keyof AddressInput;
  label: string;
  required: boolean;
  autoComplete: string;
}[] = [
  {
    name: "fullName",
    label: "Full name",
    required: true,
    autoComplete: "name",
  },
  {
    name: "phoneNumber",
    label: "Phone number",
    required: true,
    autoComplete: "tel",
  },
  {
    name: "line1",
    label: "Address",
    required: true,
    autoComplete: "address-line1",
  },
  {
    name: "line2",
    label: "Apartment, landmark (optional)",
    required: false,
    autoComplete: "address-line2",
  },
  {
    name: "city",
    label: "City",
    required: true,
    autoComplete: "address-level2",
  },
  {
    name: "state",
    label: "State",
    required: true,
    autoComplete: "address-level1",
  },
];

/** Form for adding a shipping address. */
const AddressForm = ({
  onSubmit,
  onCancel,
  isSaving,
  initialValues,
}: Props) => {
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<AddressInput>({
    defaultValues: initialValues ?? {
      label: "Home",
      country: "NG",
      isDefault: false,
    },
  });

  return (
    <form
      className="grid grid-cols-1 sm:grid-cols-2 gap-3"
      onSubmit={handleSubmit(onSubmit)}
      noValidate
    >
      {FIELDS.map((field) => (
        <div
          key={field.name}
          className={field.name === "line1" ? "sm:col-span-2" : ""}
        >
          <label
            htmlFor={`address-${field.name}`}
            className="block text-sm text-gray-700 mb-1"
          >
            {field.label}
          </label>
          <input
            id={`address-${field.name}`}
            autoComplete={field.autoComplete}
            aria-invalid={Boolean(errors[field.name])}
            className="w-full p-2 border border-gray-300 rounded outline-0"
            {...register(field.name, {
              required: field.required ? `${field.label} is required` : false,
            })}
          />
          {errors[field.name] && (
            <p className="text-red-500 text-sm mt-1">
              {String(errors[field.name]?.message)}
            </p>
          )}
        </div>
      ))}
      <label className="sm:col-span-2 flex items-center gap-2 text-sm">
        <input type="checkbox" {...register("isDefault")} /> Make this my
        default address
      </label>
      <div className="sm:col-span-2 flex gap-3">
        <button
          type="submit"
          disabled={isSaving}
          className="px-4 py-2 bg-[#010f1c] text-white rounded disabled:opacity-60"
        >
          {isSaving ? "Saving..." : "Save address"}
        </button>
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            className="px-4 py-2 border rounded"
          >
            Cancel
          </button>
        )}
      </div>
    </form>
  );
};

export default AddressForm;
