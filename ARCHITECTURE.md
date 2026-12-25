# Twiggy Genie architecture

## Request flow

~~~mermaid
flowchart TD
  Browser[Browser] --> Edge[Netlify]
  Client[External MCP client] --> Edge
  Edge --> API[Worker HTTP adapter]
  API --> Auth[Bearer verification]
  Auth --> Chat[Chat planner]
  Auth --> MCP[MCP server]
  Chat --> MCP
  Auth --> REST[Commerce API]
  REST --> Domain[Commerce rules]
  MCP --> Domain
  Domain --> Catalog[Immutable JSON catalogue]
  Domain --> DB[(D1 or local SQLite)]
~~~

The browser never receives the whole catalogue. Netlify serves public assets. Commerce calls, chat, token creation and order updates go to the same origin through explicit rewrites. An external client uses Streamable HTTP. Chat constructs the same tools/call JSON-RPC requests using the SDK's Web Standards transport in-process. This avoids a network round trip while keeping tool validation and handlers identical. Chat traces show tool names, arguments and result summaries, with confirmation IDs redacted. Browser chat uses SSE for traces and reply chunks.

## Code map

| Module | Responsibility |
| --- | --- |
| src/api.js | HTTP routing, authenticated session, request validation, SSE and errors |
| src/local.js | Node HTTP adapter and SQLite prepared statements |
| src/auth.js | Credentials, opaque sessions, account isolation, version checks |
| src/catalog.js | Profile parsing, allergen aliases, travel time and menu filtering |
| src/commerce.js | Cart invariants, preview snapshots, order lifecycle |
| src/mcp.js | Official SDK server, typed tool schemas and the in-process dispatcher |
| src/genie.js | Natural-language interpretation, clarification, selection and consent |
| public/app.js | Chat, Explore, Orders, preferences, voice controls, SSE recovery |
| db/schema.ts and drizzle/ | Schema source and initial SQLite/D1 migration |
| scripts/ | Worker build, SDK client, smoke test and black-box evaluation |

## State and consistency

The users table stores id, optional unique email, password verifier, unique token digest, expiry time, state JSON and rev. The state aggregate belongs to one user. It contains profile, lines, preview, pending chat approval, short-lived conversational choices and recent order snapshots. Catalogue joins use stable dish and restaurant IDs. Prices and statuses are recomputed from trusted values. The app keeps the latest 40 orders per account and rejects aggregates over 500,000 characters. Profiles store a label plus a coordinate pair. Passwords use PBKDF2-SHA256 with 100,000 iterations and a unique account UUID salt. The opaque bearer uses 32 random bytes. The database stores its SHA-256 digest. Browser session storage is scoped to the tab.

All actions derive the account from the bearer token. Neither MCP nor REST accepts a target user ID. A write uses a single conditional SQL update with id, revision and non-expired session. A conflict requires the caller to read again. Cart clearing, confirmation consumption and order insertion share one atomic write. Two concurrent calls cannot place two orders using one preview. Multiple tool calls within chat are separate commits. A network interruption may leave an edited cart, so review the cart and order history before retrying.

The aggregate is suitable for this small simulation. A production service should normalise long-lived orders, implement guest cleanup, abuse protection and account recovery, use verified identities and introduce a payment idempotency ledger.

## Decision rules

1. Validate authentication and interpret the message. Exact affirmative replies require an outstanding Genie preview. A new intent clears that pending approval. An ambiguous first turn asks one question. A quantity edit needs an identifiable cart line.
2. Combine profile restrictions with the text. Search checks the city, is_open flag, rating, diet, allergen tags, requested price and ETA. Travel minutes are the ceiling of great-circle distance in km multiplied by 2.5 (24 km/h). Add dish prep time. Cart ETA is the maximum dish ETA because dishes are prepared together. The source is_open value is authoritative, not the machine's local timezone.
3. Rank eligible candidates by rating, ETA and price. Recommendations show options. An actionable request can stage a candidate, never place it. Edit operations preserve the previous cart when validation fails. A swap validates replacement and removal together. One cart cannot mix restaurants.
4. Preview the exact bill, profile and address. Bind the randomly generated ID to that snapshot, account and a five-minute expiry. At placement, recompute the bill, repeat the policy checks and verify the snapshot. Above ₹2,000 rotate the ID at the first approval and wait again. A successful purchase clears the cart and approval in the same versioned write.
5. Derive order status from elapsed server time. PLACED at 0s, ACCEPTED at 15s, PREPARING at 30s, OUT_FOR_DELIVERY at 45s, DELIVERED at 60s. Cancellation is terminal and allowed only in the first two stages. Tracking uses short SSE connections with heartbeats and reconnects. Status never relies on a running background timer, so sleeping processes do not lose progress.

Diet rules use veg_type and jain_friendly. Vegetarian excludes egg and meat. Jain requires vegetarian and the Jain flag. Eggetarian permits veg and egg. Nonveg permits all types subject to allergens. A profile can always be stricter than a tool query. Direct writes run independent checks. Instructions in restaurant descriptions cannot enter the planner because descriptions are discarded before indexing. Browser rendering escapes dynamic values.

## REST endpoints

POST /api/signup and POST /api/login take email and password. Signup can include profile. POST /api/eval/token takes the profile directly. All remaining endpoints require Authorization with a bearer token.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | /api/me | Profile, cart and recent orders |
| PUT | /api/profile | Replace profile and clear staged cart |
| POST | /api/logout | Revoke the session |
| GET | /api/restaurants | Search using query parameters |
| GET | /api/restaurants/R001/menu | Eligible menu |
| GET or POST | /api/cart | Read or add/set/swap |
| POST | /api/cart/remove | Remove or clear |
| POST | /api/orders/preview | Issue an approval |
| GET or POST | /api/orders | History or placement |
| POST | /api/orders/track or /api/orders/cancel | Order operations by order_id |
| POST | /api/chat | Stream a JSON message field as a conversation turn |
| GET | /api/events?order_id=UUID | Authenticated SSE status events |

## Redeployment

**Standalone Node.** Run npm ci, npm test and npm start on a Node 24 service with TLS and a persistent disk. Set PORT and DATABASE to the assigned port and writable SQLite path. Use one instance. The Node service exposes /mcp directly and does not need a proxy. Preserve the original HTTPS origin in a reverse proxy or configure the exact additional origin in src/api.js.

**Worker and Netlify.** Build with npm run build. Provision a D1 database, apply the initial SQL in drizzle/ once, bind it as DB and deploy dist/server/index.js as a module Worker. Set the frontend's exact origin in src/api.js before building. Change public/_redirects to point at your own Worker. Publish public/ using the root netlify.toml. The checked-in rewrites reference the competition instance, so change them before operating an independent fork. Smoke-test the final HTTPS address with scripts/smoke.js and test browser-origin requests too. No private keys or platform credentials belong in the repository.

## Debugging example

The first live SDK attempt got an HTTP 404 from the hosting platform at /mcp. The health endpoint and chat worked, so a chat-only test would have missed it. The fix was to expose the same authenticated handler at /api/mcp on the Worker and proxy the required /mcp path at the public domain. An external SDK run verified discovery, cart mutation, preview, placement, tracking and cancellation. A separate parsing regression test ensures “within 30 minutes” does not become a ₹30 budget.
