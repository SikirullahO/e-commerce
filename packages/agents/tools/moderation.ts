import { setProductTakedownIn } from "@packages/db/repositories/admin-products";
import { sellerPerformance, listingForReview } from "@packages/db/repositories/admin-insights";
import { setSellerSuspensionIn } from "@packages/db/repositories/admin-sellers";
import { findActiveAdminById } from "@packages/db/repositories/admins";
import { Infer, s } from "../schema";
import { ActionRefusedError, ExecuteContext, StaleActionError, WriteTool } from "../types";
import { listingFindings } from "./admin";

/**
 * Moderation actions the administrator agent may prepare. They never run on
 * the requesting admin's say-so: the policy sends them to review, another
 * admin with the permission approves them (never the requester), and the
 * change is recorded in the admin audit log under the approver's name with
 * the request it came from.
 */

/**
 * The approving admin, as the audit log records them. Checked here in code,
 * whatever the (editable) approval policy says: another active admin who
 * holds the action's permission now, never the admin who asked.
 */
const approverOf = async (context: ExecuteContext, permission: string) => {
  if (context.approvedBy?.type !== "admin") throw new ActionRefusedError("Only another administrator can approve this.");
  if (context.actor.role === "admin" && context.approvedBy.id === context.actor.adminId) {
    throw new ActionRefusedError("Another administrator must approve this; you cannot approve your own request.");
  }
  const admin = await findActiveAdminById(context.approvedBy.id);
  if (!admin) throw new ActionRefusedError("The approving administrator is no longer active.");
  if (!(admin.permissions as string[]).includes(permission)) {
    throw new ActionRefusedError("The approving administrator does not have the permission for this.");
  }
  return { id: admin.id, email: admin.email };
};

const requestedBy = (context: ExecuteContext) => ({
  viaAssistantRequest: context.approvalId,
  requestedBy: context.actor.role === "admin" ? context.actor.adminId : null,
});

const reason = (description: string) => s.string({ min: 10, max: 500, description });

// ---------------------------------------------------------------- sellers

const suspendInput = s.object({
  sellerId: s.uuid("The seller's id"),
  reason: reason("Why, based on facts from the tools (this is shown to the reviewer and the seller)"),
});

export const suspendSellerTool: WriteTool<Infer<typeof suspendInput>> = {
  name: "suspend_seller",
  description:
    "Prepare a request to suspend a seller (their shop and products are hidden from buyers). Another administrator must review and approve it; you cannot approve it.",
  parameters: suspendInput,
  roles: ["admin"],
  permission: "manage_sellers",
  risk: "write",
  sideEffects: "Suspends the seller: their shop and products are hidden from buyers until reinstated",

  async prepare(input) {
    const p = await sellerPerformance(input.sellerId);
    if (!p) throw new ActionRefusedError("There is no such seller.");
    if (p.suspended) throw new ActionRefusedError("That seller is already suspended.");
    return {
      resource: { type: "seller", id: p.sellerId },
      summary: `Suspend seller "${p.sellerName}"${p.shopName ? ` (shop "${p.shopName}")` : ""}.`,
      changes: [{ field: "seller", from: "active", to: "suspended" }],
      expected: { suspended: false },
      risk: "high",
      reason: input.reason,
      checks: [
        "The seller exists and is not suspended",
        `Last 90 days: ${p.shopOrders90d} shop orders, ${p.cancelled90d} cancelled, ${p.slowToShip} slow to ship now`,
        `Disputes: ${p.disputes} (${p.disputesLostBySeller} decided for the buyer); chat reports: ${p.chatReports}`,
      ],
    };
  },

  async execute(input, context) {
    const approver = await approverOf(context, "manage_sellers");
    // The reason is part of the reviewed parameters (bound by the request's hash).
    const result = await setSellerSuspensionIn(context.db, input.sellerId, approver, { suspend: input.reason }, requestedBy(context));
    if (result !== "done") throw new StaleActionError("The seller was already suspended or no longer exists.");
    return { sellerId: input.sellerId, suspended: true };
  },
};

// --------------------------------------------------------------- products

const takeDownInput = s.object({
  productId: s.uuid("The product's id"),
  reason: reason("Why, based on the listing check (this is shown to the reviewer and the seller)"),
});

export const takeDownProductTool: WriteTool<Infer<typeof takeDownInput>> = {
  name: "take_down_product",
  description:
    "Prepare a request to take a product down from the marketplace. Another administrator must review and approve it; you cannot approve it.",
  parameters: takeDownInput,
  roles: ["admin"],
  permission: "moderate_products",
  risk: "write",
  sideEffects: "Hides the product from buyers until an admin restores it; the seller is told why",

  async prepare(input) {
    const listing = await listingForReview(input.productId);
    if (!listing) throw new ActionRefusedError("There is no such product.");
    if (listing.removedAt) throw new ActionRefusedError("That product is already taken down.");
    const findings = listingFindings(listing);
    return {
      resource: { type: "product", id: listing.id },
      summary: `Take down "${listing.title.slice(0, 80)}" from shop "${listing.shopName}".`,
      changes: [{ field: "product", from: "listed", to: "taken down" }],
      expected: { removed: false },
      risk: "medium",
      reason: input.reason,
      checks: ["The product exists and is not taken down", findings.length ? `Listing check: ${findings.join("; ")}` : "Listing check found nothing"],
    };
  },

  async execute(input, context) {
    const approver = await approverOf(context, "moderate_products");
    const result = await setProductTakedownIn(
      context.db,
      input.productId,
      approver,
      { takeDown: input.reason },
      requestedBy(context),
    );
    if (result !== "done") throw new StaleActionError("The product was already taken down or no longer exists.");
    return { productId: input.productId, takenDown: true };
  },
};
