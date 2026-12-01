/**
 * PostgreSQL text and jsonb cannot hold NUL characters, which model output,
 * tool input or pasted text might contain. These remove them before saving.
 */

export const noNul = (text: string) => text.replace(/\0/g, "");

/** The value with NUL removed from every string and every object key. */
export const withoutNul = (value: unknown): unknown => {
  if (typeof value === "string") return noNul(value);
  if (Array.isArray(value)) return value.map(withoutNul);
  if (value && typeof value === "object" && !(value instanceof Date)) {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, v]) => [noNul(key), withoutNul(v)]));
  }
  return value;
};

/** JSON text a jsonb column accepts. */
export const toJsonb = (value: unknown) => JSON.stringify(withoutNul(value ?? null));
