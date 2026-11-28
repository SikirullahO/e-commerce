# MASTER DEVELOPMENT SPECIFICATION
## Secure Agentic AI E-Commerce Marketplace

> Provided by the project owner on 2026-11-28. This is the requirements document
> for the agentic AI work. Progress against it is tracked in
> [roadmap.md](roadmap.md).

### Project Objective

Build a production-oriented, full-stack e-commerce marketplace with advanced agentic AI capabilities.

The platform must support three primary user roles:

1. Customers
2. Sellers
3. Administrators

Each role must have a dedicated AI agent that understands its user's goals, permissions, context, and responsibilities.

The AI agents must be capable of reasoning, planning, retrieving information, using approved tools, executing authorized workflows, and escalating sensitive decisions to humans.

This must be a genuine agentic system, not merely a chatbot interface.

The platform must be developed incrementally, with every completed feature tested, reviewed, and committed to GitHub before implementing the next feature.

---

# PART 1 — DEVELOPMENT RULES

## 1. Existing Project Inspection

Before writing or modifying code:

- Inspect the existing project structure.
- Read the existing README, package files, configuration, database schema, and environment setup.
- Identify the existing frontend, backend, authentication system, database, and payment implementation.
- Review existing tests and Git status.
- Identify incomplete features and existing architectural decisions.
- Preserve working functionality unless a change is explicitly required.
- Do not overwrite existing files or configurations without understanding their purpose.

If the project already exists, extend it rather than rebuilding it from scratch.

If an architectural decision conflicts with these requirements, explain the conflict and propose a solution before making significant changes.

## 2. Required Development Workflow

Work strictly feature by feature.

For every feature:

1. Explain the feature and its dependencies.
2. Identify the files and database structures that need to be created or modified.
3. Implement the feature.
4. Run relevant automated tests.
5. Run linting, type checking, and build checks.
6. Verify the feature manually where necessary.
7. Review security implications.
8. Summarize the changes and provide testing results.
9. Put a Git commit message.
10. Wait for my approval before beginning the next feature.

Do not implement several unrelated features in one large change.

Never commit secrets, API keys, passwords, payment credentials, customer personal information, or production data.

Maintain a clear development checklist and update it as features are completed.

---

# PART 2 — EXISTING E-COMMERCE REQUIREMENTS

## 3. Customer Features

Implement:

- Registration and secure login.
- Customer profile management.
- Address management.
- Product browsing and searching.
- Product categories and filtering.
- Product reviews and ratings.
- Wishlist.
- Shopping cart.
- Checkout.
- Order placement.
- Payment verification.
- Order tracking.
- Order history.
- Cancellation and return requests.
- Customer support.
- Personalized product recommendations.
- Notifications.
- Responsive customer dashboard.

## 4. Seller Features

Implement:

- Seller registration and onboarding.
- Seller verification workflow.
- Seller dashboard.
- Product creation and management.
- Product image management.
- Inventory management.
- Order management.
- Sales analytics.
- Customer review management.
- Seller notifications.
- Payout and transaction history.
- Product performance analytics.
- Seller-specific AI assistant.

Seller accounts must not access another seller's private information or business records.

## 5. Administrator Features

Implement:

- Secure administrator authentication.
- Role and permission management.
- Customer management.
- Seller management and verification.
- Product moderation.
- Category management.
- Order oversight.
- Payment and refund oversight.
- Platform analytics.
- Dispute management.
- Fraud and suspicious activity monitoring.
- Platform configuration.
- AI agent management.
- AI action approval dashboard.
- Audit log access.

Administrative permissions must be granular. Not every administrator should automatically have access to every sensitive operation.

## 6. Purchasing Workflow

The purchasing workflow is a critical business requirement.

Implement the complete transaction lifecycle:

Product catalogue → Cart → Checkout → Payment initiation → Payment verification → Order creation → Inventory update → Order tracking.

Requirements:

- Prices must be calculated and verified by the backend.
- The frontend and AI agents must never determine authoritative prices.
- Payment status must be verified using trusted payment-provider mechanisms.
- Never create a paid order based solely on a frontend success message.
- Prevent duplicate orders and duplicate payment processing.
- Prevent overselling through appropriate database transactions and inventory controls.
- Support idempotent payment and order operations.
- Maintain a clear audit trail.
- Handle payment failures, retries, cancellations, and partial failures safely.

Support international card payments through a suitable payment provider.

The payment provider has not yet been selected. Design a provider-independent payment interface so a provider can be integrated later without rewriting the purchasing system.

Do not assume that a live payment account or production credentials are available.

Use sandbox mode for payment development and testing.

## 7. Recommendation System

Build a recommendation system that can provide:

- Personalized product recommendations.
- Similar product recommendations.
- Complementary product suggestions.
- Recommendations based on browsing and purchase history.
- Recommendations based on current shopping intent.
- Seller product performance recommendations.
- Relevant recommendations based on stock availability and price.

The recommendation system must respect privacy, customer preferences, and access permissions.

Start with a reliable recommendation engine and progressively integrate it with the customer agent.

---

# PART 3 — AGENTIC AI ARCHITECTURE

## 8. Three Role-Specific Agents

Create three logically separate agents.

### A. Customer Agent

The customer agent must help customers:

- Discover products using natural language.
- Explain and compare product specifications.
- Recommend suitable products.
- Personalize recommendations using permitted customer context.
- Answer product questions using verified catalogue information.
- Check product availability.
- Retrieve order status.
- Explain delivery information.
- Help with cancellation and return requests.
- Assist with cart creation.
- Help customers navigate checkout.
- Provide customer support.
- Escalate unresolved issues to a human support representative.

Example:

A customer asks:

"I need a laptop for university. My budget is ₦500,000, and I need it for programming."

The agent should identify the requirements, search the real product catalogue, compare suitable products, and explain the available options.

It must not invent products, prices, stock quantities, specifications, or delivery promises.

It may prepare a cart, but it must obtain the appropriate customer confirmation before placing an order or initiating payment.

### B. Seller Agent

The seller agent must help sellers:

- Create and improve product descriptions.
- Identify missing product information.
- Analyze sales performance.
- Monitor inventory.
- Identify low-stock products.
- Suggest restocking quantities.
- Analyze customer feedback.
- Suggest pricing adjustments.
- Identify product listing issues.
- Summarize orders and business activity.
- Generate reports.
- Assist with permitted product and inventory management workflows.

The agent must distinguish recommendations from actual business changes.

Price changes, inventory adjustments, product publication, and other sensitive operations must follow explicit authorization rules.

The seller agent must never access another seller's confidential business data.

### C. Administrator Agent

The administrator agent must assist authorized administrators with:

- Marketplace analytics.
- Seller performance analysis.
- Product moderation assistance.
- Customer support summaries.
- Operational issue detection.
- Suspicious activity alerts.
- Refund and dispute analysis.
- Marketplace policy checks.
- AI activity monitoring.
- Reports and operational recommendations.

The administrator agent may prepare recommendations and action requests.

It must not independently suspend sellers, change platform-wide settings, modify permissions, issue high-value refunds, or perform other high-impact operations without the required human authorization.

---

# PART 4 — AGENT ORCHESTRATION

## 9. Agent Runtime

Implement an agent runtime that supports:

- Goal interpretation.
- Task planning.
- Tool selection.
- Context retrieval.
- Controlled execution.
- Result verification.
- Error handling.
- Human approval requests.
- Task completion reporting.

Use a bounded execution loop.

Every agent must have:

- A maximum number of execution steps.
- A maximum execution duration.
- Appropriate model and tool budgets.
- Defined retry limits.
- Defined failure and escalation behavior.
- A clear completion condition.

Do not permit infinite agent loops.

Do not allow an agent to create unrestricted subagents.

Multi-agent delegation must be introduced only after the individual agents and their security boundaries have been tested.

## 10. Agent Tools

Expose narrowly scoped backend functions to the agents.

Examples:

Customer tools:

- search_products
- compare_products
- get_product_details
- check_inventory
- get_customer_orders
- get_order_status
- create_cart
- request_order_cancellation
- request_return
- request_refund

Seller tools:

- get_seller_products
- get_seller_inventory
- get_seller_orders
- get_sales_analytics
- generate_product_description
- request_price_change
- request_inventory_update
- generate_seller_report

Administrator tools:

- get_platform_analytics
- get_seller_summary
- get_order_summary
- get_suspicious_activity_alerts
- prepare_moderation_action
- prepare_refund_review
- generate_admin_report

These are examples, not permission to expose every operation immediately.

Every tool must have:

- A typed input schema.
- Input validation.
- Authentication requirements.
- Authorization requirements.
- Resource ownership checks.
- Defined side effects.
- Error handling.
- Audit logging where appropriate.
- Tests for unauthorized access.

Do not expose unrestricted SQL execution, arbitrary filesystem access, arbitrary HTTP requests, or unrestricted shell execution to agents.

Agents must access business data through approved application services.

---

# PART 5 — SECURITY AND GUARDRAILS

## 11. Authentication and Authorization

Implement defense in depth.

Requirements:

- Secure authentication.
- Role-based access control.
- Resource-level authorization.
- Seller and customer ownership checks.
- Least-privilege permissions.
- Secure session management.
- Appropriate rate limiting.
- Secure password handling.
- Protection against common web application vulnerabilities.
- Secure secret management.

The backend must independently authorize every agent tool call.

Never rely on the model's instructions as an authorization mechanism.

Never trust an AI-generated user ID, seller ID, role, or permission claim.

Derive the acting identity from the authenticated session or trusted server-side context.

## 12. Prompt Injection Protection

Treat all external and user-controlled content as untrusted.

This includes:

- Customer messages.
- Product descriptions.
- Seller descriptions.
- Reviews.
- Uploaded files.
- Retrieved documents.
- External API responses.

Implement appropriate defenses against:

- Attempts to override system instructions.
- Attempts to obtain confidential data.
- Attempts to invoke unauthorized tools.
- Malicious instructions embedded in product descriptions.
- Attempts to manipulate the agent into bypassing approval requirements.

Do not assume that prompt instructions alone can prevent prompt injection.

Enforce permissions, validation, and approval requirements in deterministic backend code.

## 13. Data Privacy

Implement:

- Data minimization.
- Appropriate access controls.
- Secure handling of personal information.
- Data retention policies.
- Data deletion workflows where applicable.
- Protection of sensitive information in logs.
- Safe handling of model context.
- Separation of customer, seller, and administrator data.

Do not send unnecessary personal or payment information to AI providers.

Never include passwords, authentication tokens, payment credentials, or full payment card information in model prompts.

## 14. Payment and Financial Security

AI agents must never:

- Handle raw payment card details.
- Receive payment-provider secret keys.
- Directly modify payment records.
- Mark an order as paid without trusted verification.
- Bypass payment verification.
- Issue unrestricted refunds.
- Change seller payout destinations without the required verification and approval.

Financial operations must be executed by trusted payment and order services.

Use idempotency keys and appropriate database transaction controls.

---

# PART 6 — HUMAN-IN-THE-LOOP SYSTEM

## 15. Approval Workflow

Create a reusable approval system for sensitive agent actions.

Every approval request must contain:

- Requesting agent.
- Acting user.
- Requested action.
- Relevant resource.
- Proposed changes.
- Reason for the action.
- Relevant policy checks.
- Risk classification.
- Expiration time.
- Approval status.
- Approver identity.
- Execution result.

Approval states should include:

- Pending.
- Approved.
- Rejected.
- Expired.
- Cancelled.
- Executing.
- Completed.
- Failed.

An approval must be bound to the exact action and parameters that were reviewed.

If the requested action changes after approval, require a new approval.

Revalidate permissions, resource state, and applicable business rules immediately before execution.

## 16. Human Approval Requirements

Create configurable policies for actions such as:

- Placing an order.
- Initiating a payment.
- Issuing a refund.
- Changing a product price.
- Updating inventory.
- Publishing a product.
- Suspending a seller.
- Changing seller payout details.
- Modifying administrator permissions.
- Changing platform-wide settings.

Low-risk, read-only actions may be performed without human approval.

Higher-risk actions must require explicit confirmation or authorized human review.

The system must support configurable monetary limits and risk thresholds.

Do not allow the AI agent to modify its own approval requirements.

## 17. Approval Dashboard

Build an administrator interface for:

- Viewing pending approvals.
- Reviewing action details.
- Approving or rejecting requests.
- Viewing the relevant policy checks.
- Reviewing previous decisions.
- Viewing execution results.
- Filtering by agent, user, action, risk, and status.

Only appropriately authorized humans may approve an action.

The system must not treat an approval as successful until the backend confirms it.

---

# PART 7 — MEMORY AND PERSONALIZATION

## 18. Customer Memory

Create a controlled personalization system.

Potential memory includes:

- Product categories of interest.
- Explicitly stated shopping preferences.
- Preferred price ranges.
- Product specifications.
- Shopping preferences.
- Relevant interaction history.

Requirements:

- Memory must be scoped to the correct customer.
- Customers must be able to review and manage permitted personalization information.
- Avoid storing sensitive information unnecessarily.
- Respect deletion and retention policies.
- Do not treat inferred preferences as verified facts.
- Do not allow one customer's memory to become visible to another customer.

## 19. Seller Memory

Seller memory may include:

- Business preferences.
- Product management preferences.
- Reporting preferences.
- Historical business context.
- Previously approved operational decisions.

Seller memory must be isolated by seller account.

## 20. Administrator Context

Administrator agents may use authorized operational context and approved platform documentation.

Administrative context must follow the administrator's existing permissions.

Do not create a universal AI memory that automatically contains all customer, seller, and administrative information.

---

# PART 8 — DATABASE AND BACKEND

## 21. Database Requirements

Use PostgreSQL and pure SQL.

Do not introduce Prisma or another ORM unless I explicitly approve the change.

Use a database access layer with parameterized SQL queries.

Use appropriate:

- Primary keys.
- Foreign keys.
- Unique constraints.
- Check constraints.
- Indexes.
- Database transactions.
- Migration scripts.

Maintain clear separation between application services and database access.

## 22. Suggested AI Database Entities

Design and implement appropriate tables for:

- ai_agent_sessions
- ai_agent_messages
- ai_agent_tasks
- ai_agent_tool_calls
- ai_agent_memory
- ai_approval_requests
- ai_approval_events
- ai_agent_evaluations
- ai_agent_audit_events

These are proposed names. Review the existing schema and adapt the design to avoid duplication.

Do not store unnecessary sensitive data in agent conversation history.

Do not use AI conversation history as the authoritative record of business transactions.

Orders, payments, refunds, inventory, and permissions must remain in their dedicated business tables.

## 23. Transaction Integrity

Implement reliable workflows for:

- Cart creation.
- Checkout.
- Order creation.
- Payment verification.
- Inventory reservation and deduction.
- Refund processing.
- Approval-based actions.

Handle concurrency, duplicate requests, timeouts, retries, and partial failures.

Use transactions and idempotency where appropriate.

For workflows spanning multiple services, implement appropriate recovery mechanisms.

---

# PART 9 — AGENT TESTING AND EVALUATION

## 24. Testing Requirements

Every agent must have automated tests covering:

- Correct tool selection.
- Correct tool arguments.
- Authorization enforcement.
- Unauthorized access attempts.
- Prompt injection attempts.
- Incorrect or fabricated information.
- Sensitive action approval.
- Failed tool execution.
- Timeout and retry behavior.
- Memory isolation.
- Privacy violations.
- Incorrect task completion claims.

Test the underlying business tools independently of the AI model.

Test the complete agent workflows using controlled model responses or mock models where appropriate.

Do not rely exclusively on live model calls for automated tests.

## 25. Agent Evaluation

Create a repeatable evaluation system that measures:

- Task completion accuracy.
- Tool selection accuracy.
- Tool argument correctness.
- Unauthorized action attempts.
- Policy compliance.
- Hallucination rate.
- Escalation correctness.
- Cost and latency.

Create a set of realistic test scenarios for each agent.

Maintain regression tests for previously discovered failures.

Do not increase agent autonomy merely because it performs well in a small number of demonstrations.

## 26. Observability

Implement:

- Structured logs.
- Agent execution traces.
- Tool execution records.
- Approval history.
- Error monitoring.
- Performance metrics.
- Cost monitoring.
- Security alerts.

Logs must avoid exposing sensitive personal information and secrets.

Make it possible to investigate why an agent made a particular request and what the backend actually executed.

---

# PART 10 — IMPLEMENTATION PHASES

Build the system in the following order.

### Phase 0 — Project audit and architecture

Inspect the existing repository.

Document the current architecture, missing features, dependencies, risks, and proposed implementation plan.

Do not begin a major rewrite without approval.

### Phase 1 — Core authentication and authorization

Complete secure authentication, customer and seller roles, administrator permissions, and resource ownership enforcement.

### Phase 2 — Product catalogue and seller management

Complete product management, categories, inventory, seller onboarding, and moderation workflows.

### Phase 3 — Cart, checkout, and payments

Complete the purchasing workflow, payment-provider abstraction, sandbox payment integration, order creation, inventory integrity, and order tracking.

### Phase 4 — Recommendation system

Implement a reliable recommendation engine using permitted catalogue and customer context.

### Phase 5 — Agent infrastructure

Implement the agent runtime, typed tool registry, context retrieval, execution limits, audit logging, and policy enforcement.

### Phase 6 — Customer agent

Implement read-only shopping assistance first.

Then add controlled cart operations and approval-based workflows.

### Phase 7 — Seller agent

Implement seller analytics, product assistance, inventory recommendations, and approved seller operations.

### Phase 8 — Administrator agent

Implement analytics, operational monitoring, policy assistance, and human-reviewed administrative actions.

### Phase 9 — Human-in-the-loop system

Complete the approval dashboard, approval policies, action binding, execution verification, and audit trail.

### Phase 10 — Advanced agentic workflows

Introduce controlled multi-agent coordination, longer-running tasks, and additional autonomous capabilities.

### Phase 11 — Security hardening and production readiness

Conduct comprehensive security testing, reliability testing, performance testing, agent evaluation, and deployment preparation.

---

# PART 11 — ACCEPTANCE CRITERIA

The project is not complete until:

1. All three roles have their own functional AI agent.
2. Each agent uses real application data through authorized tools.
3. Unauthorized data access is prevented by backend enforcement.
4. Agents cannot bypass payment or business rules.
5. Sensitive actions have appropriate approval workflows.
6. Approval decisions are auditable.
7. Agent failures do not corrupt business transactions.
8. Payment and order workflows are tested for duplicate execution.
9. Customer and seller memory are properly isolated.
10. Agent evaluations and security tests are automated.
11. The application builds and passes its required tests.
12. Deployment documentation and environment configuration are complete.
13. The system has been tested in a non-production environment.
14. No unresolved critical security issues remain.

Document any incomplete requirements or known limitations.

Do not claim that the system is production-ready merely because it builds successfully.

---

# PART 12 — CLAUDE CODE EXECUTION INSTRUCTIONS

Begin by inspecting the existing repository.

Do not implement the entire specification in one response or one code change.

First, provide:

1. A summary of the current project.
2. An architecture assessment.
3. A list of missing features.
4. A proposed development sequence.
5. The first feature to implement.
6. The files and database changes expected for that feature.
7. The tests and acceptance criteria for that feature.
8. Any important architectural or security decisions requiring my approval.

After presenting this assessment, wait for my approval.

Once approved, implement only the first feature.

After completing it, report:

- Files created or modified.
- Database changes.
- Functionality implemented.
- Tests executed and their actual results.
- Security considerations.
- Remaining limitations.
- Commands I can use to review and commit the changes.

Wait for my approval before proceeding.

**Priority:** Build a secure, reliable, maintainable e-commerce platform with genuinely useful AI agents. Do not sacrifice security, transaction integrity, or code quality in pursuit of autonomy.

Start with the repository audit and wait for approval before making significant changes.
