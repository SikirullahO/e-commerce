"use client";

import React, { FormEvent, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AxiosError } from "axios";
import { CheckCircle2, Copy, Globe, Loader2, RefreshCw, Trash2, TriangleAlert } from "lucide-react";
import axiosInstance from "apps/seller-ui/src/utils/axiosInstance";

/**
 * The shop's own domain: add it, copy the two DNS records to your domain's
 * DNS settings, then check. The TXT record proves the domain is yours; the
 * CNAME sends visitors to your Ebuy shop.
 */

interface DnsRecord {
  type: "TXT" | "CNAME";
  name: string;
  value: string;
  purpose: string;
}

interface Domain {
  domain: string;
  status: "pending" | "active" | "failing";
  verifiedAt: string | null;
  lastCheckedAt: string | null;
  lastCheckError: string | null;
  records: DnsRecord[];
}

const KEY = ["seller-shop-domain"];
const errorMessage = (error: unknown, fallback: string) => (error instanceof AxiosError && error.response?.data?.message) || fallback;
const when = (iso: string) =>
  new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Lagos" }).format(new Date(iso));

const STATUS = {
  pending: { text: "Waiting for the DNS records", style: "bg-amber-500/15 text-amber-300", icon: TriangleAlert },
  active: { text: "Verified: your shop is served on this domain", style: "bg-emerald-500/15 text-emerald-300", icon: CheckCircle2 },
  failing: { text: "Not served: the TXT record has disappeared", style: "bg-red-500/15 text-red-300", icon: TriangleAlert },
};

const CopyButton = ({ value, label }: { value: string; label: string }) => {
  const [copied, setCopied] = useState<"yes" | "failed" | null>(null);
  const copy = () => {
    // The clipboard needs a secure page and permission; say so when it is refused.
    const done = (result: "yes" | "failed") => {
      setCopied(result);
      setTimeout(() => setCopied(null), 1_500);
    };
    if (!navigator.clipboard?.writeText) return done("failed");
    navigator.clipboard.writeText(value).then(
      () => done("yes"),
      () => done("failed"),
    );
  };
  return (
    <button
      type="button"
      aria-label={`Copy ${label}`}
      onClick={copy}
      className="ml-2 inline-flex items-center gap-1 rounded border border-slate-700 px-2 py-0.5 text-xs text-slate-300 hover:bg-slate-800"
    >
      <Copy size={12} aria-hidden /> {copied === "yes" ? "Copied" : copied === "failed" ? "Copy it by hand" : "Copy"}
    </button>
  );
};

const CustomDomain = () => {
  const queryClient = useQueryClient();
  const [input, setInput] = useState("");
  const [pointsToEbuy, setPointsToEbuy] = useState<boolean | null>(null);
  const data = useQuery({
    queryKey: KEY,
    queryFn: async () => (await axiosInstance.get<{ domain: Domain | null; target: string }>("/product/api/seller/shop/domain")).data,
  });
  const set = (domain: Domain | null) => queryClient.setQueryData(KEY, (old: { target: string } | undefined) => ({ target: old?.target ?? "", domain }));
  const add = useMutation({
    mutationFn: async (domain: string) => (await axiosInstance.put<{ domain: Domain }>("/product/api/seller/shop/domain", { domain })).data.domain,
    onSuccess: (domain) => {
      set(domain);
      setInput("");
    },
  });
  const verify = useMutation({
    mutationFn: async () => (await axiosInstance.post<{ domain: Domain; pointsToEbuy: boolean }>("/product/api/seller/shop/domain/verify")).data,
    onSuccess: (result) => {
      set(result.domain);
      setPointsToEbuy(result.pointsToEbuy);
    },
  });
  const remove = useMutation({
    mutationFn: () => axiosInstance.delete("/product/api/seller/shop/domain"),
    onSuccess: () => {
      set(null);
      setPointsToEbuy(null);
    },
  });

  // Only the latest action's error is shown.
  const resetErrors = () => {
    add.reset();
    verify.reset();
    remove.reset();
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!input.trim() || add.isPending) return;
    resetErrors();
    add.mutate(input.trim());
  };

  if (data.isError) return <p role="alert" className="text-red-400">{errorMessage(data.error, "Your domain settings could not be loaded.")}</p>;
  if (!data.data) return <Loader2 className="animate-spin" aria-label="Loading domain settings" />;
  const domain = data.data.domain;
  const error = add.error ?? verify.error ?? remove.error;

  return (
    <section aria-labelledby="domain-heading" className="rounded-lg border border-slate-800 bg-slate-900 p-5 text-sm">
      <h2 id="domain-heading" className="flex items-center gap-2 font-semibold">
        <Globe size={18} aria-hidden /> Custom domain
      </h2>
      <p className="mt-1 text-slate-400">
        Show your shop on your own web address, like shop.yourbrand.ng. Buyers still sign in, pay and track orders on Ebuy.
      </p>

      {!domain ? (
        <form onSubmit={submit} className="mt-4 space-y-2">
          <label htmlFor="shop-domain" className="block text-slate-300">
            Your domain
          </label>
          <div className="flex gap-2">
            <input
              id="shop-domain"
              value={input}
              maxLength={253}
              placeholder="shop.yourbrand.ng"
              onChange={(event) => setInput(event.target.value)}
              className="w-72 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white focus:border-sky-500 focus:outline-none"
            />
            <button type="submit" disabled={!input.trim() || add.isPending} className="rounded-lg bg-sky-600 px-4 py-2 font-medium hover:bg-sky-500 disabled:opacity-50">
              {add.isPending ? "Adding…" : "Add domain"}
            </button>
          </div>
          <p className="text-xs text-slate-500">You need a domain you have bought, and access to its DNS settings at your domain company.</p>
        </form>
      ) : (
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-base font-medium text-white">{domain.domain}</span>
            {(() => {
              const s = STATUS[domain.status];
              return (
                <span className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-xs ${s.style}`}>
                  <s.icon size={12} aria-hidden /> {s.text}
                </span>
              );
            })()}
          </div>

          <div>
            <p className="text-slate-300">Add these two records in your domain&apos;s DNS settings:</p>
            <div className="mt-2 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="text-slate-400">
                  <tr>
                    <th className="py-1 pr-3 font-normal">Type</th>
                    <th className="py-1 pr-3 font-normal">Name / host</th>
                    <th className="py-1 pr-3 font-normal">Value</th>
                    <th className="py-1 font-normal">Why</th>
                  </tr>
                </thead>
                <tbody>
                  {domain.records.map((record) => (
                    <tr key={record.type} className="border-t border-slate-800 align-top">
                      <td className="py-2 pr-3 font-mono">{record.type}</td>
                      <td className="py-2 pr-3 font-mono break-all">
                        {record.name}
                        <CopyButton value={record.name} label={`${record.type} name`} />
                      </td>
                      <td className="py-2 pr-3 font-mono break-all">
                        {record.value}
                        <CopyButton value={record.value} label={`${record.type} value`} />
                      </td>
                      <td className="py-2 text-slate-400">{record.purpose}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-xs text-slate-500">
              DNS changes can take up to an hour to appear. If your domain is a root domain (yourbrand.ng), your DNS company may call the
              CNAME an ALIAS or ANAME record.
            </p>
          </div>

          {domain.lastCheckedAt && (
            <p className="text-slate-400">
              Last checked {when(domain.lastCheckedAt)}
              {domain.lastCheckError ? `: ${domain.lastCheckError}` : ": the TXT record was found."}
              {pointsToEbuy !== null && (pointsToEbuy ? " Your CNAME points to Ebuy." : " The CNAME does not point to Ebuy yet, so visitors will not reach your shop.")}
            </p>
          )}

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={verify.isPending}
              onClick={() => {
                resetErrors();
                verify.mutate();
              }}
              className="inline-flex items-center gap-2 rounded-lg bg-sky-600 px-4 py-2 font-medium hover:bg-sky-500 disabled:opacity-50"
            >
              <RefreshCw size={14} className={verify.isPending ? "animate-spin" : ""} aria-hidden />
              {verify.isPending ? "Checking…" : "Check now"}
            </button>
            <button
              type="button"
              disabled={remove.isPending}
              onClick={() => {
                if (!window.confirm(`Remove ${domain.domain}? Your shop stops showing on it at once.`)) return;
                resetErrors();
                remove.mutate();
              }}
              className="inline-flex items-center gap-2 rounded-lg border border-red-900 px-4 py-2 text-red-300 hover:bg-red-950/40 disabled:opacity-50"
            >
              <Trash2 size={14} aria-hidden /> Remove domain
            </button>
          </div>
          <p className="text-xs text-slate-500">
            Verified domains are checked again every day; one whose TXT record disappears stops showing your shop, and is removed after
            30 days. A domain not verified within 7 days is removed. If another shop proves the domain with its own TXT record, the
            domain moves to that shop.
          </p>
        </div>
      )}
      {error && <p role="alert" className="mt-3 text-red-400">{errorMessage(error, "That could not be done. Please try again.")}</p>}
    </section>
  );
};

export default CustomDomain;
