import type { Response } from "express";
import { proxyErrorHandler } from "./proxy-error";

const refused = Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" });

const fakeResponse = ({ socketDestroyed = false, requestDestroyed = false, headersSent = false } = {}) => {
  const res = {
    req: { destroyed: requestDestroyed, socket: { destroyed: socketDestroyed } },
    headersSent,
    status: jest.fn(),
    json: jest.fn(),
  };
  res.status.mockReturnValue(res);
  return res;
};

describe("proxyErrorHandler", () => {
  it("answers 502 and logs when a service is down, also after a request body was read", () => {
    // A POST's body has been read (req.destroyed), but the visitor is still connected.
    const res = fakeResponse({ requestDestroyed: true });
    const log = jest.fn();
    proxyErrorHandler("order-service", log)(refused, res as unknown as Response);
    expect(res.status).toHaveBeenCalledWith(502);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ status: "error" }));
    expect(log).toHaveBeenCalledWith("Proxy to order-service failed:", "ECONNREFUSED");
  });

  it("stays quiet when the visitor has left", () => {
    const res = fakeResponse({ socketDestroyed: true, requestDestroyed: true });
    const log = jest.fn();
    proxyErrorHandler("order-service", log)(refused, res as unknown as Response);
    expect(res.status).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
  });

  it("logs but does not answer twice once the answer has started", () => {
    const res = fakeResponse({ headersSent: true });
    const log = jest.fn();
    proxyErrorHandler("agent-service", log)(Object.assign(new Error("socket hang up"), { code: undefined }), res as unknown as Response);
    expect(log).toHaveBeenCalledWith("Proxy to agent-service failed:", "socket hang up");
    expect(res.status).not.toHaveBeenCalled();
  });
});
