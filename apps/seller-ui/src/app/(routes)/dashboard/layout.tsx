import SidebarWrapper from "apps/seller-ui/src/shared/components/sidebar/sidebar";
import React from "react";
import SellerGuard from "apps/seller-ui/src/shared/components/seller-guard";
import ClosedShopBanner from "apps/seller-ui/src/shared/modules/shop/closed-shop-banner";
import AccountStatusBanner from "apps/seller-ui/src/shared/modules/shop/account-status-banner";
import SellerAssistant from "apps/seller-ui/src/shared/components/assistant";

const Layout = ({ children }: { children: React.ReactNode }) => {
  return (
    <SellerGuard>
      <div className="flex h-full bg-black min-h-screen">
        {/* Sidebar */}
        <aside className="sticky top-0 h-screen w-64 shrink-0 border-r border-slate-800 bg-slate-950 p-4 text-white">
          <SidebarWrapper />
        </aside>
        {/* Main Content */}
        <main className="min-w-0 flex-1">
          <ClosedShopBanner />
          <AccountStatusBanner />
          {/* Room below each page for the floating assistant button, so it never covers a page's last buttons. */}
          <div className="overflow-auto pb-24">{children}</div>
        </main>
        <SellerAssistant />
      </div>
    </SellerGuard>
  );
};

export default Layout;
