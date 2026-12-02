"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import React from "react";
import {
  BellRing,
  CalendarClock,
  CalendarPlus,
  Landmark,
  LayoutDashboard,
  ListOrdered,
  LogOut,
  FileBarChart,
  LucideIcon,
  Mail,
  MessageSquareText,
  PackagePlus,
  PackageSearch,
  Settings,
  Store,
  TicketPercent,
  Undo2,
} from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import useSeller from "apps/seller-ui/src/hooks/useSeller";
import {
  fetchSellerUnreadCount,
  sellerNotificationKeys,
} from "apps/seller-ui/src/shared/modules/notifications/notifications-api";
import { fetchSellerUnreadChats, sellerChatKeys } from "apps/seller-ui/src/shared/modules/chat/chat-api";
import { fetchSellerCaseCount, SELLER_CASE_COUNT_KEY } from "apps/seller-ui/src/shared/modules/cases/cases-api";

interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Not built yet: shown, but not linked. */
  soon?: boolean;
  /** Show an unread count next to this item: notifications or chats. */
  badge?: "notifications" | "chat" | "requests";
}

const SECTIONS: { title?: string; items: NavItem[] }[] = [
  { items: [{ href: "/dashboard", label: "Dashboard", icon: LayoutDashboard }] },
  {
    title: "Shop",
    items: [
      { href: "/dashboard/shop", label: "My Shop", icon: Store },
      { href: "/dashboard/orders", label: "Orders", icon: ListOrdered },
      { href: "/dashboard/requests", label: "Requests", icon: Undo2, badge: "requests" },
      { href: "/dashboard/payments", label: "Payments", icon: Landmark },
      { href: "/dashboard/reviews", label: "Reviews", icon: MessageSquareText },
      { href: "/dashboard/ai-reports", label: "AI reports", icon: FileBarChart },
    ],
  },
  {
    title: "Products",
    items: [
      { href: "/dashboard/create-product", label: "Create Product", icon: PackagePlus },
      { href: "/dashboard/all-products", label: "All Products", icon: PackageSearch },
      { href: "/dashboard/discount-codes", label: "Discount Codes", icon: TicketPercent },
    ],
  },
  {
    title: "Events",
    items: [
      { href: "/dashboard/create-event", label: "Create Event", icon: CalendarPlus },
      { href: "/dashboard/all-events", label: "All Events", icon: CalendarClock },
    ],
  },
  {
    title: "Account",
    items: [
      { href: "/dashboard/inbox", label: "Inbox", icon: Mail, badge: "chat" },
      { href: "/dashboard/notifications", label: "Notifications", icon: BellRing, badge: "notifications" },
      { href: "/dashboard/settings", label: "Settings", icon: Settings },
    ],
  },
];

/** The dashboard home matches exactly; other items also match their sub-pages. */
const isActive = (pathname: string, href: string) =>
  href === "/dashboard" ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);

const itemClass =
  "flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors outline-none focus-visible:ring-2 focus-visible:ring-sky-500";

/** Seller dashboard navigation: shop identity, grouped links and log out. */
const SidebarWrapper = () => {
  const pathname = usePathname();
  const { seller } = useSeller();
  const unread = useQuery({
    queryKey: sellerNotificationKeys.unread,
    queryFn: fetchSellerUnreadCount,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  });
  const unreadChats = useQuery({
    queryKey: sellerChatKeys.unread,
    queryFn: fetchSellerUnreadChats,
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
  });
  const openRequests = useQuery({
    queryKey: SELLER_CASE_COUNT_KEY,
    queryFn: fetchSellerCaseCount,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  });
  const counts = { notifications: unread.data ?? 0, chat: unreadChats.data ?? 0, requests: openRequests.data ?? 0 };
  const shop = seller?.shop as
    | { name: string; address: string; avatarUrl: string | null }
    | null
    | undefined;

  return (
    <div className="flex h-full flex-col">
      <Link
        href="/dashboard/shop"
        className="flex items-center gap-3 rounded-lg p-2 hover:bg-slate-900 outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
      >
        {shop?.avatarUrl ? (
          <img src={shop.avatarUrl} alt="" className="h-10 w-10 shrink-0 rounded-lg object-cover" />
        ) : (
          <span
            aria-hidden="true"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-sky-600 font-semibold text-white"
          >
            {shop?.name?.trim().charAt(0).toUpperCase() || "E"}
          </span>
        )}
        <span className="min-w-0">
          <span className="block truncate font-semibold text-slate-100">{shop?.name ?? "Your shop"}</span>
          <span className="block truncate text-xs text-slate-400">{shop?.address ?? "Ebuy Seller Centre"}</span>
        </span>
      </Link>

      <nav aria-label="Seller dashboard" className="mt-6 flex-1 space-y-6 overflow-y-auto pr-1 [scrollbar-width:none]">
        {SECTIONS.map((section, index) => (
          <div key={section.title ?? index}>
            {section.title && (
              <h2 className="mb-2 px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                {section.title}
              </h2>
            )}
            <ul className="space-y-1">
              {section.items.map(({ href, label, icon: Icon, soon, badge }) => {
                if (soon) {
                  return (
                    <li key={href}>
                      <span className={`${itemClass} cursor-default text-slate-500`} aria-disabled="true">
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
                      {badge && counts[badge] > 0 && (
                        <span className="ml-auto rounded-full bg-sky-500 px-1.5 py-0.5 text-[11px] font-semibold text-white">
                          {counts[badge] > 99 ? "99+" : counts[badge]}
                          <span className="sr-only">{badge === "requests" ? " waiting" : " unread"}</span>
                        </span>
                      )}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      <div className="border-t border-slate-800 pt-3">
        <Link href="/dashboard/logout" className={`${itemClass} text-slate-300 hover:bg-red-950/40 hover:text-red-300`}>
          <LogOut size={18} aria-hidden="true" className="text-slate-400" />
          Log out
        </Link>
      </div>
    </div>
  );
};

export default SidebarWrapper;
