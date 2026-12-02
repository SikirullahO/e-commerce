import cron from "node-cron";
import { domainsToRecheck, recordDomainCheck } from "@packages/db/repositories/shop-domains";
import { verifyShopDomain } from "@packages/utils/domains";
import { TARGET } from "../controllers/shop-domain.controller";

/**
 * Checks verified shop domains again once a day: a domain whose TXT proof
 * disappears (sold, expired, record removed) stops being served after a few
 * failed checks in a row, and comes back when the proof does.
 */
export const recheckShopDomains = async () => {
  const due = await domainsToRecheck(200);
  let failing = 0;
  for (const domain of due) {
    const result = await verifyShopDomain(domain.domain, domain.verificationToken, TARGET);
    const updated = await recordDomainCheck(domain.id, result.ok ? { ok: true } : { ok: false, error: result.error });
    if (updated?.status === "failing") failing += 1;
  }
  if (due.length) console.log(`Shop domains re-checked: ${due.length}, no longer served: ${failing}.`);
};

// Daily at 04:15 (server time).
cron.schedule("15 4 * * *", () => {
  recheckShopDomains().catch((error: unknown) => console.error("Shop domain re-check failed:", error));
});
