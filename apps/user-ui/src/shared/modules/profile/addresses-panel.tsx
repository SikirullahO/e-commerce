"use client";

import React, { useState } from "react";
import { Loader2, Plus } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Address,
  AddressInput,
  apiErrorMessage,
  createAddress,
  deleteAddress,
  fetchAddresses,
  updateAddress,
} from "apps/user-ui/src/api/commerce";
import AddressForm from "apps/user-ui/src/shared/modules/checkout/address-form";

const ADDRESSES_QUERY_KEY = ["addresses"];

const toInput = (address: Address): AddressInput => ({
  label: address.label,
  fullName: address.fullName,
  phoneNumber: address.phoneNumber,
  line1: address.line1,
  line2: address.line2 ?? undefined,
  city: address.city,
  state: address.state,
  country: address.country,
  postalCode: address.postalCode ?? undefined,
  isDefault: address.isDefault,
});

/** The buyer's saved delivery addresses: add, edit, delete, choose the default. */
const AddressesPanel = () => {
  const queryClient = useQueryClient();
  // "new" for the add form, an address id while editing, or null.
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const addresses = useQuery({ queryKey: ADDRESSES_QUERY_KEY, queryFn: fetchAddresses });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ADDRESSES_QUERY_KEY });

  const save = useMutation({
    mutationFn: ({ id, input }: { id: string | null; input: AddressInput }) =>
      id ? updateAddress(id, input) : createAddress(input),
    onMutate: () => setError(null),
    onSuccess: () => {
      setEditing(null);
      refresh();
    },
    onError: (err) => setError(apiErrorMessage(err, "The address could not be saved.")),
  });

  const remove = useMutation({
    mutationFn: deleteAddress,
    onMutate: () => setError(null),
    onSuccess: refresh,
    onError: (err) => setError(apiErrorMessage(err, "The address could not be deleted.")),
  });

  const busy = save.isPending || remove.isPending;

  return (
    <section aria-labelledby="addresses-heading">
      <div className="flex justify-between items-center mb-4">
        <h2 id="addresses-heading" className="text-lg font-semibold">
          Shipping addresses
        </h2>
        {editing !== "new" && (
          <button
            type="button"
            onClick={() => setEditing("new")}
            className="inline-flex items-center gap-1 text-sm font-medium text-brand hover:underline"
          >
            <Plus size={16} aria-hidden="true" /> Add address
          </button>
        )}
      </div>

      {error && (
        <p role="alert" className="mb-3 p-3 bg-red-50 text-red-700 rounded-lg text-sm">
          {error}
        </p>
      )}

      {editing === "new" && (
        <div className="mb-4 p-4 border rounded-lg">
          <AddressForm
            isSaving={save.isPending}
            onSubmit={(input) => save.mutate({ id: null, input })}
            onCancel={() => setEditing(null)}
          />
        </div>
      )}

      {addresses.isLoading ? (
        <Loader2 className="animate-spin" aria-label="Loading addresses" />
      ) : addresses.isError ? (
        <p role="alert" className="text-red-600 text-sm">
          Your addresses could not be loaded.
        </p>
      ) : addresses.data?.length === 0 && editing !== "new" ? (
        <p className="text-gray-600 text-sm">You have no saved addresses.</p>
      ) : (
        <ul className="space-y-3">
          {addresses.data?.map((address) =>
            editing === address.id ? (
              <li key={address.id} className="p-4 border rounded-lg">
                <AddressForm
                  initialValues={toInput(address)}
                  isSaving={save.isPending}
                  onSubmit={(input) => save.mutate({ id: address.id, input })}
                  onCancel={() => setEditing(null)}
                />
              </li>
            ) : (
              <li
                key={address.id}
                className="p-4 border border-gray-100 rounded-lg flex flex-wrap justify-between gap-4"
              >
                <address className="not-italic text-sm text-gray-700">
                  <span className="font-medium text-gray-900">{address.fullName}</span> (
                  {address.label})
                  {address.isDefault && (
                    <span className="ml-2 text-xs bg-brand/10 text-brand px-2 py-0.5 rounded">
                      Default
                    </span>
                  )}
                  <br />
                  {address.line1}
                  {address.line2 ? `, ${address.line2}` : ""}, {address.city}, {address.state}
                  <br />
                  {address.phoneNumber}
                </address>
                <div className="flex gap-3 items-start text-sm">
                  {!address.isDefault && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        save.mutate({
                          id: address.id,
                          input: { ...toInput(address), isDefault: true },
                        })
                      }
                      className="underline disabled:opacity-50"
                    >
                      Make default
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setEditing(address.id)}
                    className="underline disabled:opacity-50"
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      if (window.confirm("Delete this address?")) remove.mutate(address.id);
                    }}
                    className="text-red-600 underline disabled:opacity-50"
                  >
                    Delete
                  </button>
                </div>
              </li>
            ),
          )}
        </ul>
      )}
    </section>
  );
};

export default AddressesPanel;
