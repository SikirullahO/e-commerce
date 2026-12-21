import axiosInstance from "apps/seller-ui/src/utils/axiosInstance";

export interface SellerNotification {
  id: string;
  kind: string;
  title: string;
  body: string;
  /** A path inside the seller dashboard, or null. */
  link: string | null;
  read: boolean;
  createdAt: string;
}

export const sellerNotificationKeys = {
  list: ["seller-notifications"] as const,
  unread: ["seller-notifications-unread"] as const,
};

export const fetchSellerNotifications = async (page: number) =>
  (
    await axiosInstance.get<{ notifications: SellerNotification[]; page: number; hasMore: boolean }>(
      "/api/seller/notifications",
      { params: { page } },
    )
  ).data;

export const fetchSellerUnreadCount = async () =>
  (await axiosInstance.get<{ count: number }>("/api/seller/notifications/unread-count")).data.count;

export const markSellerNotificationRead = async (id: string) => {
  await axiosInstance.post(`/api/seller/notifications/${id}/read`);
};

export const markAllSellerNotificationsRead = async () => {
  await axiosInstance.post("/api/seller/notifications/read-all");
};

/** Only follow links that stay inside the dashboard. */
export const safeInternalLink = (link: string | null) =>
  link && /^\/[A-Za-z0-9]/.test(link) ? link : null;
