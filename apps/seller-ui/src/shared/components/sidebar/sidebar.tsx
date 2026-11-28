"use client";

import useSeller from "apps/seller-ui/src/hooks/useSeller";
import useSidebar from "apps/seller-ui/src/hooks/useSidebar";
import { usePathname } from "next/navigation";
import React, { useEffect } from "react";
import Box from "../box";
import { Sidebar } from "./sidebar.styles";
import Link from "next/link";
import { Logo } from "apps/seller-ui/src/assets/svgs/logo";
import SidebarItem from "./sidebar.item";
import { HomeIcon } from "apps/seller-ui/src/assets/icons/home";
import SidebarMenu from "./sidebar.menu";
import {
  BellPlus,
  BellRing,
  CalendarPlus,
  ListOrdered,
  LogOut,
  Mail,
  PackageSearch,
  Settings,
  SquarePlus,
  Store,
  TicketPercent,
} from "lucide-react";
import { PaymentIcon } from "apps/seller-ui/src/assets/icons/payment";

const SidebarWrapper = () => {
  const { activeSidebar, setActiveSidebar } = useSidebar();
  const pathName = usePathname();
  const { seller } = useSeller();

  useEffect(() => {
    setActiveSidebar(pathName);
  }, [pathName, setActiveSidebar]);

  const getIconColor = (route: string) =>
    activeSidebar == route ? "#0085ff" : "#969696";

  return (
    <Box
      css={{
        height: "100vh",
        zIndex: 202,
        position: "sticky",
        padding: "8px",
        top: "0",
        overflowY: "scroll",
        scrollbarWidth: "none",
      }}
      className="sidebar-wrapper"
    >
      <Sidebar.Header>
        <Box>
          <Link href={"/"} className="flex justify-center text-center gap-2">
            <Logo />
            <Box>
              <h3 className="text-xl font-medium text-[#ecedee]">
                {seller?.shop?.name}
              </h3>
              <h5 className="font-medium pl-2 text-xs text-[#ecedeecf] whitespace-nowrap overflow-hidden text-ellipsis max-w-[170px]">
                {seller?.shop?.address}
              </h5>
            </Box>
          </Link>
        </Box>
      </Sidebar.Header>

      <div className="block my-3 h-full">
        <Sidebar.Body className="body sidebar">
          <SidebarItem
            title="Dashboard"
            icon={<HomeIcon fill={getIconColor("/dashboard")} />}
            isActive={activeSidebar == "/dashboard"}
            href="/dashboard"
          />
          <div className="mt-2 block">
            <SidebarMenu title="Main Menu">
              <SidebarItem
                icon={
                  <Store size={24} color={getIconColor("/dashboard/shop")} />
                }
                title="My Shop"
                isActive={activeSidebar.startsWith("/dashboard/shop")}
                href="/dashboard/shop"
              />
              <SidebarItem
                icon={
                  <ListOrdered
                    size={26}
                    color={getIconColor("/dashboard/orders")}
                  />
                }
                title="Orders"
                isActive={activeSidebar == "/dashboard/orders"}
                href="/dashboard/orders"
              />

              <SidebarItem
                icon={
                  <PaymentIcon
                    size={26}
                    color={getIconColor("/dashboard/payments")}
                  />
                }
                title="Payments"
                isActive={activeSidebar == "/dashboard/payments"}
                href="/dashboard/payments"
              />
            </SidebarMenu>

            <SidebarMenu title="Products">
              <SidebarItem
                icon={
                  <SquarePlus
                    size={24}
                    color={getIconColor("/dashboard/create-product")}
                  />
                }
                title="Create Product"
                isActive={activeSidebar == "/dashboard/create-product"}
                href="/dashboard/create-product"
              />

              <SidebarItem
                icon={
                  <PackageSearch
                    size={22}
                    color={getIconColor("/dashboard/all-products")}
                  />
                }
                title="All Products"
                isActive={activeSidebar == "/dashboard/all-products"}
                href="/dashboard/all-products"
              />
            </SidebarMenu>
            <SidebarMenu title="Events">
              <SidebarItem
                icon={
                  <CalendarPlus
                    size={24}
                    color={getIconColor("/dashboard/create-event")}
                  />
                }
                title="Create Event"
                isActive={activeSidebar == "/dashboard/create-event"}
                href="/dashboard/create-event"
              />

              <SidebarItem
                icon={
                  <BellPlus
                    size={24}
                    color={getIconColor("/dashboard/all-events")}
                  />
                }
                title="All Events"
                isActive={activeSidebar == "/dashboard/all-events"}
                href="/dashboard/all-events"
              />
            </SidebarMenu>

            <SidebarMenu title="Controllers">
              <SidebarItem
                icon={
                  <Mail size={20} color={getIconColor("/dashboard/inbox")} />
                }
                title="Inbox"
                isActive={activeSidebar == "/dashboard/inbox"}
                href="/dashboard/inbox"
              />
              <SidebarItem
                icon={
                  <Settings
                    size={20}
                    color={getIconColor("/dashboard/settings")}
                  />
                }
                title="Settings"
                isActive={activeSidebar == "/dashboard/settings"}
                href="/dashboard/settings"
              />

              <SidebarItem
                icon={
                  <BellRing
                    size={24}
                    color={getIconColor("/dashboard/notifications")}
                  />
                }
                title="Notifications"
                isActive={activeSidebar == "/dashboard/notifications"}
                href="/dashboard/notifications"
              />
            </SidebarMenu>
            <SidebarMenu title="Extras">
              <SidebarItem
                icon={
                  <TicketPercent
                    size={22}
                    color={getIconColor("/dashboard/discount-codes")}
                  />
                }
                title="Discount Codes"
                isActive={activeSidebar == "/dashboard/discount-codes"}
                href="/dashboard/discount-codes"
              />

              <SidebarItem
                icon={
                  <LogOut size={20} color={getIconColor("/dashboard/logout")} />
                }
                title="Logout"
                isActive={activeSidebar == "/dashboard/logout"}
                href="/dashboard/logout"
              />
            </SidebarMenu>
          </div>
        </Sidebar.Body>
      </div>
    </Box>
  );
};

export default SidebarWrapper;
