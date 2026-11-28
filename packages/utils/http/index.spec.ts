import axios, { AxiosAdapter, AxiosError, AxiosResponse, InternalAxiosRequestConfig } from "axios";
import { createApiClient, isUnauthenticated } from "./index";

/** A fake network: each path answers with the next queued status. */
const answers = new Map<string, number[]>();
const calls: string[] = [];

const respond = (config: InternalAxiosRequestConfig, status: number): AxiosResponse => ({
  data: { status },
  status,
  statusText: String(status),
  headers: {},
  config,
});

const fakeAdapter: AxiosAdapter = async (config) => {
  const path = (config.url ?? "").replace("http://api.test", "");
  calls.push(path);
  const queue = answers.get(path) ?? [];
  const status = queue.length > 1 ? queue.shift()! : (queue[0] ?? 404);
  const response = respond(config, status);
  if (status >= 400) {
    throw new AxiosError("failed", String(status), config, null, response);
  }
  return response;
};

const originalAdapter = axios.defaults.adapter;
beforeAll(() => {
  axios.defaults.adapter = fakeAdapter;
});
afterAll(() => {
  axios.defaults.adapter = originalAdapter;
});
beforeEach(() => {
  answers.clear();
  calls.length = 0;
});

const client = () =>
  createApiClient({
    baseURL: "http://api.test",
    refreshPath: "/api/refresh-token",
    noRefreshPaths: ["/api/login-user", "/api/refresh-token"],
  });

describe("createApiClient", () => {
  it("reports a visitor without a session as unauthenticated, without redirecting", async () => {
    answers.set("/api/logged-in-user", [401]);
    answers.set("/api/refresh-token", [401]);

    const error = await client().get("/api/logged-in-user").catch((e: unknown) => e);
    expect(isUnauthenticated(error)).toBe(true);
    expect(calls).toEqual(["/api/logged-in-user", "/api/refresh-token"]);
  });

  it("renews an expired session once and retries the request", async () => {
    answers.set("/api/orders", [401, 200]);
    answers.set("/api/refresh-token", [200]);

    const response = await client().get("/api/orders");
    expect(response.status).toBe(200);
    expect(calls).toEqual(["/api/orders", "/api/refresh-token", "/api/orders"]);
  });

  it("shares one renewal between concurrent requests, and fails them all if it fails", async () => {
    answers.set("/api/a", [401]);
    answers.set("/api/b", [401]);
    answers.set("/api/refresh-token", [401]);

    const api = client();
    const results = await Promise.allSettled([api.get("/api/a"), api.get("/api/b")]);
    expect(results.map((result) => result.status)).toEqual(["rejected", "rejected"]);
    expect(calls.filter((path) => path === "/api/refresh-token")).toHaveLength(1);
  });

  it("does not renew for credential endpoints such as login", async () => {
    answers.set("/api/login-user", [401]);

    await expect(client().post("/api/login-user", {})).rejects.toBeInstanceOf(AxiosError);
    expect(calls).toEqual(["/api/login-user"]);
  });

  it("retries at most once", async () => {
    answers.set("/api/orders", [401]);
    answers.set("/api/refresh-token", [200]);

    const error = await client().get("/api/orders").catch((e: unknown) => e);
    expect(isUnauthenticated(error)).toBe(true);
    expect(calls).toEqual(["/api/orders", "/api/refresh-token", "/api/orders"]);
  });

  it("passes other errors through untouched", async () => {
    answers.set("/api/products", [500]);
    const error = await client().get("/api/products").catch((e: unknown) => e);
    expect(isUnauthenticated(error)).toBe(false);
    expect(calls).toEqual(["/api/products"]);
  });
});
