import React from "react";
import AdminShell from "apps/admin-ui/src/shared/admin-shell";
import AdminAssistant from "apps/admin-ui/src/shared/assistant";

const DashboardLayout = ({ children }: { children: React.ReactNode }) => (
  <AdminShell>
    {children}
    <AdminAssistant />
  </AdminShell>
);

export default DashboardLayout;
