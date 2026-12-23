# Twiggy Genie architecture

## Request paths

```mermaid
flowchart LR
  Browser[React browser] -->|HTTPS cookie| API[Express API]
  Browser -->|POST chat| Agent[Genie orchestrator]
  Agent -->|message and typed intent schema| LLM[Groq or local Ollama]
  Agent -->|MCP SDK client over loopback| MCP[Streamable HTTP /mcp]
  Client[External MCP client] -->|Bearer token| MCP
  MCP --> Core[Commerce and policy checks]
  API --> Core
  Core --> DB[(SQLite WAL)]
  Simulator[Lifecycle timer] --> DB
  DB --> Events[Authenticated SSE]
  Events --> Browser
```

The application is a single Node.js process with separated packages. The production server serves the built React application. Vite proxies API and MCP traffic during development. Both transports call the shared Zod-validated commerce implementation. Browser controls can directly invoke `POST /api/tools/:name`. Genie makes genuine MCP requests over HTTP with the caller's credential and a fixed loopback destination. No model provider receives bearer credentials or confirmation IDs.

The MCP adapter creates a stateless SDK server and transport for each request. Each tool exposes input and output schemas, structured success data and a text representation. Invalid input and policy failures are returned as tool errors. Authentication is checked independently on each request. A request cannot choose another user's ID in a tool argument.

## Identity and data

| State | Persistence and ownership |
|---|---|
| Users and sessions | Nullable unique email for registered users, salted scrypt password hashes and SHA-256 digests of random session tokens. The saved profile is validated JSON. |
| Catalog | Original restaurant and dish IDs, coordinates, price, dietary flags, allergens and ratings. The importer projects an allowlist and discards descriptions. |
| Cart | One versioned cart per user, rows keyed by user and dish, and saved request restrictions. An empty cart has no restaurant. |
| Confirmation | Random token digest, owner, exact receipt snapshot, expiry, revocation, second challenge digest and consumption timestamp. |
| Orders | Owner, delivery address, frozen item details, prices, ETA, lifecycle status and event history. Receipts survive catalog edits. |
| Conversation | Per-user JSON for current restrictions, references, suggested choices and pending confirmation. Chat messages render in the browser. Previous eligible orders supply preference memory. |

Foreign keys, parameterized SQL and unique keys enforce ownership and consistency. Drizzle constructs catalog queries, and Node's SQLite driver executes them on the same connection as transactions. Migration versions use `PRAGMA user_version`. Startup applies unapplied migrations sequentially. The database uses WAL, a busy timeout and immediate write transactions. Network waits occur outside those transactions.

Web signup and login issue a seven-day HTTP-only, SameSite cookie. Set the secure-cookie flag for HTTPS. Logout revokes the current session. The rate-limited evaluation endpoint creates a new isolated identity for 24 hours. An evaluation identity cannot change its profile through the profile API. Expired sessions, old confirmations and abandoned evaluation identities are pruned on startup and hourly. SSE streams recheck session validity, emit current orders on connection and reconnect after five minutes.

## Commerce policy

- Diet eligibility is cumulative. Jain requires a vegetarian and Jain-friendly dish. Vegetarian excludes eggs and meat. Eggetarian permits eggs and vegetarian dishes. Non-vegetarian allows any dietary category. All diets remain subject to allergens. Unsupported profile allergen labels fail validation.
- Search returns open restaurants in the profile city with matching eligible dishes. Menus can expose unavailable dishes with `eligible=false`. Add, preview and placement independently validate the live data. The dataset's `is_open` is authoritative and `open_hours` is informational.
- Prices are integer rupees. The total is the sum of unit prices times quantities. There are no extra fees. The lower of the saved budget and explicit cart cap applies. An utterance like “under 300” becomes a ₹299 cap. Additional restrictions can tighten the current cart. Clearing it resets cart restrictions. A saved profile update clears both cart and conversational context.
- ETA equals the maximum prep time across the restaurant's selected dishes plus `ceil(60 × haversine_km / 20)` minutes. Distance uses a 6,371 km Earth radius. Optional delivery coordinates override the fixed medians of catalog coordinates for each city. A text address is displayed on the receipt and is not geocoded.
- Replacing one line preserves its quantity unless explicitly changed. Switching restaurants is atomic and requires the version reviewed before approval. If a dish fails validation or the version is stale, the prior cart remains intact.

### Confirmation protocol

```mermaid
sequenceDiagram
  participant User
  participant Client as Genie or MCP client
  participant Service as Commerce
  participant DB as SQLite
  Client->>Service: preview_order
  Service->>DB: Recheck rules, revoke previous preview, store snapshot
  Service-->>Client: Receipt, confirmation_id, expiry
  Client-->>User: Show exact items, total, address and ETA
  User->>Client: Yes
  Client->>Service: place_order(confirmation_id)
  opt More than ₹2,000
    Service-->>Client: second_challenge
    Client-->>User: Confirm the large total again
    User->>Client: Yes
    Client->>Service: place_order(confirmation_id, second_challenge)
  end
  Service->>DB: Check current snapshot and consume once in one transaction
  DB-->>Service: Immutable order and cleared cart
  Service-->>Client: PLACED
```

A snapshot includes the user, profile, address, normalized cart lines, version, totals, ETA, constraints and passed safety checks. Every edit increments the version and revokes previous approvals, including an edit that restores the previous contents. A placement validates owner, expiry, one-time state, challenge and exact snapshot before committing. SQLite serializes competing writers. The second caller cannot consume the same approval. A client that loses its response should check order history before trying again.

Genie recognizes explicit affirmative replies only in a pending state. Approval to switch restaurants never also approves checkout. The server can verify a valid preview and the required number of calls. A third-party client must independently show the receipt and obtain the human's consent. A bearer holder can operate their own account, so access tokens must be protected.

## Agent and streaming

A provider returns a schema-constrained action and search phrase. Deterministic code interprets quantities, money, ETA, exclusions and references. It decides which tools may run, prefers matching items in the current restaurant, asks when an item or food preference is missing, and offers alternatives when appropriate. The provider has no placement authority. Tool errors map to user-facing guidance. The model can be wrong, and parsing unfamiliar phrases can require clarification. The source catalog is a simulation and its allergen labels are the only ingredient evidence available.

`POST /api/chat` emits SSE frames for completed tool calls, validated response text segments and the final cart, choices and usage. Model classification is completed before the response is assembled. Raw model reasoning is never streamed. Confirmation secrets are removed from the tool trace. Only one chat turn per user runs at once. The browser uses a separate `GET /api/events` stream to show status changes and falls back to order polling if it disconnects. Voice input requires a microphone action and review of the transcript before sending. Browser speech services may process audio online.

## Lifecycle and operations

The simulator advances orders through `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`. The default step is 30 seconds. A timer, startup recovery and direct tracking compare persisted creation times to elapsed time. Missed stages produce individual history records. Cancellation is final and allowed only while placed or accepted.

This deployment targets a single replica with a durable volume. In-process rate limits and chat serialization assume one instance. For a larger deployment, use a shared transactional store, distributed rate limiting and an event fan-out service. Back up SQLite consistently using an online backup or a stopped service. Protect the public grading endpoint against abuse and provision TLS before exposing it. The service has no real payment, dispatch, geocoding or delivery integration.
