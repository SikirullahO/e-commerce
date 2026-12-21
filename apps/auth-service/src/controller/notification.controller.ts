import { NextFunction, Request, Response } from "express";
import { AuthError, NotFoundError } from "@packages/error-handler";
import {
  countUnreadNotifications,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  Notification,
  Recipient,
} from "@packages/db/repositories/notifications";
import { isUuid } from "@packages/utils/ids";

const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 50;
/** Far beyond any real history; keeps the database offset in range. */
const MAX_PAGE = 100_000;

/** The recipient is always the signed-in buyer or seller, never an id from the request. */
const recipientFor = (role: Recipient["type"]) => (req: Request): Recipient => {
  const account = role === "user" ? req.user : req.seller;
  if (!account) throw new AuthError();
  return { type: role, id: account.id };
};

const toApiNotification = (notification: Notification) => ({
  id: notification.id,
  kind: notification.kind,
  title: notification.title,
  body: notification.body,
  link: notification.link,
  read: notification.readAt !== null,
  createdAt: notification.createdAt,
});

const parsePage = (query: Request["query"]) => {
  const page = Math.min(Math.max(parseInt(String(query.page ?? ""), 10) || 1, 1), MAX_PAGE);
  const requested = parseInt(String(query.limit ?? ""), 10) || DEFAULT_PAGE_SIZE;
  const limit = Math.min(Math.max(requested, 1), MAX_PAGE_SIZE);
  return { page, limit, offset: (page - 1) * limit, unreadOnly: query.unread === "true" };
};

/** List, count and mark-read handlers for one kind of account. */
export const notificationHandlers = (role: Recipient["type"]) => {
  const recipient = recipientFor(role);

  const list = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { page, limit, offset, unreadOnly } = parsePage(req.query);
      // One extra row tells whether another page exists.
      const items = await listNotifications(recipient(req), { limit: limit + 1, offset, unreadOnly });
      return res.status(200).json({
        success: true,
        notifications: items.slice(0, limit).map(toApiNotification),
        page,
        hasMore: items.length > limit,
      });
    } catch (error) {
      return next(error);
    }
  };

  const unreadCount = async (req: Request, res: Response, next: NextFunction) => {
    try {
      return res.status(200).json({ success: true, count: await countUnreadNotifications(recipient(req)) });
    } catch (error) {
      return next(error);
    }
  };

  const markRead = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { id } = req.params;
      // Someone else's notification looks exactly like one that does not exist.
      if (!isUuid(id) || !(await markNotificationRead(recipient(req), id))) {
        throw new NotFoundError("Notification not found.");
      }
      return res.status(200).json({ success: true });
    } catch (error) {
      return next(error);
    }
  };

  const markAllRead = async (req: Request, res: Response, next: NextFunction) => {
    try {
      return res.status(200).json({ success: true, updated: await markAllNotificationsRead(recipient(req)) });
    } catch (error) {
      return next(error);
    }
  };

  return { list, unreadCount, markRead, markAllRead };
};
