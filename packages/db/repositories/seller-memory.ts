import { queryOne } from "../index";
import {
  clearNotes,
  deleteNote,
  deleteUnusedNotes,
  listNotes,
  MemoryKind,
  MemoryNote,
  saveNote,
  SaveMemoryResult,
  touchNotes,
} from "./memory-notes";

/**
 * The seller assistant's memory of how a seller runs their shop: reporting,
 * pricing, stock and listing preferences they stated. Isolated by seller:
 * every query is scoped to the seller from the session.
 */

export const SELLER_MEMORY_TOPICS = ["reporting", "pricing", "inventory", "listing", "other"] as const;
export type SellerMemoryTopic = (typeof SELLER_MEMORY_TOPICS)[number];
export type { MemoryNote, SaveMemoryResult };

const SELLER: MemoryKind = {
  table: "ai_seller_memory",
  owner: "seller_id",
  // Suspended sellers keep what they had but add nothing new.
  allowSaving: async (client, sellerId) =>
    (await queryOne<{ ok: boolean }>("SELECT suspended_at IS NULL AS ok FROM sellers WHERE id = $1 FOR UPDATE", [sellerId], client))?.ok ===
    true,
};

export const listSellerMemory = (sellerId: string) => listNotes(SELLER, sellerId);
export const saveSellerMemory = (sellerId: string, input: { topic: SellerMemoryTopic; note: string }, signal?: AbortSignal) =>
  saveNote(SELLER, sellerId, input, signal);
export const deleteSellerMemory = (sellerId: string, noteId: string, signal?: AbortSignal) => deleteNote(SELLER, sellerId, noteId, signal);
export const clearSellerMemory = (sellerId: string) => clearNotes(SELLER, sellerId);
export const touchSellerMemory = (sellerId: string) => touchNotes(SELLER, sellerId);
export const deleteUnusedSellerMemory = (days: number) => deleteUnusedNotes(SELLER, days);
