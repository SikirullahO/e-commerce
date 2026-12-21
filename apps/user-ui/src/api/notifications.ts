import axiosInstance from "../utils/axiosInstance";

export interface AppNotification {
  id: string;
  kind: string;
  title: string;
  body: string;
  /** A path inside the storefront, or null. */
  link: string | null;
  read: boolean;
  createdAt: string;
}

export interface NotificationPage {
  notifications: AppNotification[];
  page: number;
  hasMore: boolean;
}

export const notificationKeys = {
  list: ["notifications"] as const,
  unread: ["notifications-unread"] as const,
};

export const fetchNotifications = async (page: number) =>
  (await axiosInstance.get<NotificationPage>("/api/notifications", { params: { page } })).data;

export const fetchUnreadNotificationCount = async () =>
  (await axiosInstance.get<{ count: number }>("/api/notifications/unread-count")).data.count;

export const markNotificationRead = async (id: string) => {
  await axiosInstance.post(`/api/notifications/${id}/read`);
};

export const markAllNotificationsRead = async () => {
  await axiosInstance.post("/api/notifications/read-all");
};

/** Only follow links that stay inside the storefront. */
export const safeInternalLink = (link: string | null) =>
  link && /^\/[A-Za-z0-9]/.test(link) ? link : null;
