"use client";

import Link from "next/link";
import React from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Banknote,
  CheckCircle2,
  Landmark,
  ListOrdered,
  PackagePlus,
  Package,
  ShoppingBag,
  TriangleAlert,
  Wallet,
} from "lucide-react";
import axiosInstance from "apps/seller-ui/src/utils/axiosInstance";
import useSeller from "apps/seller-ui/src/hooks/useSeller";
import RevenueChart, { RevenuePoint } from "apps/seller-ui/src/shared/components/revenue-chart";
import ProductInsights from "apps/seller-ui/src/shared/modules/insights/product-insights";

type OrderStatus =
  | "processing"
  | "packed"
  | "shipped"
  | "out_for_delivery"
  | "delivered"
  | "cancelled";

interface RecentOrder {
  id: string;
  orderNumber: string;
  status: OrderStatus;
  currency: string;
  total: number;
  createdAt: string;
}

interface SellerStats {
  currency: string;
  months: (RevenuePoint & { orders: number })[];
  totals: { sales: number; earnings: number; orders: number };
  pipeline: { toPack: number; packed: number; onTheWay: number; delivered: number };
}

interface PayoutAccount {
  bankName: string;
  accountNumberLast4: string;
  connected: boolean;
}

const STATUS_TEXT: Record<OrderStatus, string> = {
  processing: "To pack",
  packed: "Packed",
  shipped: "Shipped",
  out_for_delivery: "Out for delivery",
  delivered: "Delivered",
  cancelled: "Cancelled",
};

const STATUS_STYLE: Record<OrderStatus, string> = {
  processing: "bg-amber-500/15 text-amber-300",
  packed: "bg-violet-500/15 text-violet-300",
  shipped: "bg-sky-500/15 text-sky-300",
  out_for_delivery: "bg-cyan-500/15 text-cyan-300",
  delivered: "bg-emerald-500/15 text-emerald-300",
  cancelled: "bg-slate-500/20 text-slate-300",
};

const money = (amount: number, currency: string) =>
  new Intl.NumberFormat("en-NG", { style: "currency", currency }).format(amount);

const formatDate = (iso: string) =>
  new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeZone: "Africa/Lagos" }).format(
    new Date(iso),
  );

const QUICK_LINKS = [
  { href: "/dashboard/create-product", label: "Add a product", icon: PackagePlus },
  { href: "/dashboard/all-products", label: "Your products", icon: Package },
  { href: "/dashboard/orders", label: "All orders", icon: ListOrdered },
  { href: "/dashboard/payments", label: "Payments", icon: Landmark },
];

const StatCard = ({
  label,
  value,
  hint,
  icon: Icon,
}: {
  label: string;
  value: string | undefined;
  hint: string;
  icon: typeof Wallet;
}) => (
  <div className="rounded-lg border border-slate-800 bg-slate-900 p-5">
    <div className="flex items-center justify-between">
      <dt className="text-sm text-slate-400">{label}</dt>
      <Icon size={20} className="text-sky-400" aria-hidden="true" />
    </div>
    <dd className="mt-2 text-2xl font-semibold">
      {value ?? <span className="text-slate-600">–</span>}
    </dd>
    <p className="mt-1 text-xs text-slate-500">{hint}</p>
  </div>
);

/** Seller dashboard home: sales figures, payout status, recent orders and shortcuts. */
const DashboardPage = () => {
  const { seller } = useSeller();
  const orders = useQuery({
    queryKey: ["seller-orders", "recent"],
    queryFn: async () =>
      (
        await axiosInstance.get<{ orders: RecentOrder[] }>("/order/api/seller/orders", {
          params: { limit: 5 },
        })
      ).data.orders,
  });
  const stats = useQuery({
    queryKey: ["seller-stats"],
    queryFn: async () =>
      (await axiosInstance.get<{ stats: SellerStats }>("/order/api/seller/stats")).data.stats,
  });
  const payout = useQuery({
    queryKey: ["payout-account"],
    queryFn: async () =>
      (await axiosInstance.get<{ account: PayoutAccount | null }>("/api/payout-account")).data
        .account,
  });

  const firstName = (seller?.name as string | undefined)?.split(" ")[0];

  return (
    <div className="p-8 text-white">
      <h1 className="text-2xl font-semibold">Welcome back{firstName ? `, ${firstName}` : ""}</h1>
      <p className="mt-1 text-sm text-slate-400">Here is what is happening in your shop.</p>

      {payout.data !== undefined && !payout.data?.connected && (
        <div
          role="status"
          className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-200"
        >
          <span className="flex items-center gap-2">
            <TriangleAlert size={18} aria-hidden="true" />
            {payout.data
              ? "Your bank account is verified but not yet connected to Paystack, so payouts cannot be sent."
              : "Add the bank account you want to be paid into."}
          </span>
          <Link href="/dashboard/payments" className="rounded-md bg-amber-400 px-3 py-1.5 font-medium text-black">
            {payout.data ? "Retry connection" : "Connect bank"}
          </Link>
        </div>
      )}
      {payout.data?.connected && (
        <p role="status" className="mt-6 flex items-center gap-2 text-sm text-emerald-300">
          <CheckCircle2 size={18} aria-hidden="true" />
          Payouts go to {payout.data.bankName} ••••{payout.data.accountNumberLast4}
        </p>
      )}

      <dl className="mt-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Sales"
          value={stats.data && money(stats.data.totals.sales, stats.data.currency)}
          hint="Paid and pay-on-delivery orders, shipping included"
          icon={Banknote}
        />
        <StatCard
          label="Your earnings"
          value={stats.data && money(stats.data.totals.earnings, stats.data.currency)}
          hint="Sales after the platform commission"
          icon={Wallet}
        />
        <StatCard
          label="Orders"
          value={stats.data && stats.data.totals.orders.toLocaleString("en-NG")}
          hint="Not counting cancelled or unpaid ones"
          icon={ShoppingBag}
        />
        <StatCard
          label="To pack"
          value={stats.data && stats.data.pipeline.toPack.toLocaleString("en-NG")}
          hint="Orders waiting for you to pack them"
          icon={Package}
        />
      </dl>
      {stats.isError && (
        <p role="alert" className="mt-2 text-sm text-red-400">
          Your sales figures could not be loaded.
        </p>
      )}

      <div className="mt-6 grid gap-6 xl:grid-cols-3">
        <section
          aria-labelledby="revenue-heading"
          className="xl:col-span-2 rounded-lg border border-slate-800 bg-slate-900 p-5"
        >
          <h2 id="revenue-heading" className="font-semibold">Revenue</h2>
          <p className="text-sm text-slate-400">Last 6 months</p>
          <div className="mt-4">
            {stats.data ? (
              <RevenueChart points={stats.data.months} currency={stats.data.currency} />
            ) : (
              <div className="h-[220px] animate-pulse rounded bg-slate-800" />
            )}
          </div>
        </section>
        <section
          aria-labelledby="pipeline-heading"
          className="rounded-lg border border-slate-800 bg-slate-900 p-5"
        >
          <h2 id="pipeline-heading" className="font-semibold">Order progress</h2>
          <p className="text-sm text-slate-400">Where your current orders are</p>
          <dl className="mt-4 space-y-3 text-sm">
            {(
              [
                ["To pack", stats.data?.pipeline.toPack, "bg-amber-400"],
                ["Packed", stats.data?.pipeline.packed, "bg-violet-400"],
                ["On the way", stats.data?.pipeline.onTheWay, "bg-sky-400"],
                ["Delivered", stats.data?.pipeline.delivered, "bg-emerald-400"],
              ] as const
            ).map(([label, count, colour]) => (
              <div key={label} className="flex items-center justify-between">
                <dt className="flex items-center gap-2 text-slate-300">
                  <span aria-hidden="true" className={`h-2.5 w-2.5 rounded-full ${colour}`} />
                  {label}
                </dt>
                <dd className="font-semibold">{count ?? "–"}</dd>
              </div>
            ))}
          </dl>
          <Link href="/dashboard/orders" className="mt-5 inline-block text-sm text-sky-400 hover:underline">
            Manage orders
          </Link>
        </section>
      </div>

      <nav aria-label="Shortcuts" className="mt-6">
        <ul className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {QUICK_LINKS.map(({ href, label, icon: Icon }) => (
            <li key={href}>
              <Link
                href={href}
                className="flex items-center gap-3 rounded-lg border border-slate-800 bg-slate-900 p-4 hover:border-slate-600"
              >
                <Icon size={20} className="text-sky-400" aria-hidden="true" />
                {label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>

      <ProductInsights />

      <section aria-labelledby="recent-orders" className="mt-8 rounded-lg border border-slate-800 bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-800 p-4">
          <h2 id="recent-orders" className="font-semibold">Recent orders</h2>
          <Link href="/dashboard/orders" className="text-sm text-sky-400 hover:underline">
            View all
          </Link>
        </div>
        {orders.isError ? (
          <p role="alert" className="p-4 text-sm text-red-400">Orders could not be loaded.</p>
        ) : !orders.data ? (
          <p className="p-4 text-sm text-slate-400">Loading orders…</p>
        ) : orders.data.length === 0 ? (
          <p className="p-4 text-sm text-slate-400">No orders yet. They will appear here once buyers check out.</p>
        ) : (
          <table className="w-full text-sm">
            <thead className="text-left text-slate-400">
              <tr>
                <th scope="col" className="p-4 font-medium">Order</th>
                <th scope="col" className="p-4 font-medium">Date</th>
                <th scope="col" className="p-4 font-medium">Status</th>
                <th scope="col" className="p-4 font-medium text-right">Total</th>
              </tr>
            </thead>
            <tbody>
              {orders.data.map((order) => (
                <tr key={order.id} className="border-t border-slate-800">
                  <td className="p-4 font-mono">{order.orderNumber}</td>
                  <td className="p-4">
                    <time dateTime={order.createdAt}>{formatDate(order.createdAt)}</time>
                  </td>
                  <td className="p-4">
                    <span className={`rounded-full px-2 py-0.5 text-xs ${STATUS_STYLE[order.status]}`}>
                      {STATUS_TEXT[order.status]}
                    </span>
                  </td>
                  <td className="p-4 text-right">{money(order.total, order.currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
};

export default DashboardPage;
