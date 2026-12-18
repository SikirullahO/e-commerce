import { assertProductionConfig, checkProductionConfig } from "./production";

const base = {
  NODE_ENV: "production",
  POSTGRES_URL: "postgres://app:Xy7-long-random@db:5432/ebuy",
  REDIS_DATABASE_URL: "redis://redis:6379",
  ACCESS_TOKEN_SECRET: "k".repeat(48),
  CORS_ORIGINS: "https://ebuy.ng,https://seller.ebuy.ng",
  PLATFORM_COMMISSION_BPS: "500",
};

describe("production settings", () => {
  it("accept a complete order service set-up with a live Paystack key", () => {
    const env = { ...base, PAYSTACK_SECRET_KEY: "sk_live_abc", USER_UI_URL: "https://ebuy.ng", SHIPPING_FLAT_FEE_PER_SHOP: "1500" };
    expect(checkProductionConfig("order-service", env)).toEqual({ errors: [], warnings: [] });
  });

  it("refuse development values and unsafe secrets, naming the settings only", () => {
    const report = checkProductionConfig("order-service", {
      ...base,
      POSTGRES_URL: "postgres://ebuy:ebuy@localhost:55432/ebuy",
      ACCESS_TOKEN_SECRET: "short",
      CORS_ORIGINS: "http://localhost:3000",
      PAYSTACK_SECRET_KEY: "sk_test_abc",
      USER_UI_URL: "http://localhost:3000",
    });
    expect(report.errors.join(" ")).toMatch(/development password/);
    expect(report.errors.join(" ")).toMatch(/ACCESS_TOKEN_SECRET/);
    expect(report.errors.join(" ")).toMatch(/CORS_ORIGINS must list https/);
    expect(report.errors.join(" ")).toMatch(/not a live key/);
    expect(report.errors.join(" ")).toMatch(/SHIPPING_FLAT_FEE_PER_SHOP/);
    // Values never appear in messages.
    expect(report.errors.join(" ")).not.toMatch(/sk_test_abc|ebuy:ebuy|short/);
  });

  it("allow a test-payments deployment only when asked, with a warning", () => {
    const env = { ...base, PAYSTACK_SECRET_KEY: "sk_test_abc", ALLOW_TEST_PAYMENTS: "true", USER_UI_URL: "https://staging.ebuy.ng", SHIPPING_FLAT_FEE_PER_SHOP: "1500" };
    expect(checkProductionConfig("order-service", env)).toEqual({ errors: [], warnings: [expect.stringMatching(/test key/)] });
  });

  it("check what each service needs", () => {
    expect(checkProductionConfig("auth-service", { ...base, SMTP_HOST: "localhost" }).errors.join(" ")).toMatch(/SMTP/);
    expect(checkProductionConfig("product-service", base).errors.join(" ")).toMatch(/IMAGEKIT_PRIVATE_KEY/);
    expect(checkProductionConfig("api-gateway", base).errors.join(" ")).toMatch(/AUTH_SERVICE_URL/);
    expect(checkProductionConfig("agent-service", base)).toEqual({ errors: [], warnings: [expect.stringMatching(/OPENAI_API_KEY/)] });
    // The API key is sent to OPENAI_BASE_URL: never over plain HTTP.
    expect(checkProductionConfig("agent-service", { ...base, OPENAI_API_KEY: "sk-x", OPENAI_BASE_URL: "http://proxy.internal/v1" }).errors).toEqual([
      expect.stringMatching(/OPENAI_BASE_URL/),
    ]);
    expect(checkProductionConfig("agent-service", { ...base, OPENAI_API_KEY: "sk-x", OPENAI_BASE_URL: "https://proxy.example/v1" }).errors).toEqual([]);
    expect(checkProductionConfig("agent-service", { ...base, OPENAI_API_KEY: "sk-x", OPENAI_BASE_URL: "HTTPS://proxy.example/v1" }).errors).toEqual([]);
    expect(checkProductionConfig("agent-service", { ...base, OPENAI_API_KEY: "sk-x", OPENAI_BASE_URL: "not a url" }).errors).toEqual([
      expect.stringMatching(/OPENAI_BASE_URL/),
    ]);
    expect(checkProductionConfig("kafka-service", { NODE_ENV: "production", POSTGRES_URL: base.POSTGRES_URL, REDIS_DATABASE_URL: base.REDIS_DATABASE_URL }).errors).toEqual([
      expect.stringMatching(/KAFKA_BROKERS/),
    ]);
  });

  it("need the commission wherever it is used (unset would mean Ebuy takes none)", () => {
    const { PLATFORM_COMMISSION_BPS: _unused, ...withoutCommission } = base;
    const order = { ...withoutCommission, PAYSTACK_SECRET_KEY: "sk_live_abc", USER_UI_URL: "https://ebuy.ng", SHIPPING_FLAT_FEE_PER_SHOP: "1500" };
    expect(checkProductionConfig("order-service", order).errors).toEqual([expect.stringMatching(/PLATFORM_COMMISSION_BPS/)]);
    expect(checkProductionConfig("auth-service", withoutCommission).errors.join(" ")).toMatch(/PLATFORM_COMMISSION_BPS/);
    expect(checkProductionConfig("agent-service", withoutCommission).errors.join(" ")).toMatch(/PLATFORM_COMMISSION_BPS/);
    expect(checkProductionConfig("product-service", withoutCommission).errors.join(" ")).not.toMatch(/PLATFORM_COMMISSION_BPS/);
  });

  it("refuse any Paystack address but Paystack's own", () => {
    const env = { ...base, PAYSTACK_SECRET_KEY: "sk_live_abc", USER_UI_URL: "https://ebuy.ng", SHIPPING_FLAT_FEE_PER_SHOP: "1500" };
    expect(checkProductionConfig("order-service", { ...env, PAYSTACK_BASE_URL: "http://localhost:4011" }).errors).toEqual([
      expect.stringMatching(/PAYSTACK_BASE_URL/),
    ]);
    expect(checkProductionConfig("auth-service", { ...base, PAYSTACK_BASE_URL: "https://evil.example" }).errors.join(" ")).toMatch(/PAYSTACK_BASE_URL/);
    expect(checkProductionConfig("order-service", { ...env, PAYSTACK_BASE_URL: "https://api.paystack.co/" }).errors).toEqual([]);
  });

  it("refuse a test ImageKit address", () => {
    const env = { ...base, IMAGEKIT_PRIVATE_KEY: "private_x", PLATFORM_DOMAINS: "ebuy.ng", SHOP_DOMAIN_TARGET: "shops.ebuy.ng" };
    expect(checkProductionConfig("product-service", env).errors).toEqual([]);
    expect(checkProductionConfig("product-service", { ...env, IMAGEKIT_API_BASE_URL: "http://localhost:4012" }).errors).toEqual([
      expect.stringMatching(/IMAGEKIT_API_BASE_URL/),
    ]);
  });

  it("do nothing outside production, and stop the service in production", () => {
    expect(() => assertProductionConfig("order-service", { NODE_ENV: "development" })).not.toThrow();
    const quiet = jest.spyOn(console, "error").mockImplementation(() => undefined);
    expect(() => assertProductionConfig("order-service", { NODE_ENV: "production" })).toThrow(/cannot start in production/);
    quiet.mockRestore();
  });
});
