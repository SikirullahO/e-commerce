import { NextFunction, Request, Response } from "express";
import { AuthError, NotFoundError } from "@packages/error-handler";
import { listSessions, revokeOtherSessions, revokeSession, SessionRole } from "@packages/db/repositories/auth-sessions";
import { isUuid } from "@packages/utils/ids";

/**
 * The devices an account is signed in on. The account and the current
 * session always come from the request's own session, so nobody can list or
 * end another account's sessions.
 */

const wrap =
  (handler: (req: Request, res: Response) => Promise<unknown>) =>
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      await handler(req, res);
    } catch (error) {
      next(error);
    }
  };

const signedIn = (req: Request, role: SessionRole) => {
  const account = role === "user" ? req.user : role === "seller" ? req.seller : req.admin;
  if (!account || !req.sessionId) throw new AuthError();
  return { accountId: account.id, sessionId: req.sessionId };
};

/** GET: the account's signed-in devices, marking this one. */
export const listOwnSessions = (role: SessionRole) =>
  wrap(async (req, res) => {
    const { accountId, sessionId } = signedIn(req, role);
    const sessions = await listSessions(role, accountId);
    res.status(200).json({
      success: true,
      sessions: sessions.map((session) => ({
        id: session.id,
        device: session.device,
        signedInAt: session.createdAt,
        lastActiveAt: session.lastUsedAt,
        current: session.id === sessionId,
      })),
    });
  });

/** DELETE /:sessionId: signs out one other device. */
export const endOwnSession = (role: SessionRole) =>
  wrap(async (req, res) => {
    const { accountId, sessionId } = signedIn(req, role);
    const id = req.params.sessionId;
    // This device signs out with the normal sign-out, which also clears its cookies.
    if (!isUuid(id) || id === sessionId || !(await revokeSession(id, role, accountId, "signed_out_elsewhere"))) {
      throw new NotFoundError("That device is not signed in.");
    }
    res.status(200).json({ success: true });
  });

/** POST sign-out-others: signs out every device except this one. */
export const endOtherSessions = (role: SessionRole) =>
  wrap(async (req, res) => {
    const { accountId, sessionId } = signedIn(req, role);
    const signedOut = await revokeOtherSessions(role, accountId, sessionId, "signed_out_elsewhere");
    res.status(200).json({ success: true, signedOut });
  });
