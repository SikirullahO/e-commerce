"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import React, { useEffect } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Banknote,
  ClipboardList,
  FolderTree,
  LayoutDashboard,
  Loader2,
  LogOut,
  LucideIcon,
  PackageSearch,
  ReceiptText,
  ScrollText,
  Store,
  Users,
} from "lucide-react";
import useAdmin, { AdminPermission } from "apps/admin-ui/src/hooks/useAdmin";
import axiosInstance from "apps/admin-ui/src/utils/axiosInstance";

interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Shown only to admins whose role has this permission. */
  permission?: AdminPermission;
  /** Built in a later part: listed, not linked. */
  soon?: boolean;
}

const NAV: NavItem[] = [
  { href: "/dashboard", label: "Overview", icon: LayoutDashboard },
  { href: "/dashboard/orders", label: "Orders", icon: ClipboardList, permission: "view_orders", soon: true },
  { href: "/dashboard/refunds", label: "Refunds", icon: ReceiptText, permission: "manage_refunds", soon: true },
  { href: "/dashboard/sellers", label: "Sellers", icon: Store, permission: "manage_sellers", soon: true },
  { href: "/dashboard/products", label: "Products", icon: PackageSearch, permission: "moderate_products", soon: true },
  { href: "/dashboard/categories", label: "Categories", icon: FolderTree, permission: "manage_categories", soon: true },
  { href: "/dashboard/payouts", label: "Payouts", icon: Banknote, permission: "manage_payouts", soon: true },
  { href: "/dashboard/team", label: "Team & roles", icon: Users, permission: "manage_admins" },
  { href: "/dashboard/audit-log", label: "Audit log", icon: ScrollText, permission: "view_audit_log" },
];

const isActive = (pathname: string, href: string) =>
  href === "/dashboard" ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);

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
    return <p role="alert" className="p-8 text-red-600">Your session could not be checked. Please refresh the page.</p>;
  }
  if (!admin) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Loader2 className="animate-spin text-slate-400" aria-label="Loading" />
      </div>
    );
  }

  const items = NAV.filter((item) => !item.permission || can(item.permission));

  return (
    <div className="flex min-h-screen">
      <aside className="sticky top-0 flex h-screen w-60 shrink-0 flex-col border-r border-slate-200 bg-white p-4">
        <div className="px-2">
          <p className="text-lg font-semibold">Ebuy Admin</p>
          <p className="truncate text-xs text-slate-500">{admin.name} · {admin.roleName}</p>
        </div>
        <nav aria-label="Admin" className="mt-6 flex-1 overflow-y-auto">
          <ul className="space-y-1">
            {items.map(({ href, label, icon: Icon, soon }) => {
              if (soon) {
                return (
                  <li key={href}>
                    <span aria-disabled="true" className="flex items-center gap-3 rounded-md px-3 py-2 text-sm text-slate-400">
                      <Icon size={17} aria-hidden="true" /> {label}
                      <span className="ml-auto rounded bg-slate-100 px-1.5 text-[10px] uppercase">Soon</span>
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
                    className={`flex items-center gap-3 rounded-md px-3 py-2 text-sm ${
                      active ? "bg-indigo-50 font-medium text-indigo-700" : "text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    <Icon size={17} aria-hidden="true" /> {label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
        <button
          type="button"
          disabled={logout.isPending}
          onClick={() => logout.mutate()}
          className="flex items-center gap-3 rounded-md px-3 py-2 text-sm text-slate-700 hover:bg-red-50 hover:text-red-700 disabled:opacity-60"
        >
          <LogOut size={17} aria-hidden="true" /> {logout.isPending ? "Signing out…" : "Sign out"}
        </button>
      </aside>
      <main className="min-w-0 flex-1 p-8">{children}</main>
    </div>
  );
};

export default AdminShell;
