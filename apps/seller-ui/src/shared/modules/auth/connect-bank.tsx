"use client";

import Link from "next/link";
import React, { FormEvent, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AxiosError } from "axios";
import { CheckCircle2, Landmark, TriangleAlert } from "lucide-react";
import axiosInstance from "apps/seller-ui/src/utils/axiosInstance";

interface Bank {
  name: string;
  code: string;
}

interface PayoutAccount {
  bankCode: string;
  bankName: string;
  accountName: string;
  accountNumberLast4: string;
  connected: boolean;
}

const errorMessage = (error: unknown, fallback: string) =>
  (error instanceof AxiosError && error.response?.data?.message) || fallback;

/**
 * Signup step 3: the bank account the seller is paid into. Paystack checks
 * the account number and creates the subaccount that receives the seller's
 * share of each payment. Used as signup step 3 and on the Payments page.
 */
const ConnectBank = ({ onboarding = true }: { onboarding?: boolean }) => {
  const queryClient = useQueryClient();
  const [bankSearch, setBankSearch] = useState("");
  const [bankCode, setBankCode] = useState("");
  const [accountNumber, setAccountNumber] = useState("");

  const banks = useQuery({
    queryKey: ["payout-banks"],
    queryFn: async () =>
      (await axiosInstance.get<{ banks: Bank[] }>("/api/payout-banks")).data
        .banks,
    staleTime: 60 * 60 * 1000,
  });
  const current = useQuery({
    queryKey: ["payout-account"],
    queryFn: async () =>
      (
        await axiosInstance.get<{ account: PayoutAccount | null }>(
          "/api/payout-account",
        )
      ).data.account,
  });

  const save = useMutation({
    mutationFn: async () =>
      (
        await axiosInstance.put<{ account: PayoutAccount; message: string }>(
          "/api/payout-account",
          { bankCode: selectedBank, accountNumber },
        )
      ).data,
    onSuccess: (data) => {
      queryClient.setQueryData(["payout-account"], data.account);
      setAccountNumber("");
    },
  });

  // Until the seller picks one, the bank already on file is selected, so a
  // retry only needs the account number again (only its last 4 digits are kept).
  const selectedBank = bankCode || current.data?.bankCode || "";

  const visibleBanks = useMemo(() => {
    const term = bankSearch.trim().toLowerCase();
    const all = banks.data ?? [];
    if (!term) return all;
    // Keep the chosen bank in the list so the select never shows a blank value.
    return all.filter(
      (bank) =>
        bank.code === selectedBank || bank.name.toLowerCase().includes(term),
    );
  }, [banks.data, bankSearch, selectedBank]);

  const accountValid = /^\d{10}$/.test(accountNumber);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!selectedBank || !accountValid || save.isPending) return;
    save.mutate();
  };

  const account = save.data?.account ?? current.data ?? null;

  return (
    <div>
      <div className="flex flex-col items-center text-center">
        <span className="flex h-12 w-12 items-center justify-center rounded-full bg-[#0aa5ff]/10 text-[#0a7bc2]">
          <Landmark aria-hidden="true" />
        </span>
        <h3 className="mt-3 text-2xl font-semibold">Connect your bank</h3>
        <p className="mt-1 text-sm text-gray-600">
          Payments for your orders are settled into this account through
          Paystack.
        </p>
      </div>

      {account && (
        <div
          role="status"
          className={`mt-5 rounded-lg border p-3 text-sm ${
            account.connected
              ? "border-green-200 bg-green-50 text-green-800"
              : "border-amber-200 bg-amber-50 text-amber-900"
          }`}
        >
          <p className="flex items-center gap-2 font-medium">
            {account.connected ? (
              <CheckCircle2 size={18} aria-hidden="true" />
            ) : (
              <TriangleAlert size={18} aria-hidden="true" />
            )}
            {account.accountName} · {account.bankName} · ••••
            {account.accountNumberLast4}
          </p>
          <p className="mt-1">
            {save.data?.message ??
              (account.connected
                ? "Your bank account is connected."
                : "Verified, but not yet connected to Paystack. Enter the account number again and save to retry.")}
          </p>
        </div>
      )}

      <form onSubmit={submit} className="mt-5 space-y-3" noValidate>
        <div>
          <label htmlFor="bank-search" className="block text-gray-700 mb-1">
            Bank
          </label>
          <input
            id="bank-search"
            type="search"
            placeholder="Search banks"
            value={bankSearch}
            onChange={(event) => setBankSearch(event.target.value)}
            className="w-full p-2 border border-gray-300 outline-0 rounded-[4px] mb-2"
            aria-controls="bank-code"
          />
          <select
            id="bank-code"
            aria-label="Choose your bank"
            value={selectedBank}
            onChange={(event) => setBankCode(event.target.value)}
            disabled={!banks.data}
            className="w-full p-2 border border-gray-300 outline-0 rounded-[4px] bg-white"
          >
            <option value="">
              {banks.isPending ? "Loading banks…" : "Select your bank"}
            </option>
            {visibleBanks.map((bank) => (
              <option key={bank.code} value={bank.code}>
                {bank.name}
              </option>
            ))}
          </select>
          {banks.isError && (
            <p role="alert" className="mt-1 text-sm text-red-600">
              {errorMessage(banks.error, "The bank list could not be loaded.")}{" "}
              <button
                type="button"
                onClick={() => banks.refetch()}
                className="underline"
              >
                Try again
              </button>
            </p>
          )}
        </div>

        <div>
          <label htmlFor="account-number" className="block text-gray-700 mb-1">
            Account number
          </label>
          <input
            id="account-number"
            inputMode="numeric"
            autoComplete="off"
            placeholder="10-digit account number"
            maxLength={10}
            value={accountNumber}
            onChange={(event) =>
              setAccountNumber(event.target.value.replace(/\D/g, ""))
            }
            className="w-full p-2 border border-gray-300 outline-0 rounded-[4px]"
            aria-describedby="account-number-hint"
          />
          <p id="account-number-hint" className="mt-1 text-xs text-gray-500">
            We check the name on the account with your bank before saving it.
          </p>
        </div>

        {save.isError && (
          <p role="alert" className="text-sm text-red-600">
            {errorMessage(
              save.error,
              "Your bank account could not be saved. Please try again.",
            )}
          </p>
        )}

        <button
          type="submit"
          disabled={!selectedBank || !accountValid || save.isPending}
          className="w-full text-lg bg-[#0a7bc2] text-white py-2 rounded-lg disabled:opacity-50"
        >
          {save.isPending
            ? "Checking account…"
            : account
              ? "Update bank account"
              : "Verify and save"}
        </button>
      </form>

      {onboarding && (
        <Link
          href="/dashboard"
          className={`mt-3 block w-full rounded-lg py-2 text-center text-lg ${
            account ? "bg-black text-white" : "text-gray-600 hover:underline"
          }`}
        >
          {account ? "Go to my dashboard" : "Skip for now"}
        </Link>
      )}
    </div>
  );
};

export default ConnectBank;
