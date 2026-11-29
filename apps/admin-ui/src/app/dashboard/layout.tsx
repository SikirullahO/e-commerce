import React from "react";
import AdminShell from "apps/admin-ui/src/shared/admin-shell";

const DashboardLayout = ({ children }: { children: React.ReactNode }) => <AdminShell>{children}</AdminShell>;

export default DashboardLayout;
