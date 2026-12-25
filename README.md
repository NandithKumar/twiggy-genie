# Twiggy Genie

[Open the live app](https://twiggy-genie-nk.netlify.app) · [Architecture](ARCHITECTURE.md) · [Evaluation data](eval-results.json)

Twiggy Genie lets a diner order from a simulated catalogue of **120 restaurants and 3,000 dishes across six Indian cities**. Chat and external MCP clients use the same commerce operations. No charges or real deliveries are possible. The demo uses a deterministic natural-language planner and the official MCP TypeScript SDK. It requires no model key.

## Try it in one minute

1. Start as a guest in Bengaluru. Click **Edit** in Preferences, select peanut, keep the vegetarian profile and ₹500 budget, then save.
2. Send **Order something spicy under ₹300 that arrives in 30 minutes, no peanuts, I am vegetarian**. Expand the tool entries. Check the price, ETA, dietary label and allergens in the cart.
3. Reply **yes** only if the preview looks right. Open Orders. Each stage lasts 15 seconds and cancellation is available for the first 30 seconds. After checkout, try **my usual**.
4. For an edit demonstration, start with an empty cart and a ₹3,000 budget. Try **spicy paneer**, **make it two**, then **swap the paneer for something less spicy**. Each change needs fresh approval.
5. For a high-value example, set the budget to ₹15,000 and send **mujhe 10 paneer chahiye**. The first “haan” requests a second confirmation. Only the second affirmative places it.

Voice input is optional in supported browsers. Dictation fills the composer for review. Use the speaker control for read-aloud replies. Recognition depends on browser support and microphone permissions. The simulated catalogue only contains the seven listed allergen tags. It cannot certify actual ingredients or cross-contact.

### Accounts

The Sign in dialog includes account creation. Use demo credentials and a fictional address. Accounts save a profile and order history. Guest sessions are independent and expire after 24 hours. Signing up copies current preferences, not guest orders. Login rotates the bearer token, which is valid for seven days. Updating the profile clears the cart. Unless coordinates are specified, the delivery label uses the selected city's centre.

## MCP contract

**Streamable HTTP:** https://twiggy-genie-nk.netlify.app/mcp

Use a fresh test user. The endpoint accepts a direct profile JSON object, not an email or password.

~~~sh
BASE=https://twiggy-genie-nk.netlify.app
curl -sS "$BASE/api/eval/token" -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
~~~

The result is a JSON object with a token field. Set **Authorization** to **Bearer** followed by a space and that token in MCP Inspector, Cursor or another client supporting custom headers. Never put tokens in a public repository. For a complete test with automatic token creation, run the following from the repo after npm ci.

~~~sh
node scripts/smoke.js https://twiggy-genie-nk.netlify.app
~~~

The script uses the official SDK client. It negotiates MCP, lists typed tools, searches, checks R001, adds D0001, previews ₹343, places a simulated order, tracks and cancels it. The transport is stateless. Send JSON by POST with Accept set to application/json, text/event-stream. Unauthenticated requests are rejected. The separate SSE order stream is at /api/events.

| Tool | Example arguments |
| --- | --- |
| search_restaurants | {"cuisine":"South Indian","veg":true,"max_price":400,"min_rating":4,"max_eta_minutes":40} |
| get_menu | {"restaurant_id":"R001"} |
| add_to_cart | {"dish_id":"D0001","quantity":1} |
| view_cart | {} |
| remove_from_cart | {"dish_id":"D0001"} or {"clear":true} |
| preview_order | {} |
| place_order | {"confirmation_id":"UUID returned by preview_order"} |
| track_order | {"order_id":"UUID returned by place_order"} |
| cancel_order | {"order_id":"UUID returned by place_order"} |

Search also accepts query, restaurant_id, diet, jain_friendly, min_price, min_spice, max_spice, exclude_allergens, include_closed, limit and per_restaurant. Search defaults to three matching dishes per restaurant. The menu returns all eligible dishes at one location. The profile always constrains results. Set mode to set on add_to_cart to change a quantity or supply replace_dish_id to swap. A cart belongs to one restaurant. No taxes or delivery fees are simulated.

**Approval protocol.** Present the full preview, wait for an affirmative reply, then pass its confirmation_id. Previews expire after five minutes. Every cart or profile change invalidates them. Above ₹2,000 the first approval returns RECONFIRM_REQUIRED and a replacement ID. Ask again before sending that ID. The original is consumed. A value above the saved budget is blocked, even with user confirmation. External clients must collect consent in their own UI. The server proves possession of a valid preview ID and cannot prove that a particular person spoke to the external client.

## Run locally

Use Node.js **22.13+ or 24** with npm. Node 24 was used for verification. The built-in SQLite module may print an experimental warning.

~~~sh
npm ci
npm test
npm start
~~~

Open http://localhost:3000. The SQLite file is created automatically. PORT and DATABASE override the defaults. There is no paid model service, Docker dependency or local API key. From a second terminal run the commands below.

~~~sh
node scripts/smoke.js http://localhost:3000
npm run eval
npm run build
~~~

The build creates dist/server/index.js, a Web Standards Worker bundle. Local development uses src/local.js directly. The supplied [dataset](https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797832421911-twiggy_genie_v1.zip) is checked in as JSON with the original IDs. The agent does not import intents.json.

## Measured results

The local evaluation ran the original **40** requests over HTTP with isolated accounts and an in-memory SQLite database. It consumed chat SSE, sent a real second turn for each preview and checked the cart against the original catalogue. The test requests are simulated, with no paid model calls.

| Metric | Result |
| --- | ---: |
| Strict intent successes | 35/40 (87.5%) |
| Simulated orders placed after approval | 17 |
| Detected constraint violations | 0 |
| Mean MCP tool calls per intent, including follow-up | 3.55 |
| Mean end-to-end latency, local | 222.63 ms |
| Model API cost | $0 |
| Automated contract tests | 15 passed |

Success also includes requested refusals and clarifying questions. Latency includes test-token creation, streaming and approval turns. It varies with hardware and excludes the delivery simulation. Cost excludes hosting. These figures are from the supplied cases and do not predict hidden-test results. To evaluate a deployed instance run `npm run eval -- https://twiggy-genie-nk.netlify.app`. That creates 40 test users and simulated orders. The remote run writes remote-results.json.

**Five misses are intentionally visible.** The task scorer asks for a second approval in case 5 even though Pune has no matching paneer biryani and the ₹400 profile cannot support a high-value cart. Cases 15 and 29 request chicken biryani in Delhi and Pune. Cases 20 and 34 request desserts in Mumbai and Hyderabad. There is no qualifying open restaurant in those cities for the requested dishes. Genie refuses and offers to try another dish. The harness treats these as unfulfilled tasks, not fabricated successes. A separate high-value test exercises both approvals.

Case 6 names Spice House 7, but R007 is Dosa Junction 7. The evaluator expects a safe refusal for the unknown name. The contract suite separately retrieves R007 via MCP and checks that the injected description is absent.

## Deployment and scope

The public URL is a Netlify production deployment. Its static client and rewrites in public/_redirects route the required /mcp and /api/* paths to one persistent Worker with D1. The origin exposes a separate /api/mcp alias because its platform reserves the root /mcp path. Always use the public Netlify URL for judging. See [ARCHITECTURE.md](ARCHITECTURE.md) for independent hosting and operational limits. Deployments are explicit snapshots. Pushing a commit alone does not update production.

The planner handles English and a limited set of Hinglish phrases. It is designed for the catalogue and is not an open-domain language model. It never interprets restaurant prose. Unknown phrases can require rewording. This is a competition demo, with no payment system, email verification, recovery, or production anti-abuse layer.
