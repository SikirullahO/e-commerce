import { queryOne, Queryable } from "../index";
import {
  clearNotes,
  deleteNote,
  deleteUnusedNotes,
  listNotes,
  MemoryKind,
  MemoryNote,
  saveNote,
  touchNotes,
} from "./memory-notes";

/**
 * The shopping assistant's memory of what a customer told it about their
 * preferences. Every function takes the customer from the session, and every
 * query is scoped to them: one customer's notes are never read for another.
 * Notes are only kept while the customer allows personalisation.
 */

export { MAX_MEMORY_NOTES } from "./memory-notes";
export const MEMORY_TOPICS = ["category", "budget", "size", "brand", "style", "other"] as const;
export type MemoryTopic = (typeof MEMORY_TOPICS)[number];
export type { MemoryNote };

const CUSTOMER: MemoryKind = {
  table: "ai_customer_memory",
  owner: "user_id",
  // The user row lock also waits for a personalisation change in progress.
  allowSaving: async (client, userId) =>
    (await queryOne<{ enabled: boolean }>("SELECT personalization_enabled AS enabled FROM users WHERE id = $1 FOR UPDATE", [userId], client))
      ?.enabled === true,
};

/** The customer's notes, oldest first. */
export const listCustomerMemory = (userId: string) => listNotes(CUSTOMER, userId);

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

/**
 * Saves a note, unless it is already there, the memory is full, or
 * personalisation is off. With `signal`, nothing is saved once it is aborted.
 */
export const saveCustomerMemory = async (
  userId: string,
  input: { topic: MemoryTopic; note: string },
  signal?: AbortSignal,
): Promise<SaveMemoryResult> => {
  const result = await saveNote(CUSTOMER, userId, input, signal);
  return result.status === "not_allowed" ? { status: "personalization_off" } : result;
};

/** Deletes one of the customer's notes. False if it is not theirs (or gone). */
export const deleteCustomerMemory = (userId: string, noteId: string, signal?: AbortSignal) =>
  deleteNote(CUSTOMER, userId, noteId, signal);

/** Deletes all of the customer's notes; returns how many. */
export const clearCustomerMemory = (userId: string) => clearNotes(CUSTOMER, userId);

/** Marks the notes as used now (unused notes are removed after the retention period). */
export const touchCustomerMemory = (userId: string) => touchNotes(CUSTOMER, userId);

/** Removes notes not used for `days` days. */
export const deleteUnusedCustomerMemory = (days: number) => deleteUnusedNotes(CUSTOMER, days);
