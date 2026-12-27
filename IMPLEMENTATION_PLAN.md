# Twiggy + Genie --- Staged Implementation Plan

**Principle:** Build the trusted commerce foundation first, then expose
it through MCP, then build the agent and UI. Do not start with the
chatbot.

## Delivery strategy

Use a monorepo with independently runnable `web`, `api`, and
`mcp-server` apps plus shared `database`, `shared`, and `agent`
packages. Each stage has an exit gate. Do not proceed while critical
tests in the current stage fail.

## Stage 0 --- Repository and project setup

**Tasks** - Create a fresh repository after the brief unlocks. -
Initialize npm workspaces and TypeScript. - Add linting, formatting,
type checking, test runner, and `.env.example`. - Track status and
release gates in `CHANGELOG.md` and `docs/FINAL_RELEASE_AUDIT.md`. - Create package boundaries and shared
configuration. - Add Docker Compose for local PostgreSQL.

**Deliverables** - Monorepo skeleton. - Root scripts. - Development
conventions. - CI workflow for lint, typecheck, tests, and builds.

**Exit gate** - Fresh clone can install dependencies. - Workspace
scripts run. - No secrets committed.

## Stage 1 --- Dataset reconnaissance

**Tasks** - Download the official ZIP from the brief. - Inspect the
README, all JSON/CSV files, and all 40 intents. - Record exact
filenames, field names, types, nullability, enum values, IDs, and
relationships. - Compare JSON and CSV records for consistency. -
Identify duplicate IDs, missing fields, inconsistent allergen labels,
unknown diet/spice values, and malformed rows. - Map source fields to
normalized database fields without discarding original identifiers. -
Decide which source format is canonical and document why.

**Deliverables** - `docs/DATASET_ANALYSIS.md`. - Import mapping. - Data
quality report. - Intent inventory and expected-outcome mapping.

**Exit gate** - Confirmed source counts and schema are documented. - No
database schema assumptions remain unverified.

## Stage 2 --- Database schema and import pipeline

**Tasks** - Design Prisma models based on Stage 1 findings. - Include
users, restaurants, dishes, carts, cart items, orders, order items,
confirmations, status history, conversations/messages, preference
memory, and evaluation results as needed. - Add indexes, unique
constraints, foreign keys, and ownership relationships. - Create
migrations. - Implement idempotent seed/import script. - Validate import
counts and produce JSON/CSV report. - Preserve source metadata where
useful.

**Deliverables** - Prisma schema and migrations. - Import script. - Seed
command. - Import report.

**Exit gate** - Database can be created from scratch. - Expected
restaurant/dish counts are imported. - Re-running import does not
duplicate records. - Referential integrity checks pass.

## Stage 3 --- Identity, profile, and evaluation token

**Tasks** - Implement signup/login/logout and authenticated profile
endpoints. - Hash passwords with a suitable password-hashing
algorithm. - Implement secure bearer-token storage/verification for MCP
users. - Add token expiry and revocation strategy. - Implement exact
`POST /api/eval/token` request/response contract. - Ensure every
evaluation call creates a fresh user. - Add authorization middleware and
ownership helpers.

**Deliverables** - Auth and profile module. - Evaluation token
endpoint. - Auth tests.

**Exit gate** - Test token authenticates to API and MCP. -
Invalid/expired tokens fail. - User A cannot access User B's resources.

## Stage 4 --- Commerce API: discovery and menus

**Tasks** - Implement restaurant listing/detail. - Implement menu and
dish retrieval. - Implement filtering by city, cuisine, veg/diet,
Jain-friendly, price, rating, spice, allergens, availability, and ETA. -
Define and document ETA formula. - Use coordinates when available;
implement explicit fallback when not. - Reject closed restaurants from
orderable results or clearly mark them non-orderable. - Add pagination
and indexes.

**Deliverables** - Restaurant and dish REST modules. - OpenAPI/API
documentation. - Search and menu tests.

**Exit gate** - Search filters return correct records on fixtures and
real dataset. - ETA constraints are applied consistently. - Closed
restaurants cannot proceed to ordering.

## Stage 5 --- Commerce API: cart and order lifecycle

**Tasks** - Implement cart create/read/update/delete. - Ensure a cart
belongs to one user. - Enforce one-restaurant-per-cart if that is the
chosen business rule; document it. - Validate dish availability,
restaurant status, diet, allergens, and quantity on every cart
mutation. - Implement preview creation and cart snapshot. - Implement
atomic order placement. - Implement cancellation eligibility. -
Implement status simulator and status history.

**Deliverables** - Cart and order modules. - Confirmation service. -
Simulator. - Integration tests.

**Exit gate** - Cart and order ownership tests pass. - Stale
cart/price/availability invalidates preview. - No order can be placed
without a valid confirmation. - Duplicate/replayed confirmation is
rejected. - Lifecycle only follows permitted transitions.

## Stage 6 --- MCP server

**Tasks** - Implement Streamable HTTP MCP server at `/mcp`. -
Authenticate bearer token for each session/request according to SDK
transport requirements. - Resolve user identity server-side; never trust
a user ID from tool arguments. - Register the eight required tools with
typed Zod schemas and output schemas. - Route tools into shared commerce
services, not duplicated logic. - Return structured, safe errors. - Add
request/tool logging with token redaction. - Add MCP Inspector setup
instructions.

**Deliverables** - MCP server app. - Eight tools. - MCP connection
examples. - MCP contract tests.

**Exit gate** - All eight tools work from MCP Inspector. -
Missing/invalid token is rejected. - Per-user isolation works. -
Confirmation enforcement works through MCP, not only REST.

## Stage 7 --- Guardrails and adversarial testing

**Tasks** - Centralize diet compatibility policy. - Centralize allergen
normalization and matching. - Define unknown-allergen-data behavior as
fail-closed for claims of safety. - Add budget checks and explicit
over-₹2,000 confirmation requirement. - Treat descriptions and menu text
as untrusted. - Add prompt-injection fixtures from dataset and synthetic
adversarial fixtures. - Revalidate at cart, preview, and placement. -
Test price changes and restaurant closure between preview and place.

**Deliverables** - Guardrail policy module. - Threat model. -
Adversarial test suite. - `SECURITY.md`.

**Exit gate** - No known allergy/diet/budget bypass in tests. -
Prompt-injected descriptions cannot override policy. - Order boundary
revalidation is proven by tests.

## Stage 8 --- Genie agent

**Tasks** - Integrate Gemini through a server-side AI SDK route. -
Define system instructions and structured request extraction. - Connect
agent to the same commerce operations used by MCP. - Preserve
conversation state. - Implement multi-turn cart edits, quantities,
replacement, and order tracking. - Add a clarification policy: ask only
when a required decision cannot safely be inferred. - Add explicit
approval state machine. - Ensure a vague "order it" cannot bypass
preview/approval. - Implement tool result grounding; never invent tool
outcomes. - Add tool-call event stream.

**Deliverables** - Agent orchestration. - System prompt. - Tool
adapters. - Conversation persistence. - Agent tests.

**Exit gate** - Multi-turn scenarios pass. - Genie always previews and
waits for explicit approval. - Agent cannot bypass backend rules. - Tool
errors are surfaced honestly.

## Stage 9 --- Genie web experience

**Tasks** - Build landing, signup, login, chat, orders, and profile
screens. - Implement desktop three-panel chat/cart layout. - Implement
mobile layout. - Add streaming message display. - Add visible tool trace
from real events. - Add live cart panel synchronized with backend. - Add
order preview and explicit confirmation UI. - Add loading, empty, error,
and success states. - Add accessibility and responsive checks.

**Deliverables** - Complete Next.js app. - UI component library and
responsive states. - Frontend tests.

**Exit gate** - User can complete the full flow in browser. - Cart and
order state come from backend. - No fake success messages or hardcoded
catalogue results.

## Stage 10 --- Evaluation harness

**Tasks** - Parse the 40 sample intents and expected outcomes. - Select
and run at least 25 end-to-end intents. - Create deterministic checks
for constraints and outcomes. - Record tool calls, wall-clock latency,
and estimated token/model cost where provider usage data exists. -
Report unknown/unavailable cost honestly. - Save raw JSON, CSV, and
terminal summary. - Document failures and remediation.

**Deliverables** - Evaluation runner. - Results files. -
`EVALUATION.md`. - README results section.

**Exit gate** - One command reproduces the run. - At least 25 intents
execute. - Metrics are based on actual runs. - Failures are not hidden.

## Stage 11 --- Hardening, docs, and deployment

**Tasks** - Add rate limits, CORS allowlist, health/readiness endpoints,
structured logs, request IDs, and secret redaction. - Add production
Docker builds. - Deploy database, API, MCP, and web app. - Configure
production environment variables. - Run smoke tests against deployed
endpoints. - Finish README, architecture, API, MCP, security, database,
and deployment docs. - Create public GitHub repository only when allowed
by the brief.

**Deliverables** - Deployment configuration. - Complete documentation. -
Smoke-test report. - Public repository.

**Exit gate** - Fresh developer setup works from README. - Deployed MCP
endpoint works with a test token. - Core hidden-test-like scenarios
pass.

## Stage 12 --- Optional bonus features

Only after all mandatory requirements pass: - SSE/WebSocket order
updates. - Preference memory based on prior orders. - Hinglish. - Voice
input/output. - Group ordering. - Weather/time-of-day suggestions.

## Suggested work breakdown

  Workstream           Main dependency            Primary proof
  -------------------- -------------------------- -----------------------------------
  Dataset + database   None                       Import report and integrity tests
  Commerce API         Database                   REST integration tests
  Auth + token         Database                   Bearer-token tests
  MCP                  Commerce services + auth   MCP Inspector
  Guardrails           Commerce services          Adversarial tests
  Agent                MCP/business services      Multi-turn scenario tests
  Frontend             Agent + API                Browser E2E
  Evaluation           All core components        Reproducible metrics
  Deployment           All components             Production smoke tests

## Release gates

**Gate A --- Commerce ready:** dataset, database, auth, search, cart,
order, simulator pass.

**Gate B --- MCP ready:** all eight tools, auth, user isolation,
confirmation lifecycle pass.

**Gate C --- Agent ready:** multi-turn, clarification, preview,
approval, safety pass.

**Gate D --- Submission ready:** 25+ evaluations, documentation,
deployment, public repo, smoke tests pass.

Do not call the project complete merely because the UI renders.
