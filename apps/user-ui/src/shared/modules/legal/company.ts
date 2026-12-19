/**
 * The business behind Ebuy and the business settings its policies state.
 * docker-compose.prod.yml builds the storefront with these from the same
 * .env.production settings the services use, so the published terms always
 * match what is charged and allowed. The defaults are Ebuy's business
 * settings; a production build refuses to run without the commission and
 * delivery fee (docker/ui.Dockerfile), so they are only used in development.
 */
export const COMPANY = {
  name: process.env.NEXT_PUBLIC_COMPANY_NAME || "Ebuy",
  address: process.env.NEXT_PUBLIC_COMPANY_ADDRESS || "",
  email: process.env.NEXT_PUBLIC_SUPPORT_EMAIL || "",
};

const setting = (value: string | undefined, fallback: number) => {
  const number = Number(value);
  return value !== undefined && value.trim() !== "" && Number.isFinite(number) && number >= 0 ? number : fallback;
};

export const POLICY = {
  /** PLATFORM_COMMISSION_BPS (basis points: 500 = 5%). */
  commissionPercent: setting(process.env.NEXT_PUBLIC_COMMISSION_BPS, 500) / 100,
  /** SHIPPING_FLAT_FEE_PER_SHOP, in naira: for shops without their own delivery prices. */
  flatDeliveryNaira: setting(process.env.NEXT_PUBLIC_FLAT_DELIVERY_NAIRA, 1_500),
  /** RETURN_WINDOW_DAYS. */
  returnWindowDays: setting(process.env.NEXT_PUBLIC_RETURN_WINDOW_DAYS, 7),
  /** CASE_ANSWER_DAYS. */
  answerDays: setting(process.env.NEXT_PUBLIC_CASE_ANSWER_DAYS, 3),
  /** CASE_ESCALATION_DAYS. */
  escalationDays: setting(process.env.NEXT_PUBLIC_CASE_ESCALATION_DAYS, 7),
  /** ORDER_RESERVATION_MINUTES: unpaid online orders release their stock after this. */
  reservationMinutes: setting(process.env.NEXT_PUBLIC_ORDER_RESERVATION_MINUTES, 30),
  /** NOTIFICATION_RETENTION_DAYS (fixed in code). */
  notificationDays: 90,
  /** AGENT_SESSION_RETENTION_DAYS: unused assistant conversations. */
  assistantConversationDays: setting(process.env.NEXT_PUBLIC_AGENT_SESSION_RETENTION_DAYS, 90),
  /** AGENT_MEMORY_RETENTION_DAYS: what the assistant remembers, if unused. */
  assistantMemoryDays: setting(process.env.NEXT_PUBLIC_AGENT_MEMORY_RETENTION_DAYS, 365),
};

/** When the policies last changed; update it with any change to their text. */
export const POLICIES_UPDATED = "19 December 2026";
