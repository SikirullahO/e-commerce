import {
  deleteCustomerMemory,
  MAX_MEMORY_NOTES,
  MEMORY_TOPICS,
  saveCustomerMemory,
} from "@packages/db/repositories/customer-memory";
import { deleteSellerMemory, saveSellerMemory, SELLER_MEMORY_TOPICS } from "@packages/db/repositories/seller-memory";
import { redactSensitive } from "../redact";
import { Infer, s } from "../schema";
import type { AgentActor, OwnDataTool } from "../types";

/**
 * What the shopping assistant remembers for a customer: only shopping
 * preferences they stated themselves, scoped to them, which they can see and
 * delete in their account. Nothing personal is kept: notes that look like
 * contact details, addresses, payment details or secrets are refused in code.
 */

const customerOf = (actor: AgentActor) => {
  if (actor.role !== "customer") throw new Error("memory tools need a customer");
  return actor.userId;
};

/**
 * Personal details a shopping preference never needs. Narrow on purpose:
 * "graphics card", "flat shoes" or "budget 50000-100000" are preferences.
 */
const PERSONAL = [
  /[\w.+-]+@[\w-]+\.[a-z]{2,}/i, // email
  /(?:\+?234[\s-]?(?:\(0\)[\s-]?)?|\b0)[789][01]\d[\s-]?\d{3}[\s-]?\d{4}\b/, // Nigerian phone number
  /\baccount\s*(?:no\.?|number)?\s*(?:is|:)?\s*\d{10}\b/i, // bank account number
  /\b\d+[a-z]?,?\s+(?:[a-z]+\s+){1,4}(?:street|st|road|rd|avenue|ave|close|crescent|lane|way|drive)\b/i, // street address
  /\b(?:my|home|delivery)\s+address\b/i,
  /\b(?:card\s+number|pin\s+(?:is|:)|otp|bvn|nin)\b/i, // card numbers, PINs and identity numbers
];

const looksPersonal = (note: string) => redactSensitive(note).removed.length > 0 || PERSONAL.some((pattern) => pattern.test(note));

const rememberInput = s.object({
  topic: s.enumOf(MEMORY_TOPICS, "What the preference is about"),
  note: s.string({
    min: 2,
    max: 200,
    description: "The preference in a few words, as the customer said it (e.g. 'budget under ₦50,000 for shoes')",
  }),
});

export const rememberPreferenceTool: OwnDataTool<Infer<typeof rememberInput>> = {
  name: "remember_preference",
  description:
    "Remember a lasting shopping preference the customer clearly stated (size, budget, brands, style, categories), so you can use it next time. Only use it for something they said themselves, never for guesses, and never for personal details.",
  parameters: rememberInput,
  roles: ["customer"],
  risk: "own_data",
  sideEffects: "Adds a note to the customer's assistant memory, which they can delete in their account",
  async run(input, { actor, signal }) {
    if (looksPersonal(input.note)) {
      return { saved: false, why: "That looks like personal information. Only shopping preferences are remembered." };
    }
    const result = await saveCustomerMemory(customerOf(actor), input, signal);
    switch (result.status) {
      case "saved":
        return { saved: true, noteId: result.note.id };
      case "exists":
        return { saved: true, noteId: result.note.id, note: "Already remembered." };
      case "full":
        return {
          saved: false,
          why: `The memory is full (${MAX_MEMORY_NOTES} notes). The customer can remove notes in their account, under Personalisation.`,
        };
      case "personalization_off":
        return { saved: false, why: "The customer turned personalisation off, so nothing is remembered." };
      case "empty":
        return { saved: false, why: "There was nothing to remember." };
    }
  },
};

const forgetInput = s.object({ noteId: s.uuid("The id of the remembered note") });

export const forgetPreferenceTool: OwnDataTool<Infer<typeof forgetInput>> = {
  name: "forget_preference",
  description: "Forget one remembered note when the customer asks you to, or says it is no longer true.",
  parameters: forgetInput,
  roles: ["customer"],
  risk: "own_data",
  sideEffects: "Deletes a note from the customer's assistant memory",
  async run(input, { actor, signal }) {
    return { forgotten: await deleteCustomerMemory(customerOf(actor), input.noteId, signal) };
  },
};

// ----------------------------------------------------------------- sellers

const sellerOf = (actor: AgentActor) => {
  if (actor.role !== "seller") throw new Error("seller memory tools need a seller");
  return actor.sellerId;
};

const rememberBusinessInput = s.object({
  topic: s.enumOf(SELLER_MEMORY_TOPICS, "What the preference is about"),
  note: s.string({
    min: 2,
    max: 200,
    description: "The preference in a few words, as the seller said it (e.g. 'reports in naira, weekly totals first')",
  }),
});

export const rememberBusinessPreferenceTool: OwnDataTool<Infer<typeof rememberBusinessInput>> = {
  name: "remember_business_preference",
  description:
    "Remember a lasting preference the seller clearly stated about how they run their shop (reporting, pricing, stock or listing style), so you can use it next time. Never for guesses or personal details.",
  parameters: rememberBusinessInput,
  roles: ["seller"],
  risk: "own_data",
  sideEffects: "Adds a note to the seller's assistant memory, which they can delete in their settings",
  async run(input, { actor, signal }) {
    if (looksPersonal(input.note)) {
      return { saved: false, why: "That looks like personal information. Only business preferences are remembered." };
    }
    const result = await saveSellerMemory(sellerOf(actor), input, signal);
    switch (result.status) {
      case "saved":
      case "exists":
        return { saved: true, noteId: result.note.id };
      case "full":
        return { saved: false, why: `The memory is full (${MAX_MEMORY_NOTES} notes). The seller can remove notes in their settings.` };
      case "not_allowed":
        return { saved: false, why: "Nothing can be remembered for this account right now." };
      case "empty":
        return { saved: false, why: "There was nothing to remember." };
    }
  },
};

const forgetBusinessInput = s.object({ noteId: s.uuid("The id of the remembered note") });

export const forgetBusinessPreferenceTool: OwnDataTool<Infer<typeof forgetBusinessInput>> = {
  name: "forget_business_preference",
  description: "Forget one remembered note when the seller asks you to, or says it is no longer true.",
  parameters: forgetBusinessInput,
  roles: ["seller"],
  risk: "own_data",
  sideEffects: "Deletes a note from the seller's assistant memory",
  async run(input, { actor, signal }) {
    return { forgotten: await deleteSellerMemory(sellerOf(actor), input.noteId, signal) };
  },
};
