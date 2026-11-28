import SidebarWrapper from "apps/seller-ui/src/shared/components/sidebar/sidebar";
import React from "react";
import SellerGuard from "apps/seller-ui/src/shared/components/seller-guard";
import ClosedShopBanner from "apps/seller-ui/src/shared/modules/shop/closed-shop-banner";

const Layout = ({ children }: { children: React.ReactNode }) => {
  return (
    <SellerGuard>
      <div className="flex h-full bg-black min-h-screen">
        {/* Sidebar */}
        <aside className="w-[280px] min-w-[250px] max-w-[300px] border-r border-r-slate-800 text-white p-4">
          <div className="sticky top-0">
            <SidebarWrapper />
          </div>
        </aside>
        {/* Main Content */}
        <main className="flex-1">
          <ClosedShopBanner />
          <div className="overflow-auto">{children}</div>
        </main>
      </div>
    </SellerGuard>
  );
};

export default Layout;
