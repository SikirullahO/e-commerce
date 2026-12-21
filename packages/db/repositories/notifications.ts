import { query, queryOne, Queryable } from "../index";

/**
 * Reading and marking notifications. They are created by database triggers
 * when the underlying event happens (see migration 0025). Every query is
 * scoped to one recipient, which callers take from the signed-in session.
 */

export type Recipient = { type: "user" | "seller"; id: string };

export interface Notification {
  id: string;
  kind: string;
  title: string;
  body: string;
  /** A path inside the app, or null. */
  link: string | null;
  readAt: Date | null;
  createdAt: Date;
}

/** How long notifications are kept. */
export const NOTIFICATION_RETENTION_DAYS = 90;

// Fixed column names per recipient type; never taken from input.
const RECIPIENT_COLUMN: Record<Recipient["type"], string> = {
  user: "user_id",
  seller: "seller_id",
};

const COLUMNS = `id, kind, title, body, link, read_at AS "readAt", created_at AS "createdAt"`;

export const listNotifications = (
  recipient: Recipient,
  options: { limit: number; offset: number; unreadOnly?: boolean },
  db?: Queryable,
) =>
  query<Notification>(
    `SELECT ${COLUMNS} FROM notifications
     WHERE ${RECIPIENT_COLUMN[recipient.type]} = $1 AND (NOT $4 OR read_at IS NULL)
     ORDER BY created_at DESC, id
     LIMIT $2 OFFSET $3`,
    [recipient.id, options.limit, options.offset, options.unreadOnly ?? false],
    db,
  );

export const countUnreadNotifications = async (recipient: Recipient, db?: Queryable) =>
  (
    await queryOne<{ count: number }>(
      `SELECT count(*)::int AS count FROM notifications
       WHERE ${RECIPIENT_COLUMN[recipient.type]} = $1 AND read_at IS NULL`,
      [recipient.id],
      db,
    )
  )?.count ?? 0;

/** Marks one of the recipient's notifications read. False if it is not theirs. */
export const markNotificationRead = async (recipient: Recipient, id: string, db?: Queryable) =>
  (await queryOne<{ id: string }>(
    `UPDATE notifications SET read_at = COALESCE(read_at, now())
     WHERE id = $1 AND ${RECIPIENT_COLUMN[recipient.type]} = $2
     RETURNING id`,
    [id, recipient.id],
    db,
  )) !== null;

/** Marks all the recipient's notifications read; returns how many changed. */
export const markAllNotificationsRead = async (recipient: Recipient, db?: Queryable) =>
  (
    await query<{ id: string }>(
      `UPDATE notifications SET read_at = now()
       WHERE ${RECIPIENT_COLUMN[recipient.type]} = $1 AND read_at IS NULL
       RETURNING id`,
      [recipient.id],
      db,
    )
  ).length;

/** Deletes notifications older than the retention period, in batches. */
export const purgeOldNotifications = async (batchSize: number, db?: Queryable) =>
  (
    await query<{ id: string }>(
      `DELETE FROM notifications WHERE id IN (
         SELECT id FROM notifications
         WHERE created_at < now() - make_interval(days => $1)
         LIMIT $2
       )
       RETURNING id`,
      [NOTIFICATION_RETENTION_DAYS, batchSize],
      db,
    )
  ).length;
