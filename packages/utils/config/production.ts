/**
 * Settings a service must have before it serves real users. In production
 * (NODE_ENV=production) a service refuses to start while any is missing or
 * unsafe, instead of failing later in front of a buyer. Values are never
 * printed: only the names of the settings with a problem.
 */

export type ServiceName = "api-gateway" | "auth-service" | "product-service" | "order-service" | "agent-service" | "kafka-service";

type Env = Record<string, string | undefined>;

export interface ConfigReport {
  /** The service must not start. */
  errors: string[];
  /** Works, but something is off (shown in the logs). */
  warnings: string[];
}

const PLACEHOLDER = /^(changeme|change-me|secret|password|test|dev|example|xxx+|todo)$/i;
const set = (env: Env, name: string) => (env[name] ?? "").trim() !== "";

/** An https:// address (any letter case, as URLs allow). */
const isHttps = (value: string | undefined) => {
  try {
    return new URL((value ?? "").trim()).protocol === "https:";
  } catch {
    return false;
  }
};
const httpsList = (value: string | undefined) =>
  (value ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);

export const checkProductionConfig = (service: ServiceName, env: Env): ConfigReport => {
  const errors: string[] = [];
  const warnings: string[] = [];
  const need = (name: string, why: string) => {
    if (!set(env, name)) errors.push(`${name} is not set (${why}).`);
  };

  // Every service uses the database and Redis.
  need("POSTGRES_URL", "the database");
  if (/:\/\/ebuy:ebuy@/.test(env.POSTGRES_URL ?? "")) errors.push("POSTGRES_URL uses the development password.");
  need("REDIS_DATABASE_URL", "Redis");

  if (service !== "kafka-service") {
    const secret = env.ACCESS_TOKEN_SECRET ?? "";
    if (secret.length < 32 || PLACEHOLDER.test(secret)) {
      errors.push("ACCESS_TOKEN_SECRET must be a random value of at least 32 characters (signs every sign-in).");
    }
    const origins = httpsList(env.CORS_ORIGINS);
    if (origins.length === 0) errors.push("CORS_ORIGINS is not set (the sites allowed to call the API).");
    else if (origins.some((origin) => !origin.startsWith("https://"))) errors.push("CORS_ORIGINS must list https:// addresses only.");
  }

  // Paystack's secret key is sent to this address: only Paystack itself in
  // production (the browser tests point it at a fake Paystack).
  if (set(env, "PAYSTACK_BASE_URL") && (env.PAYSTACK_BASE_URL ?? "").trim().replace(/\/+$/, "").toLowerCase() !== "https://api.paystack.co") {
    errors.push("PAYSTACK_BASE_URL must not be set in production (Paystack's own address is used).");
  }
  // Same for ImageKit's private key (the browser tests use a fake ImageKit).
  if (set(env, "IMAGEKIT_API_BASE_URL")) {
    errors.push("IMAGEKIT_API_BASE_URL must not be set in production (ImageKit's own address is used).");
  }

  switch (service) {
    case "api-gateway":
      for (const name of ["AUTH_SERVICE_URL", "PRODUCT_SERVICE_URL", "ORDER_SERVICE_URL", "AGENT_SERVICE_URL"]) need(name, "where the gateway sends requests");
      break;
    case "auth-service":
      need("PLATFORM_COMMISSION_BPS", "the commission set on sellers' settlement accounts (unset means none)");
      if (!set(env, "SMTP_SERVICE") && (!set(env, "SMTP_HOST") || /^(localhost|127\.0\.0\.1)$/.test(env.SMTP_HOST ?? ""))) {
        errors.push("SMTP_SERVICE or a real SMTP_HOST is needed (sign-up codes and password resets are emailed).");
      }
      need("SMTP_USER", "sending email");
      need("SMTP_PASS", "sending email");
      need("SUPPORT_EMAIL", "the address shown in emails");
      if (set(env, "REFRESH_TOKEN_SECRET")) warnings.push("REFRESH_TOKEN_SECRET is set: remove it a week after sessions went live (old cookies are no longer needed).");
      break;
    case "product-service":
      need("IMAGEKIT_PRIVATE_KEY", "product and shop images");
      need("PLATFORM_DOMAINS", "Ebuy's own domains, which shops cannot claim");
      need("SHOP_DOMAIN_TARGET", "where shops point their domains");
      break;
    case "order-service":
      need("PAYSTACK_SECRET_KEY", "payments");
      if (set(env, "PAYSTACK_SECRET_KEY") && !(env.PAYSTACK_SECRET_KEY ?? "").startsWith("sk_live_")) {
        if (env.ALLOW_TEST_PAYMENTS === "true") warnings.push("PAYSTACK_SECRET_KEY is a test key: no real money is taken (ALLOW_TEST_PAYMENTS=true).");
        else errors.push("PAYSTACK_SECRET_KEY is not a live key (sk_live_...). Set ALLOW_TEST_PAYMENTS=true for a test deployment.");
      }
      need("USER_UI_URL", "where buyers return after paying");
      if (set(env, "USER_UI_URL") && !(env.USER_UI_URL ?? "").startsWith("https://")) errors.push("USER_UI_URL must be an https:// address.");
      need("SHIPPING_FLAT_FEE_PER_SHOP", "the standard delivery fee (unset means free delivery)");
      need("PLATFORM_COMMISSION_BPS", "Ebuy's commission on each order (unset means none)");
      break;
    case "agent-service":
      need("PLATFORM_COMMISSION_BPS", "the commission the seller assistant explains (unset means none)");
      if (!set(env, "OPENAI_API_KEY")) warnings.push("OPENAI_API_KEY is not set: the assistants and AI workflows are switched off.");
      // The API key is sent there: never over plain HTTP.
      if (set(env, "OPENAI_BASE_URL") && !isHttps(env.OPENAI_BASE_URL)) {
        errors.push("OPENAI_BASE_URL must be an https:// address.");
      }
      break;
    case "kafka-service":
      need("KAFKA_BROKERS", "the event stream");
      break;
  }
  return { errors, warnings };
};

/**
 * Called first thing in each service. Outside production it does nothing;
 * in production it logs warnings and stops the service on any error.
 */
export const assertProductionConfig = (service: ServiceName, env: Env = process.env) => {
  if (env.NODE_ENV !== "production") return;
  const { errors, warnings } = checkProductionConfig(service, env);
  for (const warning of warnings) console.warn(JSON.stringify({ level: "warn", event: "config_warning", service, message: warning }));
  if (errors.length > 0) {
    for (const error of errors) console.error(JSON.stringify({ level: "error", event: "config_error", service, message: error }));
    throw new Error(`${service} cannot start in production: ${errors.length} setting(s) missing or unsafe (see the log above).`);
  }
};
