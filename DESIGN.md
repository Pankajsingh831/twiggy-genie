# Twiggy + Genie --- Product and UX Design Specification

## 1. Design principles

1.  **Conversation first:** natural language is the primary interaction.
2.  **Commerce clarity:** users always understand what is in the cart
    and what they will pay.
3.  **Trust before action:** no purchase without a visible preview and
    explicit approval.
4.  **Safety is visible:** communicate relevant dietary/allergen
    uncertainty without making unsupported guarantees.
5.  **Grounded UI:** restaurant, dish, price, ETA, and order status must
    come from backend responses.
6.  **Responsive by default:** desktop, tablet, and mobile are
    first-class.
7.  **Accessible:** keyboard operation, semantic labels, focus states,
    readable contrast, and reduced-motion support.

## 2. Brand direction

**Personality:** helpful, warm, clear, dependable, and efficient. Avoid
overly playful language when communicating allergies, prices, or order
status.

**Suggested palette** - Warm canvas: `#FFF9F1` - Surface: `#FFFFFF` -
Primary charcoal: `#20251F` - Twiggy green: `#23845B` - Soft green:
`#E8F4ED` - Food accent orange: `#F28C45` - Muted text: `#68736B` -
Warning: `#A85B13` - Error: `#B42318` - Border: `#E7EAE5`

Use design tokens rather than scattering raw color values. Verify
contrast before finalizing.

**Typography** - Use a modern, legible sans-serif. - Clear hierarchy:
page title, section title, body, metadata. - Prices and quantities
should use tabular numerals where possible.

## 3. Information architecture

Primary navigation: - Genie / Chat - Orders - Profile - Settings
(optional) - New conversation

Authentication: - Signup - Login

## 4. Desktop chat layout

Use a three-column shell.

### Left navigation rail (approximately 240--280 px)

-   Twiggy/Genie brand.
-   New chat action.
-   Recent conversations.
-   Orders link.
-   Profile link.
-   Account menu.

### Main conversation (flexible center column)

-   Conversation title/context.
-   Message timeline.
-   Assistant streaming response.
-   Tool activity trace.
-   Suggested prompts for first-time users.
-   Composer pinned to bottom.
-   Clear disabled/loading states while a turn is being submitted.

### Right cart panel (approximately 300--360 px)

-   Current restaurant.
-   Cart items.
-   Quantity increment/decrement.
-   Remove item.
-   Item price and line total.
-   Subtotal, delivery fee, total.
-   ETA.
-   View/preview order action.
-   Empty-cart state.

The cart panel must reflect server state, not only optimistic local
state. Re-fetch or reconcile after tool operations.

## 5. Mobile layout

-   Chat is the default full-screen experience.
-   Navigation becomes a drawer or bottom navigation.
-   Cart opens in a dedicated sheet/drawer.
-   Composer remains accessible above the mobile keyboard.
-   Tool traces are collapsible but readable.
-   Avoid a persistent three-column layout on narrow screens.
-   Ensure confirmation actions are not hidden below the fold.

## 6. Core screens

### Landing

Purpose: explain conversational ordering and get the user into Genie.
Components: - Brand and concise value proposition. - Primary CTA: "Start
ordering". - Example prompts. - Explanation: search, cart preview, user
confirmation. - No fake claims about live delivery or restaurant
coverage.

### Signup

Fields: - Name. - Email. - Password. - City. - Delivery address. - Diet:
veg, nonveg, Jain, eggetarian. - Allergens (multi-value). - Default
budget. Validation: - Required fields and sensible limits. - Explain
that profile preferences are used as ordering constraints. - Do not
imply that incomplete catalogue allergen data guarantees safety.

### Login

-   Email and password.
-   Inline validation.
-   Safe generic authentication errors.
-   Link to signup.

### Genie chat

Message types: - User message. - Assistant message. - Tool activity
event. - Structured restaurant/dish result. - Cart update summary. -
Order preview. - Order placed confirmation. - Order status update. -
Error/retry state.

Composer: - Text input. - Send action. - Optional prompt suggestions. -
Enter-to-send with accessible alternative.

### Tool trace

Each actual event may show: - Tool name. - Short human-readable
purpose. - Running/success/error state. - Safe input summary. - Result
summary. Do not show bearer tokens, secrets, internal stack traces, or
unnecessary personal data. Trace events must be driven by real execution
events.

### Cart panel

-   Restaurant header.
-   Dish rows.
-   Quantity controls.
-   Remove action.
-   Price breakdown.
-   ETA.
-   Warnings when applicable.
-   Empty and unavailable states.

### Order preview

Show before approval: - Restaurant name. - Items, quantity, and line
price. - Subtotal. - Delivery fee and any other charges. - Final
total. - ETA. - Delivery address. - Relevant warnings or changed-price
notice. Actions: - "Confirm order" (explicit purchase action). - "Edit
cart". - "Cancel".

The confirm button should be disabled if preview is invalid, expired, or
stale. On any cart change, obtain a fresh preview.

### Orders

-   Current and past orders.
-   Status badge and timeline.
-   Item summary.
-   Total.
-   Estimated delivery.
-   Track details.
-   Cancel only when backend says cancellation is permitted.

### Profile

-   Personal details.
-   City/address.
-   Diet.
-   Allergens.
-   Default budget.
-   Save and success/error feedback.

## 7. Interaction rules

-   Never optimistically display "Order placed" before the backend
    confirms success.
-   After add/update/remove, refresh cart from server.
-   If a dish becomes unavailable, explain and offer alternatives; do
    not silently substitute.
-   If an allergen field is unknown, do not label the dish
    "allergen-free".
-   For a request with multiple valid interpretations, ask one concise
    question.
-   Do not ask the user to repeat profile information already available.
-   A natural-language "yes" counts only when it clearly approves the
    current, unexpired preview. If the cart or preview changed, request
    approval again.
-   If total exceeds ₹2,000, obtain the required additional explicit
    approval and enforce it server-side.
-   Cancellation must reflect actual backend eligibility.

## 8. Design system components

Build reusable components: - `AppShell` - `Sidebar` -
`ConversationList` - `ChatTimeline` - `ChatMessage` - `ChatComposer` -
`ToolTrace` - `RestaurantResult` - `DishResult` - `CartPanel` -
`CartItem` - `PriceBreakdown` - `OrderPreview` - `OrderStatusTimeline` -
`DietBadge` - `AllergenWarning` - `EmptyState` - `ErrorState` -
`LoadingSkeleton` - `ConfirmDialog` - `ProfileForm`

## 9. Accessibility and responsive QA

-   All controls have labels and keyboard focus.
-   Dialogs trap focus and return focus when closed.
-   Status changes are announced appropriately.
-   Do not rely on color alone for status.
-   Respect reduced motion.
-   Test at mobile, tablet, and desktop widths.
-   Test long restaurant names, large carts, empty states, and API
    failures.
-   Check contrast for text and controls.

## 10. Visual quality bar

The UI should feel like a focused, premium food-ordering assistant
rather than a generic admin dashboard. Prioritize calm spacing, clear
price hierarchy, high-quality typography, and a persistent sense of user
control. Avoid decorative complexity that obscures the order details.
