import { scheduleJob } from "@packages/db/scheduler";
import { domainsToRecheck, recordDomainCheck, removeStaleDomains, ShopDomain } from "@packages/db/repositories/shop-domains";
import { verifyShopDomain } from "@packages/utils/domains";
import { TARGET } from "../controllers/shop-domain.controller";

/**
 * Once a day: removes claims never verified and domains whose proof has been
 * gone for weeks (so the real owner can use them), then checks every
 * verified domain again. A domain whose TXT proof disappears (sold, expired,
 * record removed) stops being served after a few failed checks in a row,
 * and comes back when the proof does.
 */

const BATCH = 100;
/** DNS lookups in flight at once. */
const PARALLEL = 8;
/** A safety stop, far above any real number of shop domains per day. */
const MAX_PER_RUN = 20_000;

const check = async (domain: ShopDomain) => {
  const result = await verifyShopDomain(domain.domain, domain.verificationToken, TARGET);
  const updated = await recordDomainCheck(domain.id, result.ok ? { ok: true } : { ok: false, error: result.error }, "daily");
  return updated?.status === "failing";
};

export const recheckShopDomains = async () => {
  const removed = await removeStaleDomains();
  let checked = 0;
  let failing = 0;
  while (checked < MAX_PER_RUN) {
    // Each check moves the domain's next check a day ahead, so the next batch is new domains.
    const due = await domainsToRecheck(BATCH);
    let errors = 0;
    for (let i = 0; i < due.length; i += PARALLEL) {
      const results = await Promise.allSettled(due.slice(i, i + PARALLEL).map(check));
      for (const result of results) {
        if (result.status === "fulfilled") failing += result.value ? 1 : 0;
        else {
          errors += 1;
          console.error("Shop domain re-check failed:", result.reason);
        }
      }
    }
    checked += due.length;
    // A short batch means nothing else is due. A check that could not be
    // recorded keeps its old date and would come back, so a batch with any
    // such error ends the run (tomorrow's run tries again).
    if (due.length < BATCH || errors > 0) break;
  }
  if (checked || removed) console.log(`Shop domains re-checked: ${checked}, no longer served: ${failing}, stale removed: ${removed}.`);
};

// Daily at 04:15 (server time), run by one copy of the service.
scheduleJob("product.domain-recheck", "15 4 * * *", recheckShopDomains, { minGapSeconds: 12 * 3600 });
