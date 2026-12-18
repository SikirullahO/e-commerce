import type { Response } from "express";

/**
 * What the gateway does when a service cannot be reached: a JSON 502 (not an
 * HTML stack trace) and one log line for operators. Not when the visitor has
 * already left: then nothing failed here and nobody is waiting for an answer.
 */
export const proxyErrorHandler =
  (serviceName: string, log: (...args: unknown[]) => void = console.error) =>
  (error: NodeJS.ErrnoException, res: Response) => {
    // The connection is what tells whether the visitor left: `req.destroyed`
    // is also true once a request body has been read, while the visitor
    // still waits for an answer.
    if (res.req.socket.destroyed) return;
    log(`Proxy to ${serviceName} failed:`, error.code ?? error.message);
    if (res.headersSent) return;
    res.status(502).json({
      status: "error",
      message: "Service temporarily unavailable, please try again shortly.",
    });
  };
