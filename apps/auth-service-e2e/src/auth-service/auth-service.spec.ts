import axios from "axios";

const OBJECT_ID = "000000000000000000000000";

describe("auth service", () => {
  it("responds on the health route", async () => {
    const res = await axios.get("/");
    expect(res.status).toBe(200);
    expect(res.data).toEqual({ message: "Hello API" });
  });

  describe("seller onboarding requires a seller session", () => {
    it.each([
      ["post", "/api/create-shop"],
      ["put", "/api/payout-account"],
    ] as const)(
      "rejects %s %s without a session, even with a sellerId in the body",
      async (method, path) => {
        const res = await axios[method](path, { sellerId: OBJECT_ID, name: "Shop" });
        expect(res.status).toBe(401);
        expect(res.data).toMatchObject({ status: "error" });
      },
    );

    it("does not accept a buyer cookie on seller routes", async () => {
      const res = await axios.get("/api/logged-in-seller", {
        headers: { Cookie: "access_token=not-a-seller-token" },
      });
      expect(res.status).toBe(401);
    });
  });

  describe("password reset", () => {
    it.each(["/api/reset-password-user", "/api/reset-password-seller"])(
      "%s requires a reset token",
      async (path) => {
        const res = await axios.post(path, {
          email: "nobody@example.com",
          newPassword: "new-password-1",
        });
        expect(res.status).toBe(400);
        expect(res.data.message).toMatch(/reset token/i);
      },
    );

    it("rejects a forged reset token", async () => {
      const res = await axios.post("/api/reset-password-user", {
        email: "nobody@example.com",
        newPassword: "new-password-1",
        resetToken: "f".repeat(64),
      });
      expect(res.status).toBe(400);
    });
  });

  describe("sessions", () => {
    it.each(["/api/refresh-token", "/api/refresh-token-seller"])(
      "%s rejects requests without a refresh cookie",
      async (path) => {
        const res = await axios.post(path);
        expect(res.status).toBe(401);
      },
    );

    it("rejects a malformed access token", async () => {
      const res = await axios.get("/api/logged-in-user", {
        headers: { Authorization: "Bearer not-a-jwt" },
      });
      expect(res.status).toBe(401);
    });

    it("logout clears both auth cookies", async () => {
      const res = await axios.post("/api/logout-user");
      expect(res.status).toBe(200);
      const cookies = res.headers["set-cookie"] ?? [];
      expect(cookies.some((c) => c.startsWith("access_token=;"))).toBe(true);
      expect(cookies.some((c) => c.startsWith("refresh_token=;"))).toBe(true);
    });
  });

  it("validates login input before touching the database", async () => {
    const res = await axios.post("/api/login-user", { email: "not-an-email", password: "x" });
    expect(res.status).toBe(400);
  });
});
