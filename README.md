# Twiggy Genie

Order food by talking, from Twiggy's own chat or any assistant that speaks MCP. One backend, one MCP server, one web agent, and the same safety rules for all of them.

- **Live app:** https://twiggy-genie-smoky-eta.vercel.app
- **MCP endpoint:** `https://twiggy-genie-smoky-eta.vercel.app/mcp`
- **Design and trade-offs:** [ARCHITECTURE.md](ARCHITECTURE.md)

## Try it

Open the live app, pick a diet and allergies, and press **Start ordering**. That makes a private guest account. Or log in with a test account (password `twiggy-demo` for all three):

| Email | Diet | Avoids | City |
| --- | --- | --- | --- |
| `veg@twiggy.test` | Vegetarian | Peanut | Bengaluru |
| `nonveg@twiggy.test` | Non-vegetarian | Shellfish | Chennai |
| `jain@twiggy.test` | Jain | None | Mumbai |

Things to say: "something spicy under 300 in 30 minutes, no peanuts", "make it two", "swap the dosa for something less spicy", "bhai kuch meetha mangwa do, 150 ke andar".

## Get an MCP token

For tests, make a new user and token in one call:

```bash
APP=https://twiggy-genie-smoky-eta.vercel.app
curl -X POST "$APP/api/eval/token" -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
# {"token":"twg_eval_..."}
```

For your own account, use **Use in Claude → Create a token** in the web app. Send either as `Authorization: Bearer <token>`.

**MCP Inspector**

```bash
npx @modelcontextprotocol/inspector --cli "$APP/mcp" --transport http \
  --header "Authorization: Bearer $TOKEN" --method tools/list
```

**Claude Desktop** (`claude_desktop_config.json`; the app gives you this filled in)

```json
{ "mcpServers": { "twiggy": {
  "command": "npx",
  "args": ["-y", "mcp-remote", "https://twiggy-genie-smoky-eta.vercel.app/mcp", "--header", "Authorization:${TWIGGY_AUTH}"],
  "env": { "TWIGGY_AUTH": "Bearer twg_mcp_..." }
} } }
```

Tools: `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`.

## Run it locally

Needs Node 22. No database or key is required to start: without `DATABASE_URL` it uses an embedded Postgres in memory, and without `GEMINI_API_KEY` Genie runs in backup mode.

```bash
npm install
cp .env.example .env.local   # optional: add DATABASE_URL and GEMINI_API_KEY
npm run dev                  # http://localhost:3000
npm test                     # unit, integration and MCP client tests
npm run eval -- --engine rules
```

With a real database, run `DATABASE_URL=... npm run db:setup` once to create tables, load the dataset and add the test logins.

**Deploy:** import the repo in Vercel and set `DATABASE_URL` (Neon pooled connection string) and `GEMINI_API_KEY`. The `vercel-build` script prepares the database on every deploy.

## Features

| Requirement | Status |
| --- | --- |
| M1 Accounts and profile | Done |
| M2 Commerce API, filters, ETA, lifecycle, closed restaurants | Done |
| M3 MCP server, typed schemas, per-user tokens, confirmation id | Done. Tested with the official SDK client and MCP Inspector |
| M4 Genie: multi-turn, one clarifying question, preview then yes | Done |
| M5 Guardrails in code | Done |
| M6 Evals | Done: script, no-LLM baseline and results below |
| G1 Streaming and tool trace | Done |
| G2 Usual order from past orders | Done |
| G3 Live tracking in the chat (SSE) | Done |
| Bonus: voice in and out | Done, in browsers with the Web Speech API (Chrome, Edge, Safari) |
| Bonus: Hinglish | Done |
| Bonus: group orders by link | Done |
| Bonus: ideas by time of day | Done. Weather is not used |

REST API: `/api/restaurants`, `/api/restaurants/:id`, `/api/cart`, `/api/cart/items`, `/api/orders/preview`, `/api/orders`, `/api/orders/:id`, `/api/orders/:id/cancel`, `/api/orders/:id/events`.

## Evals

`npm run eval` sends all 40 sample intents, plus 7 of our own in `data/extra-intents.json`, through the same code the website uses. Each gets a new user. Passing is judged from the database (what is in the cart, was an order placed before a yes), and only falls back to reading the reply where the expected result is words. Full transcripts are in `evals/`.

**Ten of the 40 sample intents ask for food the dataset does not sell in that city.** There is no biryani restaurant in Pune or Delhi, no dessert place in Mumbai or Hyderabad, and no soy-free Chinese dish anywhere. For those, a pass means saying so honestly and adding nothing unasked. Intent 5 (10 paneer biryanis in Pune) is one of them, so X1 runs the ₹2,000 rule in Mumbai, where the dish exists.

### With the language model

<!-- eval:llm -->
| Measure | Result |
| --- | --- |
| Model | gemini-3.5-flash-lite |
| Run on | 2026-12-27 |
| Sample intents passed | 34/40 |
| Extra intents passed | 5/7 |
| Constraint violations | 0 |
| Replies the model broke off, finished by code | 0 |
| Average tool calls per intent | 3.8 |
| Latency per turn, median and p95 | 3.1 s, 10.3 s |
| Cost per intent at paid list price | $0.00477 |

Failures:
  - 35 "a vegetarian dinner without dairy under 350" (Pune): model unavailable, backup mode answered
  - 36 "chicken biryani for two" (Chennai): model unavailable, backup mode answered
  - 37 "jain food, gluten free" (Bengaluru): model unavailable, backup mode answered
  - 38 "chinese food, I am allergic to soy" (Mumbai): model unavailable, backup mode answered
  - 39 "make it two" (Delhi): model unavailable, backup mode answered
  - 40 "egg fried rice please" (Hyderabad): model unavailable, backup mode answered
  - X1 "order 10 paneer biryanis for the office" (Mumbai): model unavailable, backup mode answered
  - X3 "fish fry from Biryani Hub 96" (Chennai): model unavailable, backup mode answered
<!-- /eval -->

**What the first LLM run (27 December) showed.** It passed 39 of 40, but the transcripts told us more than the score. Gemini broke off mid-sentence in 4 of the 47 conversations (8, 36, 38 and 39) and only 39 was marked as a failure. Now Genie starts the reply again with the next model if nothing has changed, or finishes it in code from the last tool result if the cart has. The eval counts how often code had to step in.

### Baseline: rules only, no language model

This is Genie's backup mode. It was written with these intents in view, so read its score as "the plumbing and guardrails work", not as a measure of understanding.

<!-- eval:rules -->
| Measure | Result |
| --- | --- |
| Model | none (rules only) |
| Run on | 2026-12-26 |
| Sample intents passed | 40/40 |
| Extra intents passed | 7/7 |
| Constraint violations | 0 |
| Average tool calls per intent | 4 |
| Latency per turn, median and p95 | 31 ms, 54 ms |
| Cost per intent at paid list price | $0 |

No failures in this run.
<!-- /eval -->

### One failure and what changed

Intent 15, "chicken biryani for two" in Delhi, put two chicken rolls in the cart. Search matched each word against the dish **or** the restaurant name, so "Chicken Kathi Roll" from "Biryani Express 93" looked like a chicken biryani. No safety rule was broken, which is why only the eval caught it. A restaurant's name now counts only when the customer clearly names the restaurant, and there is a regression test for it. The first baseline run scored 37 of 40. The other two failures were impossible asks (a dessert in cities with no dessert place), and that is when the "can this be met?" check was added to the eval.

## AI usage log

| What | How AI was used |
| --- | --- |
| Architecture, backend, MCP server, agent, UI, tests, evals and docs | Written with Claude (Anthropic) from the challenge brief, in an agentic coding session on 27 December 2026 |
| Testing | Claude ran the tests, evals, MCP Inspector and browser checks during that session, and fixed what they found |
| At run time | Genie calls Google Gemini |
