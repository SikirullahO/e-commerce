"use client";

import React from "react";
import { useForm } from "react-hook-form";
import type { AddressInput } from "apps/user-ui/src/api/commerce";
import { NIGERIAN_STATES, toNigerianState } from "packages/utils/shipping";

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
  // Nigerian addresses pick their state from the list (delivery prices
  // depend on it); an address elsewhere keeps its state as typed.
  const nigerian = (initialValues?.country ?? "NG").toUpperCase() === "NG";
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<AddressInput>({
    // An address saved before states came from a list ("lagos state") is
    // shown as the matching state, or left for the buyer to choose.
    defaultValues: initialValues
      ? {
          ...initialValues,
          state: nigerian
            ? (toNigerianState(initialValues.state) ?? "")
            : initialValues.state,
        }
      : { label: "Home", country: "NG", isDefault: false },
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
          {field.name === "state" && nigerian ? (
            // Delivery prices depend on the state, so it is picked from the list.
            <select
              id="address-state"
              autoComplete={field.autoComplete}
              aria-invalid={Boolean(errors.state)}
              className="w-full p-2 border border-gray-300 rounded outline-0 bg-white"
              {...register("state", { required: "State is required" })}
            >
              <option value="">Choose a state</option>
              {NIGERIAN_STATES.map((state) => (
                <option key={state} value={state}>
                  {state === "FCT" ? "FCT (Abuja)" : state}
                </option>
              ))}
            </select>
          ) : (
            <input
              id={`address-${field.name}`}
              autoComplete={field.autoComplete}
              aria-invalid={Boolean(errors[field.name])}
              className="w-full p-2 border border-gray-300 rounded outline-0"
              {...register(field.name, {
                required: field.required ? `${field.label} is required` : false,
              })}
            />
          )}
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
