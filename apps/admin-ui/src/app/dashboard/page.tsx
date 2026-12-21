"use client";

import React from "react";
import { useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import axiosInstance from "apps/admin-ui/src/utils/axiosInstance";
import useAdmin from "apps/admin-ui/src/hooks/useAdmin";

interface PlatformStats {
  ordersByStatus: Record<string, number>;
  salesLast30Days: { currency: string; total: number; orders: number }[];
  refundsOwed: number;
  buyers: number;
  sellers: number;
  sellersAwaitingReview: number;
  liveProducts: number;
}

const ORDER_STATUS_TEXT: Record<string, string> = {
  pending_payment: "Awaiting payment",
  confirmed: "Pay on delivery",
  paid: "Paid",
  cancelled: "Cancelled",
  expired: "Expired",
};

const money = (amount: number, currency: string) =>
  new Intl.NumberFormat("en-NG", { style: "currency", currency }).format(amount);

const Figure = ({ label, value }: { label: string; value: string }) => (
  <div className="rounded-lg border border-slate-800 bg-slate-900 p-5">
    <dt className="text-sm text-slate-400">{label}</dt>
    <dd className="mt-1 text-2xl font-semibold">{value}</dd>
  </div>
);

/** Platform figures for admins allowed to see them. */
const Stats = () => {
  const stats = useQuery({
    queryKey: ["admin-stats"],
    queryFn: async () => (await axiosInstance.get<{ stats: PlatformStats }>("/order/api/admin/stats")).data.stats,
  });
  if (stats.isError) return <p role="alert" className="text-red-400">Platform figures could not be loaded.</p>;
  if (!stats.data) return <Loader2 className="animate-spin text-slate-400" aria-label="Loading figures" />;
  const s = stats.data;
  return (
    <>
      <dl className="mt-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {s.salesLast30Days.length === 0 ? (
          <Figure label="Sales, last 30 days" value={money(0, "NGN")} />
        ) : (
          s.salesLast30Days.map((row) => (
            <Figure key={row.currency} label={`Sales, last 30 days (${row.orders} orders)`} value={money(row.total, row.currency)} />
          ))
        )}
        <Figure label="Buyers" value={s.buyers.toLocaleString("en-NG")} />
        <Figure label="Sellers" value={s.sellers.toLocaleString("en-NG")} />
        <Figure label="Sellers awaiting review" value={s.sellersAwaitingReview.toLocaleString("en-NG")} />
        <Figure label="Live products" value={s.liveProducts.toLocaleString("en-NG")} />
        <Figure label="Refunds owed" value={s.refundsOwed.toLocaleString("en-NG")} />
      </dl>
      <section aria-labelledby="orders-heading" className="mt-6 rounded-lg border border-slate-800 bg-slate-900 p-5">
        <h2 id="orders-heading" className="font-semibold">Orders by status</h2>
        <dl className="mt-3 grid grid-cols-2 gap-y-2 text-sm sm:grid-cols-5">
          {Object.entries(s.ordersByStatus).map(([status, count]) => (
            <div key={status}>
              <dt className="text-slate-400">{ORDER_STATUS_TEXT[status] ?? status}</dt>
              <dd className="font-semibold">{count}</dd>
            </div>
          ))}
        </dl>
      </section>
    </>
  );
};

const OverviewPage = () => {
  const { admin, can } = useAdmin();
  return (
    <div>
      <h1 className="text-2xl font-semibold">Welcome, {admin?.name.split(" ")[0]}</h1>
      <p className="mt-1 text-sm text-slate-400">
        You are signed in with the {admin?.roleName} role.
      </p>
      {can("view_dashboard") ? (
        <Stats />
      ) : (
        <p className="mt-6 rounded-lg border border-slate-800 bg-slate-900 p-5 text-sm text-slate-300">
          Your role does not include platform figures. Use the menu for the areas you can work in.
        </p>
      )}
    </div>
  );
};

export default OverviewPage;
