# Twiggy Genie

A simulated food ordering assistant for six Indian cities. The same commerce service powers browser chat and the Streamable HTTP MCP endpoint. All prices and dietary constraints are checked on the server.

## Local setup

Install Node.js 22.13+ or 24. Run `npm ci`, `npm test`, then `npm start`. Open http://localhost:3000. Run `npm run eval` for the 40 supplied prompts. Run `node scripts/smoke.js http://localhost:3000` for the SDK smoke test.

## MCP

POST /api/eval/token with a JSON profile containing city, diet, allergens and budget. Use the returned token as a bearer credential at /mcp.
