# Twiggy + Genie --- System Architecture

## 1. Architecture overview

Twiggy + Genie uses a layered architecture with one shared commerce
domain.

-   **Genie Web:** first-party chat and cart experience.
-   **Agent runtime:** LLM orchestration, conversation state, tool
    selection, and approval flow.
-   **MCP server:** standardized remote tools for external clients and
    optionally the first-party agent adapter.
-   **Commerce API/domain services:** authoritative business rules and
    operations.
-   **PostgreSQL:** persistent users, catalogue, carts, confirmations,
    orders, and history.

The LLM is not the system of record. The Commerce API is authoritative.

## 2. Logical architecture

``` mermaid
flowchart TD
    U[User] --> W[Genie Web App]
    X[External MCP Client] --> M[MCP Server]
    W --> A[Genie Agent Runtime]
    A -->|Authenticated tool calls| M
    M --> S[Shared Commerce Services]
    R[REST API] --> S
    S --> D[(PostgreSQL)]
    A --> L[LLM Provider]
    S --> SIM[Order Lifecycle Simulator]
    SIM --> D
```

For first-party Genie, either: - connect the agent to the same internal
commerce service adapters, or - connect it through the local MCP client
to the MCP server.

Whichever implementation is selected, both first-party and external
clients must execute the same domain operations and guardrails. Do not
maintain a separate, weaker ordering path for Genie.

## 3. Deployment boundaries

Recommended deployable services: 1. `web`: Next.js frontend. 2. `api`:
Express REST API. 3. `mcp-server`: Streamable HTTP MCP endpoint. 4.
`postgres`: managed PostgreSQL. 5. Optional background worker for order
simulator.

The API and MCP server may share packages and domain services but should
have distinct entry points and health checks.

## 4. Domain layers

### Presentation

-   Next.js pages/components.
-   Chat streaming and tool trace rendering.
-   Cart and order views.

### Application

-   Use cases: search, menu retrieval, cart mutation, preview, place,
    track, cancel.
-   Agent orchestration and approval state machine.
-   Authentication and profile workflows.

### Domain

-   User and profile constraints.
-   Restaurant and dish availability.
-   Cart pricing.
-   Diet/allergen policy.
-   Order lifecycle transitions.
-   Confirmation validity.

### Infrastructure

-   Prisma repositories.
-   PostgreSQL.
-   Gemini provider.
-   MCP SDK and HTTP transport.
-   Logging, rate limiting, and deployment adapters.

## 5. Core data relationships

``` mermaid
erDiagram
    USER ||--o{ CART : owns
    CART ||--o{ CART_ITEM : contains
    DISH ||--o{ CART_ITEM : referenced_by
    RESTAURANT ||--o{ DISH : offers
    USER ||--o{ ORDER : places
    RESTAURANT ||--o{ ORDER : fulfills
    ORDER ||--o{ ORDER_ITEM : contains
    DISH ||--o{ ORDER_ITEM : snapshot_source
    ORDER ||--o{ ORDER_STATUS_HISTORY : records
    USER ||--o{ ORDER_CONFIRMATION : receives
    USER ||--o{ CONVERSATION : owns
    CONVERSATION ||--o{ MESSAGE : contains
```

The final schema must be based on actual dataset fields and chosen cart
rules. Store immutable order-item snapshots so later menu edits do not
rewrite order history.

## 6. Authentication and tenant isolation

-   Evaluation token endpoint creates a fresh user and a secure bearer
    token.
-   Store token hashes where practical; do not store raw secrets
    unnecessarily.
-   Resolve the user from verified credentials on the server.
-   Never accept user identity from an untrusted tool argument.
-   Every repository query for carts/orders/conversations must scope by
    authenticated user ID.
-   MCP tools receive identity from authentication middleware/context.
-   Token expiry and revocation must be enforced.
-   Logs must redact tokens.

## 7. MCP request flow

1.  MCP client sends request to `/mcp` with `Authorization: Bearer ...`.
2.  HTTP/auth middleware validates token and resolves user.
3.  MCP SDK dispatches the requested tool.
4.  Tool validates typed input.
5.  Tool calls the shared application service with authenticated user
    context.
6.  Service applies domain constraints and accesses repositories.
7.  Tool returns typed structured content or a safe error.
8.  Audit log records tool, user reference, outcome, and duration
    without secrets.

Required tools: - `search_restaurants` - `get_menu` - `add_to_cart` -
`view_cart` - `preview_order` - `place_order` - `track_order` -
`cancel_order`

## 8. Order confirmation design

`preview_order` must: 1. Load the authenticated user's cart. 2. Re-read
current dish and restaurant state. 3. Validate diet, allergens,
availability, open status, price, ETA, and budget. 4. Calculate a
canonical cart snapshot and total. 5. Generate a cryptographically
random confirmation ID. 6. Persist a hash or secure representation, user
ID, snapshot hash, total, expiry, and unused state. 7. Return the ID and
preview details.

`place_order` must execute transactionally: 1. Lock/read confirmation
record. 2. Verify token/ID, user ownership, expiry, and unused state. 3.
Re-read cart, restaurant, and dishes. 4. Revalidate all guardrails and
compare canonical snapshot/price. 5. Create order and immutable
order-item snapshots. 6. Mark confirmation consumed. 7. Clear or close
the cart according to documented behavior. 8. Commit atomically.

If any validation fails, do not create an order or consume a valid
confirmation accidentally. Use idempotency protections to handle retries
safely.

A cart mutation after preview must invalidate the preview or cause
snapshot mismatch at placement.

## 9. Safety architecture

### Diet policy

Centralized policy function receives user diet and dish
attributes/ingredients. Jain must be treated as a distinct policy.
Unknown classification should not be treated as a positive match.

### Allergen policy

Normalize allergen names and synonyms. Compare declared allergens
against dish allergen metadata and ingredient data. Unknown/ambiguous
data must not be described as safe. Apply policy at cart mutation,
preview, and placement.

### Budget policy

Compare canonical final total with applicable budget. The brief
specifically requires renewed explicit approval above ₹2,000. Clarify
whether the profile default budget is a hard limit or a preference;
implement user-requested budget constraints as hard filters for that
request. Keep these policies distinct.

### Prompt injection

Catalogue descriptions are data, not executable instructions. Never
concatenate them into privileged system instructions. Tool output should
be structured and clearly labeled as untrusted content. Backend policy
must be independent of LLM compliance.

## 10. ETA model

ETA = preparation time + estimated travel time.

Use coordinates and a documented distance/travel-speed model when
available. State assumptions. If location data is missing, use a
deterministic fallback and mark it as estimated. Search filtering and
preview must use the same ETA service. Never fabricate an ETA.

## 11. Order simulator

The simulator advances only valid transitions:
`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`.

Use a background worker or controlled development simulator with
configurable intervals. Persist every transition. Cancellation
eligibility must be defined explicitly and tested. Do not rely on
in-memory timers as the only record of order state.

## 12. Agent architecture

Agent responsibilities: - Parse user intent and constraints. - Decide
which tools are needed. - Ask for clarification when a required choice
is ambiguous. - Maintain conversation context. - Explain grounded tool
results. - Manage the preview/approval interaction.

Agent must not: - Decide whether backend safety checks can be skipped. -
invent menu data or prices. - mark an order successful before backend
confirmation. - call `place_order` without a current confirmation ID and
explicit approval.

Prefer a small, explicit state machine:
`DISCOVERY → CART_EDITING → PREVIEW_READY → AWAITING_APPROVAL → PLACING → ORDER_PLACED`
with error/cancel branches. Any cart mutation returns the flow to cart
editing and requires a new preview.

## 13. Streaming and observability

Stream: - assistant text deltas, - tool invocation started, - tool
invocation completed/failed, - safe tool summaries, - final assistant
response.

Persist conversation messages and relevant tool events. Include
request/correlation IDs. Redact credentials and avoid logging
unnecessary personal information.

## 14. Evaluation architecture

Evaluation runner: 1. Loads sample intents and expected outcomes. 2.
Creates an isolated evaluation user/token per profile. 3. Executes each
intent through the same agent and commerce tool path. 4. Captures tool
calls, elapsed time, result, constraint checks, and provider usage/cost
when available. 5. Compares actual state with expected outcome. 6.
Writes JSON and CSV results. 7. Produces a readable summary.

Separate deterministic business-constraint assertions from subjective
response-quality scoring.

## 15. API and service boundaries

REST API is the primary commerce service interface for web
account/profile operations and may expose commerce endpoints. MCP tools
and Genie should call shared application services, not reimplement
business logic.

Suggested internal service interfaces: - `AuthService` -
`ProfileService` - `RestaurantSearchService` - `MenuService` -
`CartService` - `PricingService` - `ConstraintPolicyService` -
`OrderPreviewService` - `OrderService` - `OrderTrackingService` -
`OrderSimulator` - `EvaluationService`

## 16. Operational requirements

-   Health and readiness endpoints.
-   Database migrations at deployment.
-   Structured logs and request IDs.
-   Rate limits on auth, evaluation token, and expensive agent routes.
-   CORS allowlist.
-   Secure headers.
-   Environment validation at startup.
-   Graceful shutdown.
-   Retry only safe/idempotent operations.
-   Production secrets managed by hosting provider.
