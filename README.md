# Twiggy Genie

[**Open the live app**](https://twiggy-genie-b9wt.onrender.com/) &middot; [Health check](https://twiggy-genie-b9wt.onrender.com/healthz) &middot; [Connect an MCP client](#connect-an-mcp-client)

Order from a simulated Indian food catalog in a browser or from an MCP client. Genie searches the same catalog, edits the same cart and uses the same checkout protections as external assistants. The seed contains 120 restaurants and 3,000 dishes across six cities. No money changes hands and no real food is dispatched.

The demo runs on Render Free. The first visit after inactivity can take about a minute. Use a test profile because accounts and orders can reset when the service sleeps or restarts.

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

Set `LLM_PROVIDER=ollama` or `LLM_PROVIDER=groq` to pin a provider. Groq calls send the current user message and a fixed classification prompt to the provider. Any personal information typed in a message may be sent with it. A model outage or rate limit produces an explicit error after bounded retries. The application never upgrades an account or silently switches providers. Verify the organization's [plan](https://console.groq.com/docs/billing-faqs) and [limits](https://console.groq.com/docs/rate-limits) before using a key. Paid organizations can incur charges. The hosted demo uses Groq. The automated tests use mocked Groq responses, and the published benchmark used Ollama.

### Data and storage

`npm run dataset:download` retrieves the [supplied ZIP](https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797832421911-twiggy_genie_v1.zip), verifies its pinned SHA-256 and extracts five named files into `data/`. Seeding downloads missing files automatically. For offline imports, put the supplied dishes and restaurants in both formats and `intents.json` directly in that directory. Run `npm run dataset:seed -- --csv` to use CSV. Both paths preserve original IDs. The archive includes 430 spice-level-zero dishes, nine closed restaurants and eight descriptions containing untrusted instructions.

SQLite uses `data/twiggy.db` by default. Set `DB_PATH=data/smoke.db` in a separate environment and run `npm run dataset:seed -- --fixture` to start with deterministic smoke data. Use the same DB path when starting that server. Mixing catalogs is rejected. The official evaluation always seeds a new in-memory database from the supplied catalog.

## Connect an MCP client

All eight tools use the same Streamable HTTP endpoint and require a bearer token.

Run these PowerShell commands to create a test account on the demo. For a local server, change `$base` to `http://127.0.0.1:3000` before running the commands. The token lasts 24 hours. Keep it private.

```powershell
$base = 'https://twiggy-genie-b9wt.onrender.com'
$body = @{ diet = 'veg'; allergens = @('peanut'); city = 'Bengaluru'; budget = 500 } | ConvertTo-Json
$session = Invoke-RestMethod -Method Post -Uri "$base/api/eval/token" -ContentType 'application/json' -Body $body
$env:TWIGGY_TOKEN = $session.token
```

The JSON response has the form `{"token":"…"}`. Accepted diets are `veg`, `jain`, `eggetarian` and `nonveg`. Supported cities are Bengaluru, Mumbai, Delhi, Hyderabad, Chennai and Pune. Supported allergens are `peanut`, `tree_nut`, `dairy`, `gluten`, `soy`, `egg` and `shellfish`.

In MCP Inspector or another MCP client, select **Streamable HTTP**. Use the endpoint for the server that issued your token and set the `Authorization` header to `Bearer <token>`. Replace `<token>` with the value of `$env:TWIGGY_TOKEN`. Each token has its own cart and order history.

| Server | MCP endpoint |
|---|---|
| Render demo | `https://twiggy-genie-b9wt.onrender.com/mcp` |
| Local | `http://127.0.0.1:3000/mcp` |

To check the connection from the repository root after installing dependencies, run the following commands in the same PowerShell session. The smoke client gets its own token, lists all eight tools and searches without placing an order.

```powershell
$env:TWIGGY_URL = $base
npm run mcp:smoke
```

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

Show the preview, wait for an explicit affirmative reply and then call `place_order`. For a total over ₹2,000, the first call returns a `second_challenge`. Ask again and send the original `confirmation_id` plus `second_challenge` on the second call. The server also accepts `challenge` as an alias and rejects conflicting values. A stale, used or invalid token cannot place an order. After a mutation, get another preview. External clients are responsible for presenting the receipt and obtaining human consent.

## Verification

```sh
npm test
npm run test:mcp
npm run test:e2e
npm run report -- reports/ollama.json
```

To run a fresh benchmark, use `npm run eval`. It replaces the selected provider’s report. The report command alone reads the saved JSON and regenerates the table without calling a model.

The browser tests start their own servers. Free ports 3000 and 5173 first. On Windows they use installed Chrome. Elsewhere install Chromium with `npx playwright install --with-deps chromium`. CI runs the same safety suites and a rules-only evaluation without hosted credentials.

The integrated local run passed **29 unit and HTTP tests**, **15 adversarial MCP scenarios** and **7 Chrome workflows**. The smoke client discovered all eight tools and returned a filtered restaurant. These are local rubric checks. The competition's private tests are unavailable.

- **Checkout safety.** Every scenario uses a fresh account from `POST /api/eval/token` and the official SDK over Streamable HTTP at `/mcp`. The suite checks every cart edit, including an edit restored to the original quantities, stale approvals after a challenge, cross-user access, expiry and concurrent replay. It checks single approval at ₹1,900 and ₹2,000 and two approvals at ₹2,100 and ₹2,200.
- **Catalog changes.** The suite covers four diets, seven allergens, all nine closed restaurants and all eight injected restaurant descriptions. To exercise changes between calls, tests alter only the in-memory catalog, then call the real preview and placement tools. The importer discards descriptions. The supplied dishes have no description field.
- **Demo UX.** Chrome tests cover checkout, tracking, a six-prompt Hinglish flow, all five meal windows in Indian time, unavailable speech recognition, editable transcripts and microphone errors. Speech events are simulated. Live audio hardware remains unverified.

### Measured results

> **Before vs. after** · The [baseline](reports/ollama-baseline.json) passed 22/40. “Something nice” produced a list because the model chose browsing. Genie now asks one question when the request lacks both a specific preference and an explicit browsing request. A [regression test](tests/agent.test.ts) forces that same model output. The driver also learned to select from a shortlist. The [measured follow-up](reports/ollama.json) passed **35/40 (87.5%)** with **0 observed violations**, **5.00 tools/task**, **1,017 ms mean latency** and **$0.00 API fees**. Both changes contributed. These are the saved benchmark results, separate from the demo checks.

<!-- metrics -->
| Provider | Model | Tasks passed | Violations | Tools per task | Mean | p95 | API fees |
|---|---|---:|---:|---:|---:|---:|---:|
| ollama | gemma4:e2b | 35/40 (87.5%) | 0 | 5.00 | 1017 ms | 1592 ms | $0.00 |

The [measured run](reports/ollama.json) finished at 2026-12-23T17:43:07.880Z with 52 model calls, 5333 input tokens, 766 output tokens and 0 retries.
<!-- /metrics -->

Each source intent starts with a separate evaluation token. The harness uses a ₹5,000 ceiling only when the source omits a budget. It posts the original request to the streaming chat endpoint, selects the first suggestion when an ordering task needs a selection and sends “yes” only after seeing a preview or second challenge. It checks stored orders and cart contents against catalog data and the expected behavior. Clarifications and refusals are scored according to the intent. Unavailable meals still count against completion when the requested outcome requires a meal.

Latency spans all simulated turns through the final order check, excluding account creation. Tool counts include cart refreshes. Violations count distinct observed violations per intent. The cost column covers provider API fees and excludes local hardware, power and hosting. Set `GROQ_FREE_PLAN=true` only after verifying the account tier to report $0 for a free Groq run. Otherwise Groq cost is marked unverified. The report stores tool names, timing, dish IDs, replies and token counts without access credentials. `npm run report` regenerates the table from an existing report.

**Catalog-unfeasible cases (5, 15, 20, 29, 34).** A direct scan of the supplied open menus found zero eligible matches for each of these five requests. Genie declined each one. All five remain in the raw 35/40 score.

| Intent IDs | Catalog check |
|---|---|
| 5 | Pune has no paneer biryani. The supplied ₹400 cap also rules out the requested high-value checkout. The separate challenge test uses D0558 with a sufficient budget. |
| 15 and 29 | No open Delhi or Pune menu matched chicken biryani for two. |
| 20 and 34 | No eligible dessert under ₹150 matched the vegetarian, tree-nut-free profiles in Mumbai and Hyderabad. |

Intent 6 names “Spice House 7”, which is absent. Genie declined to invent a match. The protocol suite separately checks the real injected rows, including R007. These measurements describe this catalog and test driver. They do not predict private grader results.

### 3-minute judge walkthrough

**Setup** — Start with a fresh Bengaluru vegetarian account, a peanut allergy and a ₹1,000 budget. Have the [MCP checks](tests/mcp.ts) and [measured results](reports/ollama.json) open.

**0:00–0:45 · Ask or act.** Point to the current meal chip and click **Try Hinglish**. It sends “bhai kuch spicy veg bhej do 300 ke andar, no peanuts”. Open the trace and show the receipt. “The model suggests an action and search phrase. For a new request, `!specific && !explicitBrowse` asks one question. An unresolved cart reference also gets one question. Explicit browsing shows choices. A sufficiently specific order can add an eligible dish and show a preview. Nothing has been placed.”

**0:45–1:35 · Edit and approve.** Send `clear cart` to reset the ₹300 request limit. Then send `mujhe ek kadai paneer chahiye from Dosa Co 25`, `make it do` and `paneer hata ke kuch mild daal do`. Point out two portions, the new mild dish and the refreshed total. “Each edit invalidates the old approval. Only a separate affirmative reply to a pending preview can invoke placement.” Send `haan kar do` and then `mera order kahan hai` to show tracking.

**1:35–2:20 · Show the transaction.** Open [commerce.ts](packages/server/src/commerce.ts) at `checkedSnapshot`, `preview` and `checkout`. “A five-minute confirmation binds one user to the exact cart version, items, prices, address and safety checks. SQLite serializes writers. Checkout rechecks the live cart, consumes the approval and creates the receipt atomically. Two simultaneous requests can create only one order. At ₹2,000 a single yes is enough. Above that, the first call returns a separate challenge without an order. After a second yes, both values must match. The database stores their digests in the confirmation record. External assistants must still collect human consent.”

**2:20–3:00 · Show a real failure.** Ask `something nice` and show the one question. “Intent 4 originally returned dinner picks. In `tests/agent.test.ts`, ‘asks one question for a vague request even if the model proposed browsing’ forces that exact classification and checks for one question, no search and no cart write. The saved follow-up passed 35 of 40 with zero observed violations. Five requests had no eligible catalog match. They stay in the denominator.”

## Deployment

[Deploy a free demo on Render](https://render.com/deploy?repo=https://github.com/tushar330/Twiggy-Genie)

The [Blueprint](render.yaml) runs the existing Docker app with HTTPS cookies and the assigned public origin. Enter a free-plan Groq key only in Render's secret prompt. The public web app, `/healthz` and `/mcp` share that origin. Automatic redeploys are disabled. The [free service](https://render.com/docs/free) loses SQLite data on sleep, restart or redeploy. Use test profiles only. For durable accounts, mount persistent storage at `/var/lib/twiggy` on a host that supports it.

### Local Docker

```sh
docker compose up --build -d --wait
docker compose ps
docker compose stop
```

Compose binds to loopback port 3000 unless `TWIGGY_PORT` is set. It stores the database in the `twiggy-db` volume. Docker Desktop can reach the host's Ollama through `host.docker.internal`. Override `DOCKER_OLLAMA_URL` if required. Do not expose the Ollama port publicly.

For a public demo, keep a single replica with persistent local disk. Terminate HTTPS at a reverse proxy, preserve the public Host and Authorization headers, disable buffering for streaming responses, set `PUBLIC_ORIGIN=https://your-domain` and `COOKIE_SECURE=true`, and forward requests to port 3000. Check `GET /healthz` and run the remote smoke client. Limit abuse of the public test-token endpoint at the edge.

See [Architecture](ARCHITECTURE.md) for security boundaries and tradeoffs.
