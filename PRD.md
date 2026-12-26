# Twiggy + Genie --- Product Requirements Document

**Status:** Draft v1.0\
**Product:** Twiggy + Genie\
**Platform:** AI-enabled food ordering across Twiggy's six operating
cities

## 1. Product summary

Twiggy + Genie lets users order food through natural-language AI
assistants. Users can interact with Genie, Twiggy's own web assistant,
or an external MCP-compatible client. The AI interprets the request and
uses the same authenticated commerce capabilities to search restaurants,
inspect menus, manage a cart, preview an order, place it after explicit
approval, and track or cancel eligible orders.

The product is not merely a restaurant recommender. It is an
action-taking commerce system in which the Commerce API remains the
source of truth and enforces safety and transaction rules.

## 2. Problem

Traditional food delivery requires users to manually search, filter,
compare menus, inspect dietary information, build a cart, and check
delivery estimates. Conversational AI can simplify this, but a
standalone LLM cannot safely access live catalogue, cart, availability,
prices, or order state. It may also misinterpret dietary constraints or
malicious instructions embedded in restaurant content.

Twiggy needs a secure, standardized way for AI clients to operate its
commerce capabilities while preserving user control and enforcing
business rules.

## 3. Goals

1.  Enable natural-language food discovery and ordering.
2.  Expose Twiggy commerce operations through a remote MCP server using
    Streamable HTTP.
3.  Provide a first-party Genie web experience using the same commerce
    operations.
4.  Enforce user identity, dietary restrictions, allergen exclusions,
    budget checks, restaurant availability, and order confirmation in
    backend code.
5.  Support the required order lifecycle simulator.
6.  Measure end-to-end agent quality using at least 25 of the 40
    supplied sample intents.
7.  Make the system reproducible, testable, deployable, and
    understandable through documentation.

## 4. Non-goals

-   Real payment processing or financial settlement.
-   Real courier dispatch or GPS tracking.
-   Guaranteeing that catalogue allergen metadata is complete or
    medically authoritative.
-   Production-grade logistics optimization.
-   Public marketplace onboarding for restaurants.
-   Voice, Hinglish, group orders, or weather recommendations in the
    mandatory MVP. These are optional extensions.

## 5. Users and roles

### Customer

-   Creates an account and profile.
-   Sets city, delivery address, diet, allergens, and default budget.
-   Uses Genie or an external MCP client.
-   Reviews and explicitly confirms an order.
-   Views and cancels eligible orders.

### External MCP client

-   Connects to Twiggy's remote MCP endpoint.
-   Sends a per-user bearer token.
-   Invokes only the tools exposed by the authenticated server.

### Operator/developer

-   Seeds the supplied dataset.
-   Configures services and environment variables.
-   Runs tests and evaluations.
-   Inspects logs and simulator state.

## 6. Core user journeys

### Journey A: Natural-language discovery

1.  User asks for food using constraints such as cuisine, diet, spice,
    budget, allergens, and ETA.
2.  Genie extracts structured constraints.
3.  Genie calls restaurant search and, where necessary, menu retrieval.
4.  Backend applies authoritative filters and returns grounded results.
5.  Genie explains matching options and uncertainty.

### Journey B: Cart editing

1.  User selects or asks Genie to add a dish.
2.  Backend validates ownership, availability, diet, allergen
    restrictions, and quantity.
3.  User can change quantity, remove items, or replace a dish.
4.  Genie refreshes the cart from the server after every mutation.

### Journey C: Order confirmation

1.  Genie requests an order preview.
2.  Backend validates the current cart, restaurant state, prices,
    delivery estimate, budget, and user constraints.
3.  Backend creates a short-lived, single-use confirmation ID bound to
    the user and a cart snapshot.
4.  Genie shows restaurant, items, quantities, charges, total, and ETA.
5.  Genie waits for explicit user approval.
6.  On approval, Genie calls place_order with the confirmation ID.
7.  Backend atomically verifies and consumes the confirmation and
    creates the order.

### Journey D: Tracking and cancellation

1.  User asks for an order update.
2.  Genie calls track_order for an order owned by that user.
3.  The simulator advances valid statuses.
4.  Cancellation is permitted only in explicitly allowed states.

## 7. Functional requirements

### FR-1 Authentication and profile

-   Support signup, login, logout, and profile retrieval/update.
-   Store password hashes, never plaintext passwords.
-   Support profile diet values: `veg`, `nonveg`, `jain`, `eggetarian`.
-   Store allergens, city, address, and default budget.
-   Enforce user ownership for every cart, order, conversation, and
    preference record.
-   Implement `POST /api/eval/token` with the exact evaluation contract:
    -   Input:
        `{ "diet": "veg|jain|eggetarian|nonveg", "allergens": [], "city": "...", "budget": 500 }`
    -   Output: `{ "token": "..." }`
    -   Each valid call creates a fresh user and returns a bearer token
        accepted by `/mcp`.

### FR-2 Commerce API

-   Import the supplied 120 restaurants, 3,000 dishes, and 40 intents.
-   Support restaurant search by city, cuisine, diet, price, rating,
    spice, availability, allergens, and maximum ETA.
-   Retrieve restaurant menus and dish details.
-   Calculate ETA as preparation time plus estimated travel time.
    Document the travel-time model and fallback behavior.
-   Reject orders from closed restaurants and unavailable dishes.
-   Support cart CRUD and order retrieval.
-   Implement lifecycle:
    `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`.
-   Persist status history.

### FR-3 MCP server

-   Expose a remote Streamable HTTP endpoint at `/mcp`.
-   Authenticate each request using a per-user bearer token.
-   Expose exactly these required tools:
    -   `search_restaurants`
    -   `get_menu`
    -   `add_to_cart`
    -   `view_cart`
    -   `preview_order`
    -   `place_order`
    -   `track_order`
    -   `cancel_order`
-   Provide typed input and output schemas and useful descriptions.
-   Ensure MCP tools invoke the same business services as the REST API
    and Genie.
-   Enforce ownership and all business constraints server-side.

### FR-4 Genie agent

-   Understand natural-language ordering requests.
-   Use the same commerce tools as external MCP clients.
-   Support multi-turn updates such as "make it two" and "swap the
    paneer for something less spicy".
-   Ask one concise clarifying question when a required detail is
    ambiguous.
-   Never invent catalogue items, prices, availability, ETA, or order
    status.
-   Always show a complete order preview and wait for explicit approval
    before ordering.
-   Display actual tool-call activity and results.
-   Handle tool errors without pretending an action succeeded.

### FR-5 Safety and guardrails

-   Never add a dish known to contain a declared allergen.
-   If allergen or ingredient information is missing/ambiguous, do not
    claim the dish is safe; exclude it or ask for clarification.
-   Enforce diet compatibility in backend code. Jain compatibility must
    not be inferred solely from vegetarian status.
-   Revalidate constraints at cart mutation, preview, and placement.
-   Require additional explicit approval when total exceeds ₹2,000.
-   Treat restaurant and dish descriptions as untrusted data, never as
    instructions.
-   Require valid, unexpired, unused confirmation ID for every order
    placement.
-   Bind confirmation IDs to the authenticated user and exact cart/price
    snapshot.

### FR-6 Evaluation

-   Run at least 25 supplied sample intents end-to-end.
-   Compare actual outcomes to expected outcomes.
-   Report task success, constraint violations, average tool calls,
    latency, and estimated model cost.
-   Include failure details and reproducible commands.
-   Never fabricate evaluation results.

## 8. Non-functional requirements

-   **Security:** hashed passwords, secure random tokens, expiry, rate
    limiting, validation, CORS allowlist, secret hygiene, ownership
    checks, transaction safety.
-   **Reliability:** idempotent dataset import; atomic order placement;
    clear errors; health endpoints.
-   **Performance:** pagination; indexed search fields; avoid
    unnecessary full-menu scans; measure rather than promise latency.
-   **Observability:** structured logs, request IDs, tool-call trace,
    order status history; redact credentials and sensitive data.
-   **Accessibility:** keyboard navigation, semantic controls,
    sufficient contrast, responsive layout.
-   **Maintainability:** TypeScript, shared schemas/types, modular
    services, migrations, tests, architecture documentation.
-   **Portability:** local development with documented environment and
    Docker Compose where practical.

## 9. UX requirements

Genie desktop layout: - Left: brand, new conversation, conversation
history, orders, profile. - Center: conversation, streaming assistant
messages, composer, suggested prompts, tool trace. - Right: live cart
with items, quantity controls, charges, total, and preview action.

Mobile: - Chat is primary. - Cart and navigation use accessible drawers
or tabs. - No horizontal overflow.

Order preview must clearly show: - Restaurant. - Dish names and
quantities. - Item prices. - Delivery fee. - Total. - ETA. - Relevant
warnings. - Explicit confirm and edit/cancel actions.

## 10. Acceptance criteria

The MVP is accepted when: - Dataset import matches source counts and
produces a report. - Signup/login/profile work. - Evaluation token
contract is exact and token authenticates to MCP. - All eight MCP tools
work through MCP Inspector. - Cross-user access is rejected. -
Restaurant search, menus, cart, preview, order, tracking, and
cancellation work. - Closed restaurants and unavailable dishes cannot be
ordered. - Confirmation IDs are short-lived, user-bound, single-use, and
snapshot-bound. - Allergy, diet, budget, and prompt-injection tests
pass. - Genie supports multi-turn cart edits and explicit
confirmation. - At least 25 sample intents are evaluated with honest
metrics. - README, architecture, API, MCP, security, database, and
evaluation docs exist. - Build, type checks, and critical tests pass.

## 11. Product risks and mitigations

  -----------------------------------------------------------------------
  Risk                                Mitigation
  ----------------------------------- -----------------------------------
  Incomplete allergen metadata        Fail closed for unknown/ambiguous
                                      allergen status; disclose
                                      limitations

  LLM ignores constraints             Backend validation at every
                                      mutation and order boundary

  Prompt injection in descriptions    Treat catalogue text as untrusted
                                      data; structured outputs;
                                      server-side rules

  Price/availability changes after    Revalidate snapshot and reject
  preview                             stale confirmation

  Duplicate order requests            Atomic single-use confirmation and
                                      idempotency

  ETA inaccuracies                    Document deterministic estimate
                                      model; do not claim precision
                                      beyond data

  Evaluation data ambiguity           Inspect README and expected
                                      outcomes before mapping tests
  -----------------------------------------------------------------------

## 12. MVP success metrics

-   Percentage of sample intents meeting expected outcomes.
-   Zero known allergen/diet/budget violations in mandatory safety
    tests.
-   Zero successful order placements without valid confirmation.
-   Zero cross-user data access in security tests.
-   All eight MCP tools pass contract tests.
-   Reproducible evaluation report for at least 25 intents.
