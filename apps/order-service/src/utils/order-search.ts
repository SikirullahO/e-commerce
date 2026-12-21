/**
 * Turns what an admin typed into the start of an order number. Order numbers
 * look like EB-000123, so a bare number such as "123" means EB-000123.
 * Anything else is matched as typed (case is ignored by the query).
 */
export const orderNumberSearch = (input: string): string => {
  const trimmed = input.trim();
  return /^\d+$/.test(trimmed) ? `EB-${trimmed.padStart(6, "0")}` : trimmed;
};
