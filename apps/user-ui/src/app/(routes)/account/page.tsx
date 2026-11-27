"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import React, { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Address,
  AddressInput,
  apiErrorMessage,
  createAddress,
  deleteAddress,
  fetchAddresses,
  logout,
  updateAddress,
} from "apps/user-ui/src/api/commerce";
import useUser from "apps/user-ui/src/hooks/useUser";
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

const AccountPage = () => {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { user, isLoading: userLoading } = useUser();
  // "new" for the add form, an address id while editing, or null.
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!userLoading && !user) router.replace("/login");
  }, [user, userLoading, router]);

  const addresses = useQuery({
    queryKey: ADDRESSES_QUERY_KEY,
    queryFn: fetchAddresses,
    enabled: Boolean(user),
  });

  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: ADDRESSES_QUERY_KEY });

  const save = useMutation({
    mutationFn: ({ id, input }: { id: string | null; input: AddressInput }) =>
      id ? updateAddress(id, input) : createAddress(input),
    onMutate: () => setError(null),
    onSuccess: () => {
      setEditing(null);
      refresh();
    },
    onError: (err) =>
      setError(apiErrorMessage(err, "The address could not be saved.")),
  });

  const remove = useMutation({
    mutationFn: deleteAddress,
    onMutate: () => setError(null),
    onSuccess: refresh,
    onError: (err) =>
      setError(apiErrorMessage(err, "The address could not be deleted.")),
  });

  const signOut = useMutation({
    mutationFn: logout,
    onSuccess: () => {
      queryClient.clear();
      router.replace("/");
    },
    onError: () => setError("We could not sign you out. Please try again."),
  });

  if (userLoading || !user) {
    return <Loader2 className="animate-spin m-10" aria-label="Loading" />;
  }

  const busy = save.isPending || remove.isPending;

  return (
    <div className="md:w-[70%] w-[95%] mx-auto min-h-screen py-10 space-y-8">
      <header className="flex flex-wrap justify-between items-center gap-4">
        <div>
          <h1 className="text-3xl font-medium">My account</h1>
          <p className="text-gray-600">
            {user.name} · {user.email}
          </p>
        </div>
        <div className="flex gap-3">
          <Link href="/orders" className="px-4 py-2 border rounded">
            My orders
          </Link>
          <button
            type="button"
            disabled={signOut.isPending}
            onClick={() => signOut.mutate()}
            className="px-4 py-2 border border-red-600 text-red-600 rounded disabled:opacity-60"
          >
            {signOut.isPending ? "Signing out..." : "Sign out"}
          </button>
        </div>
      </header>

      {error && (
        <p role="alert" className="p-3 bg-red-50 text-red-700 rounded">
          {error}
        </p>
      )}

      <section aria-labelledby="addresses-heading">
        <div className="flex justify-between items-center mb-3">
          <h2 id="addresses-heading" className="text-xl font-semibold">
            Addresses
          </h2>
          {editing !== "new" && (
            <button
              type="button"
              onClick={() => setEditing("new")}
              className="text-blue-600 underline"
            >
              Add address
            </button>
          )}
        </div>

        {editing === "new" && (
          <div className="mb-4 p-4 border rounded">
            <AddressForm
              isSaving={save.isPending}
              onSubmit={(input) => save.mutate({ id: null, input })}
              onCancel={() => setEditing(null)}
            />
          </div>
        )}

        {addresses.isLoading ? (
          <Loader2 className="animate-spin" aria-label="Loading addresses" />
        ) : addresses.data?.length === 0 && editing !== "new" ? (
          <p className="text-gray-600">You have no saved addresses.</p>
        ) : (
          <ul className="space-y-3">
            {addresses.data?.map((address) =>
              editing === address.id ? (
                <li key={address.id} className="p-4 border rounded">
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
                  className="p-4 border rounded flex flex-wrap justify-between gap-4"
                >
                  <address className="not-italic">
                    <span className="font-medium">{address.fullName}</span> (
                    {address.label})
                    {address.isDefault && (
                      <span className="ml-2 text-xs bg-blue-100 text-blue-700 px-2 py-0.5 rounded">
                        Default
                      </span>
                    )}
                    <br />
                    {address.line1}
                    {address.line2 ? `, ${address.line2}` : ""}, {address.city},{" "}
                    {address.state}
                    <br />
                    {address.phoneNumber}
                  </address>
                  <div className="flex gap-3 items-start">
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
                        className="text-sm underline disabled:opacity-50"
                      >
                        Make default
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setEditing(address.id)}
                      className="text-sm underline disabled:opacity-50"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        if (window.confirm("Delete this address?"))
                          remove.mutate(address.id);
                      }}
                      className="text-sm text-red-600 underline disabled:opacity-50"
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
    </div>
  );
};

export default AccountPage;
