# Architecture

```mermaid
flowchart LR
  subgraph Clients
    A[Claude Desktop, Cursor, Inspector]
    W[Genie web app]
    F[Friends with a group link]
  end
  subgraph "Next.js on Vercel (Singapore)"
    M["/mcp: Streamable HTTP, bearer token"]
    C["/api/chat: Genie agent"]
    R["/api/*: Commerce API"]
    G["Gate: is this a yes? which limits were stated?"]
    T["MCP server: 8 tools"]
    S["Services: catalog, cart, orders"]
    P["Policy: diet, allergens, clean text"]
  end
  L[Gemini]
  D[(Postgres on Neon)]
  A --> M --> T
  W --> C --> G --> T
  C <--> L
  W --> R
  F --> R
  R --> S
  T --> S
  S --> P
  S --> D
```

Genie is a normal MCP client. It connects to the same server object that `/mcp` serves, through the SDK's in-memory transport, so there is one set of tools and no network hop.

## Where each rule lives

| Rule | Enforced in | Holds for |
| --- | --- | --- |
| Allergens and diet | `lib/policy.ts` `checkDish`, called when adding, previewing and placing | Everyone, including friends in a group order |
| Confirmation id | `lib/cart.ts` `placeOrder`, the only code that inserts an order | Everyone |
| Ask again above ₹2,000 or the usual budget | `placeOrder` swaps the first id for a second one | Everyone |
| Spending limit said in chat | Stored on the cart, checked on every change | Everyone who passes `max_total`; Genie adds it in code |
| A yes must be the customer's, after the preview | `lib/agent/session.ts` | Genie |
| Closed restaurants, delivery city | `lib/cart.ts` | Everyone |
| Injected restaurant text | `cleanDescription` removes it before any model sees it | Everyone |

An allergen is matched by the dish's tags **and** by its name, so a dish called "Peanut Chikki" is blocked even if someone forgot the tag. No tool accepts a user id or an address, so a prompt cannot change either.

## Why the confirmation id lives in code

A prompt that says "always confirm" is a request. Text from a user, a restaurant or a confused model can outweigh it. An order row can only be created by spending a `confirmations` row that is:

- random, and tied to one user and one version of one cart
- valid for 10 minutes and spent inside the same transaction, with row locks, so double clicks and retries make one order
- cancelled by any cart change, price change, closure or profile change

Limit: over MCP the server cannot see the person. It can prove a preview happened, not that somebody read it. Genie can go further, because it sees the chat: `place_order` is refused unless the preview was shown in an earlier turn and this message is a plain yes. For other assistants, the tool descriptions and the `destructiveHint` ask the client to check with the user. MCP elicitation would close the gap for clients that support it, but it needs a stateful connection.

## Ask or act

1. **Code decides the clear cases** (`lib/agent/understand.ts`). "Something nice", or "make it two" with an empty cart, cannot be acted on. The model gets no tools for that turn, so all it can do is ask. This happens at most once in a row, so nobody is interrogated.
2. **The model decides the rest**, with a simple rule: a dish, cuisine, taste, price or time is enough to act. Acting is cheap, because the result is a preview, not an order.

## Data model

- `users` profile, address, diet, allergens, usual budget
- `auth_tokens` SHA-256 of each token, kind (session, mcp, eval), expiry
- `restaurants`, `dishes` seeded from the dataset with their original ids
- `carts` one active per user (unique partial index), with a version, a spending limit, extra allergens and a group code
- `cart_items` keyed by cart, dish and who added it
- `confirmations` id, user, cart, version, total, step, expiry, used time
- `orders`, `order_events` a snapshot of what was bought, and when each stage was due
- `conversations` messages and the small state the gate needs
- `rate_events` limits on logins, chat and sign-ups

## Trade-offs

- **Simulator without a worker.** Serverless functions have no background process. An order's stage is worked out from elapsed time and saved whenever someone looks, with the time it was due. Kitchen and road time run 10 times faster than life; the cancellation window (75 seconds) does not.
- **`is_open` decides, not `open_hours`.** The dataset README makes the flag the rule. Enforcing hours as well would close nearly every restaurant overnight in India and make tests depend on the clock. Hours are shown, not enforced.
- **Prices are all-inclusive.** The dataset has no fees, so "under 300" means exactly that.
- **ETA** is straight-line distance × 1.3 at 25 km/h, plus preparation. A cart takes its slowest dish. Addresses use a fixed list of areas instead of a geocoder.
- **Stateless MCP.** Any instance can answer any request, which suits serverless. It means no server-sent notifications and no elicitation.
- **Bearer tokens, not OAuth.** The contract asks for them. Clients that only accept OAuth need a bridge such as `mcp-remote`.
- **Descriptions are filtered, not labelled.** Some honest sentences could be lost. That is cheaper than one attack getting through.
- **Models are given 12 seconds of silence, not more.** On the first live run Gemini 3.8 Flash accepted a request and sent nothing for 50 seconds, and the browser dropped the chat. Genie now starts with the faster Flash-Lite, moves on when a model goes quiet, and sends a keep-alive every 4 seconds.
- **Backup mode.** If every model fails before the cart changes, a rules-only planner answers. If one fails after, code finishes the reply from the last tool result (the bill, or the order number), because running a second planner could repeat the change.
- **`/api/eval/token` is public** because the tests need it. It is rate limited, and each token only opens its own empty account.

## Next

Server-side elicitation for the second confirmation, OAuth for one-click connection, real geocoding, and embedding search for vague tastes.
