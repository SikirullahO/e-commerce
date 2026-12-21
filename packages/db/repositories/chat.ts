import { query, queryOne, Queryable, withTransaction } from "../index";
import { Actor, recordAuditEvent } from "./admins";
import { openShopSql } from "./visibility";

/**
 * Buyer-seller chat. Every function takes the acting participant from the
 * session (a buyer's user id, or a seller's shop id) and only ever touches
 * conversations that participant is part of.
 */

export type ChatSide = "buyer" | "seller";
export type Participant = { side: "buyer"; userId: string } | { side: "seller"; shopId: string };

/** At most this many messages per minute from one buyer or one shop. */
export const MESSAGES_PER_MINUTE = 20;
/** At most this many new conversations a day from one buyer. */
export const NEW_CONVERSATIONS_PER_DAY = 20;

/** SQL that limits `c` (conversations) to the participant; uses $1. */
const OWN = (p: Participant) => (p.side === "buyer" ? "c.user_id = $1" : "c.shop_id = $1");
const ownerId = (p: Participant) => (p.side === "buyer" ? p.userId : p.shopId);
const MY_READ = (p: Participant) => (p.side === "buyer" ? "c.buyer_last_read_id" : "c.seller_last_read_id");

export interface ConversationSummary {
  id: string;
  shop: { id: string; name: string; avatarUrl: string | null };
  buyer: { name: string };
  lastMessage: { body: string; sender: ChatSide; createdAt: string } | null;
  unreadCount: number;
  lastMessageAt: Date;
}

/** The participant's conversations, most recent first, each with its last message and unread count. */
export const listConversations = (p: Participant, options: { limit: number; offset: number }, db?: Queryable) =>
  query<ConversationSummary>(
    `SELECT c.id,
            json_build_object('id', s.id, 'name', s.name, 'avatarUrl', s.avatar_url) AS shop,
            json_build_object('name', u.name) AS buyer,
            (SELECT json_build_object('body', left(m.body, 140), 'sender', m.sender, 'createdAt', m.created_at)
             FROM conversation_messages m WHERE m.conversation_id = c.id ORDER BY m.id DESC LIMIT 1) AS "lastMessage",
            (SELECT count(*)::int FROM conversation_messages m
             WHERE m.conversation_id = c.id AND m.id > ${MY_READ(p)} AND m.sender <> '${p.side}') AS "unreadCount",
            c.last_message_at AS "lastMessageAt"
     FROM conversations c
     JOIN shops s ON s.id = c.shop_id
     JOIN users u ON u.id = c.user_id
     WHERE ${OWN(p)}
     ORDER BY c.last_message_at DESC, c.id
     LIMIT $2 OFFSET $3`,
    [ownerId(p), options.limit, options.offset],
    db,
  );

/** How many of the participant's conversations have unread messages. */
export const countUnreadConversations = async (p: Participant, db?: Queryable) => {
  const row = await queryOne<{ n: number }>(
    `SELECT count(*)::int AS n FROM conversations c
     WHERE ${OWN(p)} AND EXISTS (
       SELECT 1 FROM conversation_messages m
       WHERE m.conversation_id = c.id AND m.id > ${MY_READ(p)} AND m.sender <> '${p.side}')`,
    [ownerId(p)],
    db,
  );
  return row?.n ?? 0;
};

export interface ConversationHeader {
  id: string;
  shop: { id: string; name: string; avatarUrl: string | null };
  buyer: { name: string };
  createdAt: Date;
  /** The other side's read position, for "seen" ticks. */
  otherLastReadId: number;
  /** The participant has an open report on this conversation. */
  reported: boolean;
}

export const findConversation = (p: Participant, conversationId: string, db?: Queryable) =>
  queryOne<ConversationHeader>(
    `SELECT c.id,
            json_build_object('id', s.id, 'name', s.name, 'avatarUrl', s.avatar_url) AS shop,
            json_build_object('name', u.name) AS buyer,
            c.created_at AS "createdAt",
            ${p.side === "buyer" ? "c.seller_last_read_id" : "c.buyer_last_read_id"} AS "otherLastReadId",
            EXISTS (SELECT 1 FROM conversation_reports r WHERE r.conversation_id = c.id
                    AND r.reported_by = '${p.side}' AND r.resolved_at IS NULL) AS reported
     FROM conversations c
     JOIN shops s ON s.id = c.shop_id
     JOIN users u ON u.id = c.user_id
     WHERE ${OWN(p)} AND c.id = $2`,
    [ownerId(p), conversationId],
    db,
  );

/** The participant's conversation with a shop (buyer) or buyer of an order (seller), if one exists. */
export const findConversationWith = async (
  p: Participant,
  other: { shopId: string } | { orderId: string },
  db?: Queryable,
) => {
  const row = await queryOne<{ id: string }>(
    p.side === "buyer" && "shopId" in other
      ? "SELECT id FROM conversations WHERE user_id = $1 AND shop_id = $2"
      : `SELECT c.id FROM conversations c
         JOIN orders o ON o.user_id = c.user_id
         JOIN shop_orders so ON so.order_id = o.id AND so.shop_id = c.shop_id
         WHERE c.shop_id = $1 AND o.id = $2`,
    [ownerId(p), "shopId" in other ? other.shopId : other.orderId],
    db,
  );
  return row?.id ?? null;
};

export interface ChatMessage {
  id: number;
  sender: ChatSide;
  body: string;
  createdAt: Date;
  product: { id: string; title: string; slug: string } | null;
  order: { id: string; orderNumber: string } | null;
}

const MESSAGE_SELECT = `
  SELECT m.id, m.sender, m.body, m.created_at AS "createdAt",
         CASE WHEN pr.id IS NOT NULL THEN json_build_object('id', pr.id, 'title', pr.title, 'slug', pr.slug) END AS product,
         CASE WHEN o.id IS NOT NULL THEN json_build_object('id', o.id, 'orderNumber', o.order_number) END AS "order"
  FROM conversation_messages m
  LEFT JOIN products pr ON pr.id = m.product_id
  LEFT JOIN orders o ON o.id = m.order_id`;

/**
 * Messages of one of the participant's conversations, oldest first: the
 * latest page, an older page (`beforeId`) or only new ones (`afterId`).
 * Null when the conversation is not the participant's.
 */
export const listMessages = async (
  p: Participant,
  conversationId: string,
  options: { beforeId?: number; afterId?: number; limit: number },
  db?: Queryable,
): Promise<ChatMessage[] | null> => {
  const own = await queryOne(`SELECT 1 FROM conversations c WHERE ${OWN(p)} AND c.id = $2`, [ownerId(p), conversationId], db);
  if (!own) return null;
  const rows = await query<ChatMessage>(
    `${MESSAGE_SELECT}
     WHERE m.conversation_id = $1
       AND ($2::bigint IS NULL OR m.id < $2)
       AND ($3::bigint IS NULL OR m.id > $3)
     ORDER BY m.id ${options.afterId !== undefined ? "ASC" : "DESC"}
     LIMIT $4`,
    [conversationId, options.beforeId ?? null, options.afterId ?? null, options.limit],
    db,
  );
  return options.afterId !== undefined ? rows : rows.reverse();
};

export interface NewMessage {
  body: string;
  productId?: string | null;
  orderId?: string | null;
}

export type SendResult =
  | { status: "sent"; conversationId: string; messageId: number }
  | { status: "not_found" }
  /** The shop is not open to buyers, or the order is not this shop's. */
  | { status: "unavailable" }
  /** The product or order does not belong to this conversation. */
  | { status: "invalid_context" }
  | { status: "rate_limited" };

/** Checks rate limits, the message's context, then inserts it. Runs in the caller's transaction. */
const insertMessage = async (
  client: Queryable,
  conversation: { id: string; userId: string; shopId: string },
  side: ChatSide,
  message: NewMessage,
): Promise<SendResult> => {
  await lockSender(client, side, side === "buyer" ? conversation.userId : conversation.shopId);
  // Messages in one conversation commit one at a time, so their ids arrive in
  // order and a client polling "after the last id" never skips one.
  await queryOne("SELECT 1 FROM conversations WHERE id = $1 FOR UPDATE", [conversation.id], client);
  const recent = await queryOne<{ n: number }>(
    `SELECT count(*)::int AS n FROM conversation_messages m JOIN conversations c ON c.id = m.conversation_id
     WHERE ${side === "buyer" ? "c.user_id = $1" : "c.shop_id = $1"} AND m.sender = $2
       AND m.created_at > now() - interval '1 minute'`,
    [side === "buyer" ? conversation.userId : conversation.shopId, side],
    client,
  );
  if ((recent?.n ?? 0) >= MESSAGES_PER_MINUTE) return { status: "rate_limited" };

  if (message.productId) {
    const product = await queryOne(
      "SELECT 1 FROM products WHERE id = $1 AND shop_id = $2 AND deleted_at IS NULL",
      [message.productId, conversation.shopId],
      client,
    );
    if (!product) return { status: "invalid_context" };
  }
  if (message.orderId) {
    const order = await queryOne(
      `SELECT 1 FROM orders o JOIN shop_orders so ON so.order_id = o.id
       WHERE o.id = $1 AND o.user_id = $2 AND so.shop_id = $3`,
      [message.orderId, conversation.userId, conversation.shopId],
      client,
    );
    if (!order) return { status: "invalid_context" };
  }

  const inserted = await queryOne<{ id: number }>(
    `INSERT INTO conversation_messages (conversation_id, sender, body, product_id, order_id)
     VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [conversation.id, side, message.body, message.productId ?? null, message.orderId ?? null],
    client,
  );
  return { status: "sent", conversationId: conversation.id, messageId: inserted!.id };
};

// Advisory lock namespaces (two-key form), one per kind of sender.
const SENDER_LOCKS: Record<ChatSide, number> = { buyer: 4_022_032, seller: 4_022_033 };

/**
 * One send at a time per buyer or shop, so the per-minute and per-day limits
 * are checked against every earlier send, not raced by parallel requests.
 */
const lockSender = (client: Queryable, side: ChatSide, id: string) =>
  queryOne("SELECT pg_advisory_xact_lock($1, hashtext($2))", [SENDER_LOCKS[side], id], client);

/** Gets or creates the conversation between a buyer and a shop, noting who started it. */
const openConversation = async (client: Queryable, userId: string, shopId: string, startedBy: ChatSide) =>
  (await queryOne<{ id: string; created: boolean }>(
    `INSERT INTO conversations (user_id, shop_id, started_by) VALUES ($1, $2, $3)
     ON CONFLICT (user_id, shop_id) DO UPDATE SET user_id = EXCLUDED.user_id
     RETURNING id, (xmax = 0) AS created`,
    [userId, shopId, startedBy],
    client,
  ))!;

/**
 * A buyer writes to a shop: continues their conversation with it, or starts
 * one if the shop is open to buyers (and the buyer is within the daily limit).
 */
export const sendBuyerMessageToShop = (userId: string, shopId: string, message: NewMessage) =>
  withTransaction((client) => sendBuyerMessageToShopIn(client, userId, shopId, message));

/** sendBuyerMessageToShop inside the caller's transaction (e.g. an approved assistant request). */
export const sendBuyerMessageToShopIn = async (client: Queryable, userId: string, shopId: string, message: NewMessage): Promise<SendResult> => {
  await lockSender(client, "buyer", userId);
  const existing = await queryOne<{ id: string }>(
    "SELECT id FROM conversations WHERE user_id = $1 AND shop_id = $2",
    [userId, shopId],
    client,
  );
  if (!existing) {
    const open = await queryOne(`SELECT 1 FROM shops s WHERE s.id = $1 AND ${openShopSql("s")}`, [shopId], client);
    if (!open) return { status: "unavailable" };
    const today = await queryOne<{ n: number }>(
      `SELECT count(*)::int AS n FROM conversations
       WHERE user_id = $1 AND started_by = 'buyer' AND created_at > now() - interval '1 day'`,
      [userId],
      client,
    );
    if ((today?.n ?? 0) >= NEW_CONVERSATIONS_PER_DAY) return { status: "rate_limited" };
  }
  const conversation = existing ?? (await openConversation(client, userId, shopId, "buyer"));
  return insertMessage(client, { id: conversation.id, userId, shopId }, "buyer", message);
};

/**
 * A seller writes to the buyer of one of their orders (sellers cannot
 * message buyers who never ordered from them).
 */
export const sendSellerMessageAboutOrder = (shopId: string, orderId: string, message: NewMessage) =>
  withTransaction(async (client): Promise<SendResult> => {
    const order = await queryOne<{ userId: string }>(
      `SELECT o.user_id AS "userId" FROM orders o JOIN shop_orders so ON so.order_id = o.id
       WHERE o.id = $1 AND so.shop_id = $2 AND o.status IN ('paid', 'confirmed')`,
      [orderId, shopId],
      client,
    );
    if (!order) return { status: "unavailable" };
    const conversation = await openConversation(client, order.userId, shopId, "seller");
    return insertMessage(client, { id: conversation.id, userId: order.userId, shopId }, "seller", {
      ...message,
      orderId: message.orderId ?? orderId,
    });
  });

/** Writes in an existing conversation of the participant's. */
export const sendMessage = (p: Participant, conversationId: string, message: NewMessage) =>
  withTransaction(async (client): Promise<SendResult> => {
    const conversation = await queryOne<{ id: string; userId: string; shopId: string }>(
      `SELECT c.id, c.user_id AS "userId", c.shop_id AS "shopId" FROM conversations c
       WHERE ${OWN(p)} AND c.id = $2`,
      [ownerId(p), conversationId],
      client,
    );
    if (!conversation) return { status: "not_found" };
    return insertMessage(client, conversation, p.side, message);
  });

/**
 * Marks the conversation read up to a message id (never past the last
 * message, never backwards). False when it is not the participant's.
 */
export const markConversationRead = async (p: Participant, conversationId: string, upToId: number, db?: Queryable) => {
  const column = p.side === "buyer" ? "buyer_last_read_id" : "seller_last_read_id";
  const row = await queryOne<{ id: string }>(
    `UPDATE conversations c SET ${column} = GREATEST(c.${column}, LEAST($3::bigint,
       (SELECT COALESCE(max(m.id), 0) FROM conversation_messages m WHERE m.conversation_id = c.id)))
     WHERE ${OWN(p)} AND c.id = $2 RETURNING c.id`,
    [ownerId(p), conversationId, upToId],
    db,
  );
  return row !== null;
};

export type ReportResult = "reported" | "not_found" | "already_reported" | "empty";

/** Reports a conversation to Ebuy; the report covers every message so far. */
export const reportConversation = (p: Participant, conversationId: string, reason: string) =>
  withTransaction(async (client): Promise<ReportResult> => {
    const conversation = await queryOne<{ lastId: number | null }>(
      `SELECT (SELECT max(m.id) FROM conversation_messages m WHERE m.conversation_id = c.id) AS "lastId"
       FROM conversations c WHERE ${OWN(p)} AND c.id = $2 FOR UPDATE`,
      [ownerId(p), conversationId],
      client,
    );
    if (!conversation) return "not_found";
    if (!conversation.lastId) return "empty";
    const inserted = await queryOne(
      `INSERT INTO conversation_reports (conversation_id, reported_by, reason, up_to_message_id)
       VALUES ($1, $2, $3, $4) ON CONFLICT (conversation_id, reported_by) WHERE resolved_at IS NULL DO NOTHING
       RETURNING id`,
      [conversationId, p.side, reason, conversation.lastId],
      client,
    );
    return inserted ? "reported" : "already_reported";
  });

// ------------------------------------------------------------------- admin

export interface ChatReportSummary {
  id: string;
  conversationId: string;
  reportedBy: ChatSide;
  reason: string;
  createdAt: Date;
  resolvedAt: Date | null;
  resolutionNote: string | null;
  buyerName: string;
  buyerEmail: string;
  shopName: string;
  messageCount: number;
}

/** Reports waiting for an admin (oldest first) or already resolved (newest first). */
export const listChatReports = (options: { resolved: boolean; limit: number; offset: number }, db?: Queryable) =>
  query<ChatReportSummary>(
    `SELECT r.id, r.conversation_id AS "conversationId", r.reported_by AS "reportedBy", r.reason,
            r.created_at AS "createdAt", r.resolved_at AS "resolvedAt", r.resolution_note AS "resolutionNote",
            u.name AS "buyerName", u.email AS "buyerEmail", s.name AS "shopName",
            (SELECT count(*)::int FROM conversation_messages m WHERE m.conversation_id = c.id) AS "messageCount"
     FROM conversation_reports r
     JOIN conversations c ON c.id = r.conversation_id
     JOIN users u ON u.id = c.user_id
     JOIN shops s ON s.id = c.shop_id
     WHERE (r.resolved_at IS NOT NULL) = $1
     ORDER BY ${options.resolved ? "r.resolved_at DESC" : "r.created_at ASC"}, r.id
     LIMIT $2 OFFSET $3`,
    [options.resolved, options.limit, options.offset],
    db,
  );

/** A report shows up to this many messages before it (the reported ones)... */
export const REPORT_MESSAGE_LIMIT = 500;
/** ...and up to this many sent after it. */
export const REPORT_FOLLOW_UP_LIMIT = 100;

/**
 * One report with its conversation, for the admin handling it. Reading a
 * private conversation is recorded in the audit log.
 */
export const openChatReport = (reportId: string, actor: Actor) =>
  withTransaction(async (client) => {
    const report = await queryOne<ChatReportSummary & { upToMessageId: number }>(
      `SELECT r.id, r.conversation_id AS "conversationId", r.reported_by AS "reportedBy", r.reason,
              r.created_at AS "createdAt", r.resolved_at AS "resolvedAt", r.resolution_note AS "resolutionNote",
              r.up_to_message_id AS "upToMessageId",
              u.name AS "buyerName", u.email AS "buyerEmail", s.name AS "shopName",
              (SELECT count(*)::int FROM conversation_messages m WHERE m.conversation_id = c.id) AS "messageCount"
       FROM conversation_reports r
       JOIN conversations c ON c.id = r.conversation_id
       JOIN users u ON u.id = c.user_id
       JOIN shops s ON s.id = c.shop_id
       WHERE r.id = $1`,
      [reportId],
      client,
    );
    if (!report) return null;
    const [upTo, after] = await Promise.all([
      query<ChatMessage>(
        `${MESSAGE_SELECT} WHERE m.conversation_id = $1 AND m.id <= $2 ORDER BY m.id DESC LIMIT $3`,
        [report.conversationId, report.upToMessageId, REPORT_MESSAGE_LIMIT],
        client,
      ),
      query<ChatMessage>(
        `${MESSAGE_SELECT} WHERE m.conversation_id = $1 AND m.id > $2 ORDER BY m.id ASC LIMIT $3`,
        [report.conversationId, report.upToMessageId, REPORT_FOLLOW_UP_LIMIT],
        client,
      ),
    ]);
    const messages = [...upTo.reverse(), ...after];
    await recordAuditEvent(client, actor, {
      action: "chat.report_viewed",
      targetType: "conversation",
      targetId: report.conversationId,
      details: { reportId, buyer: report.buyerName, shop: report.shopName },
    });
    return { report, messages };
  });

export type ResolveReportResult = "resolved" | "not_found" | "already_resolved";

export const resolveChatReport = (reportId: string, actor: Actor, note: string) =>
  withTransaction(async (client): Promise<ResolveReportResult> => {
    const updated = await queryOne<{ conversationId: string }>(
      `UPDATE conversation_reports SET resolved_at = now(), resolved_by = $2, resolution_note = $3
       WHERE id = $1 AND resolved_at IS NULL RETURNING conversation_id AS "conversationId"`,
      [reportId, actor.id, note],
      client,
    );
    if (!updated) {
      const exists = await queryOne("SELECT 1 FROM conversation_reports WHERE id = $1", [reportId], client);
      return exists ? "already_resolved" : "not_found";
    }
    await recordAuditEvent(client, actor, {
      action: "chat.report_resolved",
      targetType: "conversation",
      targetId: updated.conversationId,
      details: { reportId, note },
    });
    return "resolved";
  });
