"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import React, { useEffect } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  Banknote,
  BotMessageSquare,
  ClipboardList,
  Gavel,
  Flag,
  FolderTree,
  LayoutDashboard,
  Loader2,
  LogOut,
  LucideIcon,
  Monitor,
  PackageSearch,
  ReceiptText,
  ScrollText,
  Store,
  Users,
  Workflow,
} from "lucide-react";
import useAdmin, { AdminPermission } from "apps/admin-ui/src/hooks/useAdmin";
import axiosInstance from "apps/admin-ui/src/utils/axiosInstance";
import LogoMark from "./logo-mark";

interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Shown only to admins whose role has this permission. */
  permission?: AdminPermission;
  /** Built in a later part: listed, not linked. */
  soon?: boolean;
}

const SECTIONS: { title?: string; items: NavItem[] }[] = [
  { items: [{ href: "/dashboard", label: "Overview", icon: LayoutDashboard }] },
  {
    title: "Marketplace",
    items: [
      { href: "/dashboard/orders", label: "Orders", icon: ClipboardList, permission: "view_orders" },
      { href: "/dashboard/refunds", label: "Refunds", icon: ReceiptText, permission: "manage_refunds" },
      { href: "/dashboard/disputes", label: "Disputes", icon: Gavel, permission: "manage_disputes" },
      { href: "/dashboard/sellers", label: "Sellers", icon: Store, permission: "manage_sellers" },
      { href: "/dashboard/products", label: "Products", icon: PackageSearch, permission: "moderate_products" },
      { href: "/dashboard/categories", label: "Categories", icon: FolderTree, permission: "manage_categories" },
      { href: "/dashboard/payouts", label: "Payouts", icon: Banknote, permission: "manage_payouts" },
      { href: "/dashboard/chat-reports", label: "Reported chats", icon: Flag, permission: "moderate_chats" },
    ],
  },
  {
    title: "Administration",
    items: [
      // Every admin: a rule may name any permission as the reviewer, and the
      // page only lists what this admin's permissions cover.
      { href: "/dashboard/ai-requests", label: "AI requests", icon: BotMessageSquare },
      { href: "/dashboard/ai-workflows", label: "AI workflows", icon: Workflow },
      { href: "/dashboard/team", label: "Team & roles", icon: Users, permission: "manage_admins" },
      { href: "/dashboard/ai-monitoring", label: "AI monitoring", icon: Activity, permission: "view_audit_log" },
      { href: "/dashboard/audit-log", label: "Audit log", icon: ScrollText, permission: "view_audit_log" },
      // Every admin: their own signed-in devices.
      { href: "/dashboard/devices", label: "Signed-in devices", icon: Monitor },
    ],
  },
];

const isActive = (pathname: string, href: string) =>
  href === "/dashboard" ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);

// The same item style as the seller dashboard's sidebar.
const itemClass =
  "flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors outline-none focus-visible:ring-2 focus-visible:ring-sky-500";

/** Signed-in admin frame: permission-aware navigation around every dashboard page. */
const AdminShell = ({ children }: { children: React.ReactNode }) => {
  const router = useRouter();
  const pathname = usePathname();
  const queryClient = useQueryClient();
  const { admin, isLoading, isError, can } = useAdmin();
  const signedOut = !isLoading && !isError && !admin;

  useEffect(() => {
    if (signedOut) router.replace("/login");
  }, [signedOut, router]);

  const logout = useMutation({
    mutationFn: () => axiosInstance.post("/api/logout-admin"),
    onSuccess: () => {
      queryClient.clear();
      router.replace("/login");
    },
  });

  if (isError) {
    return <p role="alert" className="p-8 text-red-400">Your session could not be checked. Please refresh the page.</p>;
  }
  if (!admin) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Loader2 className="animate-spin text-slate-400" aria-label="Loading" />
      </div>
    );
  }

  const sections = SECTIONS.map((section) => ({
    ...section,
    items: section.items.filter((item) => !item.permission || can(item.permission)),
  })).filter((section) => section.items.length > 0);

  return (
    <div className="flex min-h-screen">
      <aside className="sticky top-0 flex h-screen w-64 shrink-0 flex-col border-r border-slate-800 bg-slate-950 p-4">
        <Link
          href="/dashboard"
          className="flex items-center gap-3 rounded-lg p-2 outline-none hover:bg-slate-900 focus-visible:ring-2 focus-visible:ring-sky-500"
        >
          <LogoMark />
          <span className="min-w-0">
            <span className="block font-semibold text-slate-100">Ebuy Admin</span>
            <span className="block truncate text-xs text-slate-400">
              {admin.name} · {admin.roleName}
            </span>
          </span>
        </Link>

        <nav aria-label="Admin" className="mt-6 flex-1 space-y-6 overflow-y-auto pr-1 [scrollbar-width:none]">
          {sections.map((section, index) => (
            <div key={section.title ?? index}>
              {section.title && (
                <h2 className="mb-2 px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  {section.title}
                </h2>
              )}
              <ul className="space-y-1">
                {section.items.map(({ href, label, icon: Icon, soon }) => {
                  if (soon) {
                    return (
                      <li key={href}>
                        <span aria-disabled="true" className={`${itemClass} cursor-default text-slate-500`}>
                          <Icon size={18} aria-hidden="true" />
                          {label}
                          <span className="ml-auto rounded bg-slate-800 px-1.5 py-0.5 text-[10px] uppercase text-slate-400">
                            Soon
                          </span>
                        </span>
                      </li>
                    );
                  }
                  const active = isActive(pathname, href);
                  return (
                    <li key={href}>
                      <Link
                        href={href}
                        aria-current={active ? "page" : undefined}
                        className={`${itemClass} ${
                          active
                            ? "bg-sky-500/15 font-medium text-sky-300"
                            : "text-slate-300 hover:bg-slate-900 hover:text-white"
                        }`}
                      >
                        <Icon size={18} aria-hidden="true" className={active ? "text-sky-400" : "text-slate-400"} />
                        {label}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>

        <div className="border-t border-slate-800 pt-3">
          <button
            type="button"
            disabled={logout.isPending}
            onClick={() => logout.mutate()}
            className={`${itemClass} w-full text-slate-300 hover:bg-red-950/40 hover:text-red-300 disabled:opacity-60`}
          >
            <LogOut size={18} aria-hidden="true" className="text-slate-400" />
            {logout.isPending ? "Signing out…" : "Sign out"}
          </button>
          {logout.isError && (
            <p role="alert" className="mt-1 px-3 text-xs text-red-400">Sign-out failed. Please try again.</p>
          )}
        </div>
      </aside>
      <main className="min-w-0 flex-1 p-8">{children}</main>
    </div>
  );
};

export default AdminShell;
