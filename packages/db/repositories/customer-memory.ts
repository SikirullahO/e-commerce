import { query, queryOne, Queryable, withTransaction } from "../index";
import { noNul } from "../text";

/**
 * The shopping assistant's memory of what a customer told it about their
 * preferences. Every function takes the customer from the session, and every
 * query is scoped to them: one customer's notes are never read for another.
 */

export const MEMORY_TOPICS = ["category", "budget", "size", "brand", "style", "other"] as const;
export type MemoryTopic = (typeof MEMORY_TOPICS)[number];

/** Few, short notes: enough to help, little to leak. */
export const MAX_MEMORY_NOTES = 20;

export interface MemoryNote {
  id: string;
  topic: MemoryTopic;
  note: string;
  createdAt: Date;
  lastUsedAt: Date;
}

const COLUMNS = `id, topic, note, created_at AS "createdAt", last_used_at AS "lastUsedAt"`;

/** The customer's notes, oldest first. */
export const listCustomerMemory = (userId: string, db?: Queryable) =>
  query<MemoryNote>(`SELECT ${COLUMNS} FROM ai_customer_memory WHERE user_id = $1 ORDER BY created_at, id`, [userId], db);

/** Whether the customer allows personalisation (memory is only kept and used if so). */
export const memoryAllowed = async (userId: string, db?: Queryable) =>
  (await queryOne<{ enabled: boolean }>("SELECT personalization_enabled AS enabled FROM users WHERE id = $1", [userId], db))
    ?.enabled === true;

export type SaveMemoryResult =
  | { status: "saved"; note: MemoryNote }
  | { status: "exists"; note: MemoryNote }
  | { status: "full" }
  | { status: "empty" }
  | { status: "personalization_off" };

/** The caller gave up (the agent's step timed out): roll back rather than change anything. */
const stopIfAborted = (signal?: AbortSignal) => {
  if (signal?.aborted) throw new Error("timed out before the change was saved");
};

/**
 * Saves a note, unless it is already there, the memory is full, or
 * personalisation is off. With `signal`, nothing is saved once it is aborted.
 */
export const saveCustomerMemory = (userId: string, input: { topic: MemoryTopic; note: string }, signal?: AbortSignal) =>
  withTransaction(async (client): Promise<SaveMemoryResult> => {
    // The user row lock serialises saves (the limit holds) and waits for a
    // personalisation change in progress.
    const user = await queryOne<{ enabled: boolean }>(
      "SELECT personalization_enabled AS enabled FROM users WHERE id = $1 FOR UPDATE",
      [userId],
      client,
    );
    if (!user?.enabled) return { status: "personalization_off" };
    const note = noNul(input.note).trim().slice(0, 200);
    if (!note) return { status: "empty" };
    const existing = await queryOne<MemoryNote>(
      `SELECT ${COLUMNS} FROM ai_customer_memory WHERE user_id = $1 AND topic = $2 AND lower(note) = lower($3)`,
      [userId, input.topic, note],
      client,
    );
    if (existing) return { status: "exists", note: existing };
    const count = await queryOne<{ n: number }>("SELECT count(*)::int AS n FROM ai_customer_memory WHERE user_id = $1", [userId], client);
    if ((count?.n ?? 0) >= MAX_MEMORY_NOTES) return { status: "full" };
    const saved = await queryOne<MemoryNote>(
      `INSERT INTO ai_customer_memory (user_id, topic, note) VALUES ($1, $2, $3) RETURNING ${COLUMNS}`,
      [userId, input.topic, note],
      client,
    );
    stopIfAborted(signal);
    return { status: "saved", note: saved! };
  });

/** Deletes one of the customer's notes. False if it is not theirs (or gone). */
export const deleteCustomerMemory = (userId: string, noteId: string, signal?: AbortSignal) =>
  withTransaction(async (client) => {
    const deleted = await query("DELETE FROM ai_customer_memory WHERE id = $1 AND user_id = $2 RETURNING id", [noteId, userId], client);
    stopIfAborted(signal);
    return deleted.length === 1;
  });

/** Deletes all of the customer's notes; returns how many. */
export const clearCustomerMemory = async (userId: string, db?: Queryable) =>
  (await query("DELETE FROM ai_customer_memory WHERE user_id = $1 RETURNING id", [userId], db)).length;

/** Marks the notes as used now (unused notes are removed after the retention period). */
export const touchCustomerMemory = async (userId: string, db?: Queryable) => {
  await query("UPDATE ai_customer_memory SET last_used_at = now() WHERE user_id = $1", [userId], db);
};

/** Removes notes not used for `days` days. */
export const deleteUnusedCustomerMemory = async (days: number, db?: Queryable) =>
  (await query("DELETE FROM ai_customer_memory WHERE last_used_at < now() - make_interval(days => $1) RETURNING id", [days], db))
    .length;
