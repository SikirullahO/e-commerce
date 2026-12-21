"use client";

import React, { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import axiosInstance from "apps/admin-ui/src/utils/axiosInstance";
import useAdmin from "apps/admin-ui/src/hooks/useAdmin";
import { moneyFromMinor } from "apps/admin-ui/src/shared/format";

interface AuditEvent {
  id: number;
  adminEmail: string;
  action: string;
  targetType: string;
  targetId: string | null;
  details: Record<string, unknown>;
  createdAt: string;
}

const ACTION_TEXT: Record<string, string> = {
  "admin.role_created": "Created a role",
  "admin.role_updated": "Changed a role",
  "admin.role_deleted": "Deleted a role",
  "admin.role_assigned": "Changed an admin's role",
  "admin.deactivated": "Turned off an admin's access",
  "admin.reactivated": "Turned on an admin's access",
  "payment.refund_recorded": "Recorded a refund",
  "seller.verified": "Verified a seller",
  "seller.rejected": "Asked a seller for changes",
  "seller.suspended": "Suspended a seller",
  "seller.reinstated": "Lifted a seller's suspension",
  "product.taken_down": "Took a product down",
  "product.restored": "Restored a product",
  "category.created": "Added a category",
  "category.renamed": "Renamed a category",
  "category.deleted": "Deleted a category",
  "category.products_moved": "Moved products to a category",
  "payout.recorded": "Recorded a seller payout",
  "chat.report_viewed": "Read a reported chat",
  "chat.report_resolved": "Resolved a chat report",
  "dispute.resolved": "Decided a dispute",
  "case.refund_recorded": "Recorded a refund for a request or dispute",
};

const PERMISSION_TEXT: Record<string, string> = {
  view_dashboard: "platform figures",
  view_orders: "all orders",
  manage_refunds: "refunds",
  manage_sellers: "sellers",
  moderate_products: "product moderation",
  manage_categories: "categories",
  manage_payouts: "payouts",
  moderate_chats: "reported chats",
  manage_disputes: "disputes",
  view_audit_log: "audit log",
  manage_admins: "managing admins",
};
const permissionText = (code: string) => PERMISSION_TEXT[code] ?? code;

const FILTERS = [
  { value: "", label: "All actions" },
  { value: "admin.", label: "Team and roles" },
  { value: "payment.", label: "Refunds" },
  { value: "seller.", label: "Sellers" },
  { value: "product.", label: "Products" },
  { value: "category.", label: "Categories" },
  { value: "payout.", label: "Payouts" },
  { value: "chat.", label: "Reported chats" },
  { value: "dispute.", label: "Disputes" },
];

const formatTime = (iso: string) =>
  new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeStyle: "medium", timeZone: "Africa/Lagos" }).format(
    new Date(iso),
  );

/** A short, readable summary of what changed. */
const summary = (event: AuditEvent) => {
  const d = event.details as Record<string, any>;
  switch (event.action) {
    case "admin.role_assigned":
      return `${d.email}: ${d.from} → ${d.to}`;
    case "admin.deactivated":
    case "admin.reactivated":
      return String(d.email ?? "");
    case "admin.role_created":
    case "admin.role_deleted":
      return String(d.name ?? "");
    case "admin.role_updated": {
      const before: string[] = d.before?.permissions ?? [];
      const after: string[] = d.after?.permissions ?? [];
      const added = after.filter((p) => !before.includes(p));
      const removed = before.filter((p) => !after.includes(p));
      const name = d.before?.name === d.after?.name ? d.after?.name : `${d.before?.name} → ${d.after?.name}`;
      const changes = [
        added.length ? `added ${added.map(permissionText).join(", ")}` : "",
        removed.length ? `removed ${removed.map(permissionText).join(", ")}` : "",
      ].filter(Boolean);
      return changes.length ? `${name}: ${changes.join("; ")}` : String(name);
    }
    case "payment.refund_recorded":
      return `${d.reference} · ${d.note}`;
    case "seller.verified":
    case "seller.reinstated":
    case "seller.rejected":
    case "seller.suspended": {
      const who = d.seller ? `${d.seller} (${d.email})` : "";
      return [who, d.reason].filter(Boolean).join(": ");
    }
    case "product.taken_down":
      return `${d.title}: ${d.reason}`;
    case "product.restored":
      return String(d.title ?? "");
    case "category.created":
    case "category.deleted":
      return d.parent ? `${d.parent} / ${d.name}` : String(d.name ?? "");
    case "category.renamed":
      return `${d.parent ? `${d.parent} / ` : ""}${d.from} → ${d.to} (${d.productsUpdated} products)`;
    case "chat.report_viewed":
      return `${d.buyer} and ${d.shop}`;
    case "dispute.resolved":
      return `${d.orderNumber}: ${d.outcome === "refund_buyer" ? "refund to the buyer" : "released to the seller"} · ${d.note}`;
    case "case.refund_recorded":
      return `${moneyFromMinor(Number(d.amountMinor), String(d.currency))} · ${d.note}`;
    case "chat.report_resolved":
      return String(d.note ?? "");
    case "payout.recorded":
      return `${d.seller ? `${d.seller}: ` : ""}${moneyFromMinor(Number(d.amountMinor), String(d.currency))} · ${d.reference} · ${(d.orderNumbers ?? []).join(", ")}`;
    case "category.products_moved":
      return `${d.products} from ${d.from?.category} / ${d.from?.subCategory} to ${d.to?.category} / ${d.to?.subCategory}`;
    default:
      return "";
  }
};

/** The append-only record of administrative actions. */
const AuditLogPage = () => {
  const { can } = useAdmin();
  const [page, setPage] = useState(1);
  const [action, setAction] = useState("");
  const events = useQuery({
    queryKey: ["audit-log", page, action],
    queryFn: async () =>
      (
        await axiosInstance.get<{ events: AuditEvent[]; hasMore: boolean }>("/api/admin/audit-log", {
          params: { page, ...(action ? { action } : {}) },
        })
      ).data,
    placeholderData: keepPreviousData,
    enabled: can("view_audit_log"),
  });

  if (!can("view_audit_log")) {
    return <p className="text-slate-300">Your role does not include the audit log.</p>;
  }

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Audit log</h1>
          <p className="mt-1 text-sm text-slate-400">Every administrative change, newest first. Entries cannot be edited.</p>
        </div>
        <label className="text-sm">
          <span className="mr-2 text-slate-300">Show</span>
          <select
            value={action}
            onChange={(event) => {
              setAction(event.target.value);
              setPage(1);
            }}
            className="rounded-md border border-slate-700 bg-slate-950 text-white px-2 py-1"
          >
            {FILTERS.map((filter) => (
              <option key={filter.value} value={filter.value}>{filter.label}</option>
            ))}
          </select>
        </label>
      </div>

      <section aria-label="Audit events" className="mt-6 overflow-x-auto rounded-lg border border-slate-800 bg-slate-900">
        {events.isError ? (
          <p role="alert" className="p-4 text-red-400">The audit log could not be loaded.</p>
        ) : !events.data ? (
          <div className="p-4"><Loader2 className="animate-spin text-slate-400" aria-label="Loading audit log" /></div>
        ) : events.data.events.length === 0 ? (
          <p className="p-6 text-sm text-slate-400">Nothing recorded yet.</p>
        ) : (
          <table className="w-full text-sm">
            <thead className="text-left text-slate-400">
              <tr>
                <th scope="col" className="p-4 font-medium">When (Lagos time)</th>
                <th scope="col" className="p-4 font-medium">Admin</th>
                <th scope="col" className="p-4 font-medium">Action</th>
                <th scope="col" className="p-4 font-medium">Details</th>
              </tr>
            </thead>
            <tbody>
              {events.data.events.map((event) => (
                <tr key={event.id} className="border-t border-slate-800 align-top">
                  <td className="whitespace-nowrap p-4"><time dateTime={event.createdAt}>{formatTime(event.createdAt)}</time></td>
                  <td className="p-4">{event.adminEmail}</td>
                  <td className="p-4">{ACTION_TEXT[event.action] ?? event.action}</td>
                  <td className="p-4 text-slate-300">{summary(event)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {events.data && (page > 1 || events.data.hasMore) && (
        <nav aria-label="Audit log pages" className="mt-4 flex items-center gap-3 text-sm">
          <button type="button" disabled={page <= 1 || events.isFetching} onClick={() => setPage((p) => p - 1)}
            className="rounded-md border border-slate-700 bg-slate-950 text-white px-3 py-1.5 disabled:opacity-40">Newer</button>
          <span>Page {page}</span>
          <button type="button" disabled={!events.data.hasMore || events.isFetching} onClick={() => setPage((p) => p + 1)}
            className="rounded-md border border-slate-700 bg-slate-950 text-white px-3 py-1.5 disabled:opacity-40">Older</button>
        </nav>
      )}
    </div>
  );
};

export default AuditLogPage;
