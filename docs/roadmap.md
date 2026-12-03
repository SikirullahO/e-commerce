# Ebuy development checklist

The working order agreed with the project owner. Requirements for the AI
agents are in [agentic-ai-specification.md](agentic-ai-specification.md);
each item below notes the specification section it covers.

Workflow (specification §2): one feature at a time. For each feature: explain
it, implement it, run tests, type checks and builds, verify it in the running
app, review security, report the results and the commits, then wait for the
owner's approval before starting the next feature.

Legend: `[x]` done · `[~]` partly done · `[ ]` not started

## Done

- [x] Audit, plan and stabilisation of the existing project
- [x] Nx removed; npm workspaces; PostgreSQL with plain parameterised SQL (§21)
- [x] Buyer and seller sign-up with email codes, login, password reset (§3, §4, §11)
- [x] Admin login (accounts created with `npm run admin:create`) (§5)
- [x] Addresses, cart, checkout with idempotency keys and stock reservation (§6, §23)
- [x] Paystack sandbox payments verified server-side and by webhook; refund queue (§6, §14)
- [x] Storefront browsing: All Products, Offers, All Shops, shop pages, follow (§3)
- [x] Buyer profile: order counts, order history, change password (§3)
- [x] Order tracking: Ordered → Packed → Shipped → Out for delivery → Delivered (§3)
- [x] Seller dashboard: sales, earnings, revenue chart, order progress (§4)
- [x] Seller shop profile, cover and logo, settings, delete with 30-day restore (§4)
- [x] Seller bank accounts through Paystack subaccounts; split payments (§4, §14)
- [x] Events (limited-time offers) charged consistently in cart and checkout (§4, §6)
- [x] Low-stock threshold (§4)

## Next, in order

1. [x] Product and shop reviews and ratings, verified buyers only; seller Reviews page (§3, §4)
2. [x] Notifications for buyers and sellers, created with each event; 90-day retention (§3, §4, §13)
3. [x] Admin app on port 3002 (§5)
   - [x] 3a: Granular admin roles and permissions, team management, lock-out protection (§5, §11)
   - [x] Platform stats (3a); 3b: order oversight (search, detail) and refund queue screens
   - [x] 3c: Seller verification (hidden until verified) and suspension, product takedowns, category management
   - [x] 3d: Recording manual seller payouts (after delivery and a hold); seller earnings and transfer history (§4)
   - [x] 3a: Append-only audit log and its page (§5, §26)
4. [x] Buyer–seller chat (human first), with reports to Ebuy (§3)
5. [x] Cancellation and return requests; disputes decided by Ebuy, holding payouts (§3, §5)
6. [x] Provider-independent payment interface, keeping Paystack as the first provider (§6)
7. [x] Recommendation system from real browsing and purchase data, with buyer controls and seller suggestions (§7)

## AI agents (specification Part 10, phases 5–10)

8. [x] Agent infrastructure: bounded runtime, typed tool registry, budgets, audit trail,
       policy enforcement in backend code, mock-model tests (§9, §10, §22, §24)
9. [x] Human-in-the-loop approvals: requests bound to exact parameters, policies,
       revalidation before execution (§15, §16)
10. [x] Customer agent: read-only shopping help first, then cart help with confirmation (§8A)
11. [x] Seller agent: analytics, listing help, inventory suggestions, approved changes (§8B)
12. [x] Administrator agent: analytics and monitoring, prepared actions for human review (§8C)
13. [x] Approval dashboard in the admin app (§17)
14. [x] Agent evaluation suite and observability: traces, cost, security alerts (§25, §26)
15. [x] Controlled multi-agent workflows, only after the above is tested (§10 phase 10)

## Later

16. [x] Custom shop domains
17. [x] Real delivery rates: each shop sets its own prices by the buyer's state (₦1,500 flat fee
        for shops without prices). A courier API (live quotes, labels, tracking) can plug in later.
18. [x] Refresh token rotation and signing out other devices (§11)
19. [ ] Production readiness: deployment, secrets, HTTPS, Paystack live keys and webhook,
        CI checks, monitoring, backups, security and load testing (§11 phase 11, Part 11).
        Also, from the limitations review (2026-12-03):
        - HTTPS for shop domains (Caddy on-demand TLS, asking /product/api/domains/tls-allowed)
        - one scheduler for the 9 cron jobs, so extra service copies do not repeat them
        - rate limits shared between gateway copies (Redis store)
        - CI running typechecks, unit, database and the auth end-to-end tests
        - browser end-to-end checks committed to the repo (they live in a scratch folder now)
        - ESLint, and test types for the services' typecheck config
        - remove REFRESH_TOKEN_SECRET a week after sessions go live

## Known leftovers

- [x] Storefront header is too wide on phones
- [ ] Create Product, Orders and Discount Codes pages still use the older seller style
