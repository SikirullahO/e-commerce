import { NextFunction, Request, Response } from "express";
import {
  AuthError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "@packages/error-handler";
import {
  countUnreadConversations,
  findConversation,
  findConversationWith,
  listChatReports,
  listConversations,
  listMessages,
  markConversationRead,
  openChatReport,
  Participant,
  reportConversation,
  resolveChatReport,
  sendBuyerMessageToShop,
  SendResult,
  sendMessage,
  sendSellerMessageAboutOrder,
} from "@packages/db/repositories/chat";
import { parsePage, parseReason } from "@packages/utils/admin-input";
import { isUuid } from "@packages/utils/ids";
import { parseMessage, parseMessageId } from "../utils/chat.validation";

const CONVERSATION_PAGE_SIZE = 30;
const MESSAGE_PAGE_SIZE = 50;
const REPORT_PAGE_SIZE = 25;

const wrap =
  (handler: (req: Request, res: Response) => Promise<unknown>) =>
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      await handler(req, res);
    } catch (error) {
      next(error);
    }
  };

/** The participant always comes from the session: the buyer, or the seller's own shop. */
const participantFor = (side: Participant["side"]) => (req: Request): Participant => {
  if (side === "buyer") {
    if (!req.user) throw new AuthError();
    return { side: "buyer", userId: req.user.id };
  }
  if (!req.seller) throw new AuthError();
  if (!req.seller.shop) throw new ForbiddenError("Set up your shop first.");
  return { side: "seller", shopId: req.seller.shop.id };
};

const uuidParam = (req: Request, name: string, what: string) => {
  const value = req.params[name];
  if (!isUuid(value)) throw new NotFoundError(`${what} not found.`);
  return value;
};

/** Turns a refused message into the matching HTTP error, or the response body. */
const sendOutcome = (result: SendResult) => {
  switch (result.status) {
    case "not_found":
      throw new NotFoundError("Conversation not found.");
    case "unavailable":
      throw new ConflictError("You cannot message this shop right now.");
    case "invalid_context":
      throw new ValidationError("That product or order is not part of this conversation.");
    case "rate_limited":
      throw new ConflictError("You are sending messages too quickly. Please wait a moment.");
    case "sent":
      return { success: true, conversationId: result.conversationId, messageId: result.messageId };
  }
};

/** Chat handlers for one side; buyers and sellers share everything but how a chat starts. */
export const chatHandlers = (side: Participant["side"]) => {
  const participant = participantFor(side);

  return {
    /** GET conversations?page= */
    list: wrap(async (req, res) => {
      const page = parsePage(req.query.page);
      const rows = await listConversations(participant(req), {
        limit: CONVERSATION_PAGE_SIZE + 1,
        offset: (page - 1) * CONVERSATION_PAGE_SIZE,
      });
      res.status(200).json({
        success: true,
        conversations: rows.slice(0, CONVERSATION_PAGE_SIZE),
        page,
        hasMore: rows.length > CONVERSATION_PAGE_SIZE,
      });
    }),

    /** GET unread-count: conversations with unread messages. */
    unreadCount: wrap(async (req, res) => {
      res.status(200).json({ success: true, count: await countUnreadConversations(participant(req)) });
    }),

    /** GET conversations/:id */
    get: wrap(async (req, res) => {
      const conversation = await findConversation(participant(req), uuidParam(req, "id", "Conversation"));
      if (!conversation) throw new NotFoundError("Conversation not found.");
      res.status(200).json({ success: true, conversation });
    }),

    /** GET conversations/:id/messages?before=&after= (latest page by default; `after` for polling). */
    messages: wrap(async (req, res) => {
      const beforeId = parseMessageId(req.query.before);
      const afterId = parseMessageId(req.query.after);
      if (beforeId !== undefined && afterId !== undefined) throw new ValidationError("Use before or after, not both.");
      const p = participant(req);
      const id = uuidParam(req, "id", "Conversation");
      const [messages, conversation] = await Promise.all([
        listMessages(p, id, { beforeId, afterId, limit: MESSAGE_PAGE_SIZE + 1 }),
        findConversation(p, id),
      ]);
      if (!messages || !conversation) throw new NotFoundError("Conversation not found.");
      // Older pages: the extra row (the oldest) says whether more exist.
      const hasMore = afterId === undefined && messages.length > MESSAGE_PAGE_SIZE;
      res.status(200).json({
        success: true,
        messages: afterId === undefined ? messages.slice(-MESSAGE_PAGE_SIZE) : messages.slice(0, MESSAGE_PAGE_SIZE),
        hasMore,
        // Read state with every page, so polling needs one request.
        otherLastReadId: conversation.otherLastReadId,
        reported: conversation.reported,
      });
    }),

    /** POST conversations/:id/messages { body, productId?, orderId? } */
    send: wrap(async (req, res) => {
      const message = parseMessage(req.body);
      const result = await sendMessage(participant(req), uuidParam(req, "id", "Conversation"), message);
      res.status(201).json(sendOutcome(result));
    }),

    /** POST conversations/:id/read { upToId } */
    read: wrap(async (req, res) => {
      const upToId = parseMessageId(req.body?.upToId);
      if (upToId === undefined) throw new ValidationError("Say which message was read.");
      if (!(await markConversationRead(participant(req), uuidParam(req, "id", "Conversation"), upToId))) {
        throw new NotFoundError("Conversation not found.");
      }
      res.status(200).json({ success: true });
    }),

    /** POST conversations/:id/report { reason } */
    report: wrap(async (req, res) => {
      const reason = parseReason(req.body?.reason);
      if (!reason) throw new ValidationError("Tell us what is wrong (5 to 500 characters).");
      const result = await reportConversation(participant(req), uuidParam(req, "id", "Conversation"), reason);
      if (result === "not_found") throw new NotFoundError("Conversation not found.");
      if (result === "empty") throw new ValidationError("There is nothing to report yet.");
      if (result === "already_reported") throw new ConflictError("You have already reported this conversation.");
      res.status(201).json({ success: true });
    }),

    /** Buyer: GET shops/:shopId (the conversation with that shop, if any). Seller: GET orders/:orderId. */
    findWith: wrap(async (req, res) => {
      const p = participant(req);
      const other =
        side === "buyer"
          ? { shopId: uuidParam(req, "shopId", "Shop") }
          : { orderId: uuidParam(req, "orderId", "Order") };
      res.status(200).json({ success: true, conversationId: await findConversationWith(p, other) });
    }),

    /** Buyer: POST shops/:shopId/messages. Seller: POST orders/:orderId/messages. */
    start: wrap(async (req, res) => {
      const message = parseMessage(req.body);
      const p = participant(req);
      const result =
        p.side === "buyer"
          ? await sendBuyerMessageToShop(p.userId, uuidParam(req, "shopId", "Shop"), message)
          : await sendSellerMessageAboutOrder(p.shopId, uuidParam(req, "orderId", "Order"), message);
      res.status(201).json(sendOutcome(result));
    }),
  };
};

// ------------------------------------------------------------------- admin

const actorOf = (req: Request) => {
  if (!req.admin) throw new AuthError();
  return { id: req.admin.id, email: req.admin.email };
};

/** GET /admin/chat-reports?status=open|resolved&page= */
export const getChatReports = wrap(async (req, res) => {
  actorOf(req);
  const status = req.query.status === "resolved" ? "resolved" : "open";
  const page = parsePage(req.query.page);
  const rows = await listChatReports({
    resolved: status === "resolved",
    limit: REPORT_PAGE_SIZE + 1,
    offset: (page - 1) * REPORT_PAGE_SIZE,
  });
  res.status(200).json({ success: true, reports: rows.slice(0, REPORT_PAGE_SIZE), page, hasMore: rows.length > REPORT_PAGE_SIZE });
});

/** GET /admin/chat-reports/:id: the report and its conversation (recorded in the audit log). */
export const getChatReport = wrap(async (req, res) => {
  const opened = await openChatReport(uuidParam(req, "id", "Report"), actorOf(req));
  if (!opened) throw new NotFoundError("Report not found.");
  res.status(200).json({ success: true, ...opened });
});

/** POST /admin/chat-reports/:id/resolve { note } */
export const postResolveChatReport = wrap(async (req, res) => {
  const note = parseReason(req.body?.note);
  if (!note) throw new ValidationError("Note what was done (5 to 500 characters).");
  const result = await resolveChatReport(uuidParam(req, "id", "Report"), actorOf(req), note);
  if (result === "not_found") throw new NotFoundError("Report not found.");
  if (result === "already_resolved") throw new ConflictError("This report was already resolved.");
  res.status(200).json({ success: true });
});
