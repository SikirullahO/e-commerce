import { useQuery } from "@tanstack/react-query";
import { isUnauthenticated } from "packages/utils/http";
import axiosInstance from "../utils/axiosInstance";

export type AdminPermission =
  | "view_dashboard"
  | "view_orders"
  | "manage_refunds"
  | "manage_sellers"
  | "moderate_products"
  | "manage_categories"
  | "manage_payouts"
  | "moderate_chats"
  | "manage_disputes"
  | "view_audit_log"
  | "manage_admins";

export interface SignedInAdmin {
  id: string;
  name: string;
  email: string;
  roleName: string;
  permissions: AdminPermission[];
}

export const ADMIN_QUERY_KEY = ["admin"];

/** The signed-in admin, or null for a visitor who is not signed in. */
const fetchAdmin = async (): Promise<SignedInAdmin | null> => {
  try {
    return (await axiosInstance.get<{ admin: SignedInAdmin }>("/api/logged-in-admin")).data.admin;
  } catch (error) {
    if (isUnauthenticated(error)) return null;
    throw error;
  }
};

/**
 * The signed-in admin and their permissions. The app uses the permissions
 * only to decide what to show; the server checks them on every request.
 */
const useAdmin = () => {
  const query = useQuery({
    queryKey: ADMIN_QUERY_KEY,
    queryFn: fetchAdmin,
    staleTime: 60_000,
    retry: 1,
  });
  const admin = query.data;
  const can = (permission: AdminPermission) => admin?.permissions.includes(permission) ?? false;
  return { admin, isLoading: query.isLoading, isError: query.isError, can };
};

export default useAdmin;
