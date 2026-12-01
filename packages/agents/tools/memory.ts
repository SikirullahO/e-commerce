import {
  deleteCustomerMemory,
  MAX_MEMORY_NOTES,
  MEMORY_TOPICS,
  saveCustomerMemory,
} from "@packages/db/repositories/customer-memory";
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

/** Personal details a shopping preference never needs. */
const PERSONAL = [
  /[\w.+-]+@[\w-]+\.[\w.]+/, // email
  /(?:\+?\d[\s-]?){10,}/, // phone or account numbers (prices have fewer digits)
  /\b(street|road|close|avenue|crescent|estate|house|flat|apartment|address)\b/i,
  /\b(password|pin|otp|bvn|nin|cvv|card)\b/i,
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
  async run(input, { actor }) {
    if (looksPersonal(input.note)) {
      return { saved: false, why: "That looks like personal information. Only shopping preferences are remembered." };
    }
    const result = await saveCustomerMemory(customerOf(actor), input);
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
  async run(input, { actor }) {
    return { forgotten: await deleteCustomerMemory(customerOf(actor), input.noteId) };
  },
};
