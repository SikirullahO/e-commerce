/**
 * Removes secrets and payment details from text before it reaches the model
 * provider or the conversation history (specification §13): card numbers,
 * card security codes, API keys, access tokens and passwords. People
 * sometimes paste these into a chat; the agents never need them.
 */

export type RedactionKind = "card_number" | "card_code" | "secret_key" | "access_token" | "password";

/** Luhn checksum, so ordinary long numbers (order or phone numbers) are left alone. */
const passesLuhn = (digits: string) => {
  let sum = 0;
  for (let i = 0; i < digits.length; i += 1) {
    let digit = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
  }
  return sum % 10 === 0;
};

const RULES: { kind: RedactionKind; pattern: RegExp; replace: (match: string, ...groups: string[]) => string | null }[] = [
  {
    // 13–19 digits, optionally in groups separated by spaces or dashes. Not
    // after "+" (international phone numbers), and 13 digits only for Visa
    // (a 13-digit 234… number is a Nigerian phone number).
    kind: "card_number",
    pattern: /(?<![+\d])\b\d(?:[ -]?\d){12,18}\b/g,
    replace: (match) => {
      const digits = match.replace(/\D/g, "");
      if (digits.length < 15 && !digits.startsWith("4")) return null;
      return passesLuhn(digits) ? "[card number removed]" : null;
    },
  },
  {
    kind: "card_code",
    pattern: /\b(cvv2?|cvc2?|security code)(\s*(?:is\s*[:=]?|[:=])?\s*)\d{3,4}\b/gi,
    replace: (_match, label, separator) => `${label}${separator}[removed]`,
  },
  {
    // Paystack, Stripe-style and OpenAI secret keys.
    kind: "secret_key",
    pattern: /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{8,}\b|\bsk-[A-Za-z0-9_-]{20,}/g,
    replace: () => "[secret key removed]",
  },
  {
    kind: "access_token",
    pattern: /\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}|\bBearer\s+[A-Za-z0-9._~+/=-]{16,}/g,
    replace: () => "[token removed]",
  },
  {
    kind: "password",
    pattern: /\b(password|passcode|pin)(\s*(?:is\s*[:=]?|[:=])\s*)([^\s,;]+)/gi,
    replace: (_match, label, separator) => `${label}${separator}[removed]`,
  },
];

export const redactSensitive = (text: string): { text: string; removed: RedactionKind[] } => {
  const removed = new Set<RedactionKind>();
  let out = text;
  for (const rule of RULES) {
    out = out.replace(rule.pattern, (match: string, ...rest: unknown[]) => {
      // rest is [...groups, offset, whole text].
      const groups = rest.slice(0, -2).map((value) => (typeof value === "string" ? value : ""));
      const replacement = rule.replace(match, ...groups);
      if (replacement === null) return match;
      removed.add(rule.kind);
      return replacement;
    });
  }
  return { text: out, removed: [...removed] };
};
