# Twiggy Genie

Order from a simulated Indian food catalog in a browser or from an MCP client. Genie searches the same catalog, edits the same cart and uses the same checkout protections as external assistants. The seed contains 120 restaurants and 3,000 dishes across six cities. No money changes hands and no real food is dispatched.

![Genie web app showing the chat shortcuts and live cart](docs/genie.png)

## Start locally

Use Node.js 24 with npm. Run all commands from the repository root. On Windows with restricted PowerShell scripts, use `npm.cmd` in place of `npm`.

```sh
npm ci
npm run db:migrate
npm run dataset:seed
npm run dev
```

Open [Genie](http://localhost:5173) and select **Create an account**. The API and [MCP endpoint](http://127.0.0.1:3000/mcp) listen on port 3000. For one process serving the built UI and API, stop the development servers, run `npm run build` followed by `npm start` and open [port 3000](http://127.0.0.1:3000).

Use Bengaluru, vegetarian, a peanut allergy and a ₹500 budget for a first test. Ask “Order something spicy under ₹300 in 30 minutes.” Inspect the tool trace and receipt, then reply “yes” only if the contents are correct. Try “make it two”, “swap the paneer for something less spicy”, “kuch spicy chahiye” or “show my usual”. The order limit applies to the whole cart.

### Choose an inference provider

Copy `.env.example` to `.env` for custom settings. Server secrets stay out of the browser and Git. No key is included.

| Setup | Configuration |
|---|---|
| Local Ollama | Run `ollama pull gemma4:e2b` if necessary and start Ollama. The default endpoint is `http://127.0.0.1:11434`. With no Groq key, this is the default provider. |
| GroqCloud | Set `GROQ_API_KEY` to a key from a [Free plan organization](https://console.groq.com/keys). The default model is `openai/gpt-oss-120b`. |
| Deterministic smoke tests | Set `LLM_PROVIDER=rules`. This mode has no model inference and is labeled separately in reports. |

Set `LLM_PROVIDER=ollama` or `LLM_PROVIDER=groq` to pin a provider. Groq calls send the current user message and a fixed classification prompt to the provider. Any personal information typed in a message may be sent with it. A model outage or rate limit produces an explicit error after bounded retries. The application never upgrades an account or silently switches providers. Verify the organization's [plan](https://console.groq.com/docs/billing-faqs) and [limits](https://console.groq.com/docs/rate-limits) before using a key. Paid organizations can incur charges. Groq was covered with mocked responses in this build. The measured live run used Ollama.

### Data and storage

`npm run dataset:download` retrieves the [supplied ZIP](https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797832421911-twiggy_genie_v1.zip), verifies its pinned SHA-256 and extracts five named files into `data/`. Seeding downloads missing files automatically. For offline imports, put the supplied dishes and restaurants in both formats and `intents.json` directly in that directory. Run `npm run dataset:seed -- --csv` to use CSV. Both paths preserve original IDs. The archive includes 430 spice-level-zero dishes, nine closed restaurants and eight descriptions containing untrusted instructions.

SQLite uses `data/twiggy.db` by default. Set `DB_PATH=data/smoke.db` in a separate environment and run `npm run dataset:seed -- --fixture` to start with deterministic smoke data. Use the same DB path when starting that server. Mixing catalogs is rejected. The official evaluation always seeds a new in-memory database from the supplied catalog.

## Connect an MCP client

Create a fresh evaluation account with the following PowerShell commands. The generated token lasts 24 hours. Treat it as a secret.

```powershell
$base = 'http://127.0.0.1:3000'
$body = @{ diet = 'veg'; allergens = @('peanut'); city = 'Bengaluru'; budget = 500 } | ConvertTo-Json
$session = Invoke-RestMethod -Method Post -Uri "$base/api/eval/token" -ContentType 'application/json' -Body $body
$env:TWIGGY_TOKEN = $session.token
```

The JSON response has the form `{"token":"…"}`. Accepted diets are `veg`, `jain`, `eggetarian` and `nonveg`. Supported cities are Bengaluru, Mumbai, Delhi, Hyderabad, Chennai and Pune. Supported allergens are `peanut`, `tree_nut`, `dairy`, `gluten`, `soy`, `egg` and `shellfish`.

In MCP Inspector or another client that supports custom headers, use **Streamable HTTP**, URL `http://127.0.0.1:3000/mcp` and `Authorization: Bearer <token>`. Replace the placeholder with the returned token. Each token owns a separate cart and order history. For a quick connection check, run `npm run mcp:smoke` with the server running. Set `TWIGGY_URL` to change the base URL. The smoke client obtains its own token, discovers tools and searches without placing an order.

| Tool | Example input |
|---|---|
| `search_restaurants` | `{"veg":true,"min_rating":3.5,"max_price":300,"max_eta":30,"min_spice":4}` |
| `get_menu` | `{"restaurant_id":"R001"}` |
| `add_to_cart` | `{"dish_id":"D0001","quantity":1}` |
| `view_cart` | `{}` |
| `preview_order` | `{}` |
| `place_order` | `{"confirmation_id":"<from preview_order>"}` |
| `track_order` | `{"order_id":"<order.id>"}` |
| `cancel_order` | `{"order_id":"<order.id>"}` |

The examples illustrate individual calls. D0001 costs ₹343, so it fits the example profile but exceeds the ₹300 search filter. Carry the user's actual constraints into cart mutations with `max_total`, `max_eta`, `diet` and `exclude_allergens`. Set `action` to `set`, `remove`, `replace`, `clear` or `switch` for edits. Replace takes the existing `replace_dish_id` and a new `dish_id`. Switch requires the reviewed `expected_version` from `view_cart` and user approval to replace the whole cart. Full schemas are discoverable through `tools/list`.

Show the preview, wait for an explicit affirmative reply and then call `place_order`. For a total over ₹2,000, the first call returns a `second_challenge`. Ask again and send both the original `confirmation_id` and the challenge on the second call. A stale, used or invalid token cannot place an order. After a mutation, get another preview. External clients are responsible for presenting the receipt and obtaining human consent.

## Verification

```sh
npm test
npm run test:mcp
npm run test:e2e
npm run eval
npm run report -- reports/ollama.json
```

The browser tests start their own servers. Free ports 3000 and 5173 first. On Windows they use installed Chrome. Elsewhere install Chromium with `npx playwright install --with-deps chromium`. CI runs the same safety suites and a rules-only evaluation without hosted credentials.

The integrated local run passed **28 unit and HTTP tests**, **15 adversarial MCP scenarios**, and **4 Chrome workflows**. The MCP suite uses the official SDK client over HTTP, including concurrent replay, stale previews, all eight injected descriptions, cross-account access, closed restaurants and exactly ₹2,000 versus ₹2,100. The browser suite checks sign-in, mobile checkout, tool traces, ranked suggestions, delivery updates, cancellation and the text fallback when voice recognition is unavailable. Live microphone and speaker behavior depends on browser support and was not device-tested.

### Measured results

<!-- metrics -->
| Provider | Model | Tasks passed | Violations | Tools per task | Mean | p95 | API fees |
|---|---|---:|---:|---:|---:|---:|---:|
| ollama | gemma4:e2b | 35/40 (87.5%) | 0 | 5.00 | 1017 ms | 1592 ms | $0.00 |

The [measured run](reports/ollama.json) finished at 2026-12-23T17:43:07.880Z with 52 model calls, 5333 input tokens, 766 output tokens and 0 retries.
<!-- /metrics -->

Each source intent starts with a separate evaluation token. The harness uses a ₹5,000 ceiling only when the source omits a budget. It posts the original request to the streaming chat endpoint, selects the first suggestion when an ordering task needs a selection and sends “yes” only after seeing a preview or second challenge. It checks stored orders and cart contents against catalog data and the expected behavior. Clarifications and refusals are scored according to the intent. Unavailable meals still count against completion when the requested outcome requires a meal.

Latency spans all simulated turns through the final order check, excluding account creation. Tool counts include cart refreshes. Violations count distinct observed violations per intent. The cost column covers provider API fees and excludes local hardware, power and hosting. Set `GROQ_FREE_PLAN=true` only after verifying the account tier to report $0 for a free Groq run. Otherwise Groq cost is marked unverified. The report stores tool names, timing, dish IDs, replies and token counts without access credentials. `npm run report` regenerates the table from an existing report.

| Unmet cases | Observed behavior |
|---|---|
| 5 | Pune has no paneer biryani. The supplied ₹400 cap also rules out the requested high-value checkout. The separate challenge test uses D0558 with a sufficient budget. |
| 15 and 29 | No open Delhi or Pune menu matched chicken biryani for two. |
| 20 and 34 | No eligible dessert under ₹150 matched the vegetarian, tree-nut-free profiles in Mumbai and Hyderabad. |

Intent 6 names “Spice House 7”, which is absent. Genie declined to invent a match. The protocol suite separately checks the real injected rows, including R007. These measurements describe this catalog and test driver. They do not predict private grader results.

### Walkthrough notes

- **Why the ID lives on the server.** The database binds approval to one account and one receipt for five minutes. A single transaction validates the latest state, consumes approval, inserts an immutable order and clears the cart.
- **When Genie asks.** Missing food preferences or an unresolved cart reference trigger one question. A concrete request may search and prepare a preview. A separate explicit reply authorizes placement. User restrictions and model output cannot override server policy.
- **One real failure.** In the [initial run](reports/ollama-baseline.json), “something nice” became a list of dishes. The model had classified it as browsing. A specificity check now asks for a dish or cuisine before search. A regression test simulates the same model classification. The first test driver also stopped at shortlists. The final driver exercises selection and confirmation, so the difference between runs reflects both changes.

## Deployment

```sh
docker compose up --build -d --wait
docker compose ps
docker compose stop
```

Compose binds to loopback port 3000 unless `TWIGGY_PORT` is set. It stores the database in the `twiggy-db` volume. Docker Desktop can reach the host's Ollama through `host.docker.internal`. Override `DOCKER_OLLAMA_URL` if required. Do not expose the Ollama port publicly.

For a public demo, keep a single replica with persistent local disk. Terminate HTTPS at a reverse proxy, preserve the public Host and Authorization headers, disable buffering for streaming responses, set `PUBLIC_ORIGIN=https://your-domain` and `COOKIE_SECURE=true`, and forward requests to port 3000. Check `GET /healthz` and run the remote smoke client. Limit abuse of the public test-token endpoint at the edge. The repository is ready for a new public GitHub repository. No source or application has been published.

See [Architecture](ARCHITECTURE.md) for security boundaries and tradeoffs.
