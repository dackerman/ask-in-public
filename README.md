# Ask in Public

A sponsor writes an opening prompt, chooses a model and a recipient on X, and prepays for a public AI conversation. The sponsor shares the link. Anyone can read, inspect the AI input or download the source. Only the invited account can send follow-ups.

[Open Ask in Public](https://askinpublic.com) · [Review the source](https://github.com/dackerman/ask-in-public)

The hosted service uses Stripe for one-off payments and prepaid credit, X for recipient and sponsor sign-in, and Cloudflare AI Gateway for model access. Review the total before paying. The opening prompt, recipient handle and conversation become public after payment. Keep private information out of the thread. For a simulated checkout, run the local demo below.

## Sponsor a conversation

1. [Write a starting prompt](https://askinpublic.com/sponsor), choose a model, enter an X handle and set a total including fees for that conversation. Review the fees before committing.
2. Pay once by card or [sign in and buy credit](https://askinpublic.com/account). Only the invited X account can continue the conversation. Send your guest the archive link yourself.
3. The opening question is the archive title. Anyone can watch answers stream in, read the complete exchange and inspect each model request. Sponsors can see the purchase price and link back to their other threads.

Signed-in purchases belong to the immutable X account ID. The private dashboard lists paid prompts, caps, actual usage, purchase prices and top-ups. A signed-out card purchase uses a separate browser receipt cookie, valid for 90 days from the most recent signed-out checkout. It grants no spending or reply rights. Purchases from before sponsor tracking stay public without being attributed to a sponsor.

## Try it locally

Use Node 24 or newer and npm.

```sh
npm ci
npm run dev
```

Open the loopback URL printed by Vite. Leave `.dev.vars` absent. Missing-secret warnings are expected in demo mode. Open **Sponsor a thread**, try an example, enter an X handle and create the demo thread. Select **Try as @username** to test the invited guest. This mode simulates X, Stripe and the model, including usage. D1, access checks, the budget ledger and the UI run locally. Keep the dev server on loopback.

```sh
npm test
npm run build
# With the dev server running, use its actual URL below.
TEST_URL=http://127.0.0.1:5173 CHROMIUM=/usr/bin/chromium npm run test:browser
```

Alternatively install Playwright Chromium with `npx playwright install chromium` and omit CHROMIUM. Tests use a real AI SDK request builder and Stripe webhook verifier with mocked external endpoints. They do not create charges or contact X or Google.

## Audit a conversation

- `shared/thread.ts` builds the ordered user and assistant messages. The opening prompt is the sponsor's first user message. There is no app system instruction, saved personal context, search, retrieval, tool or hidden topic rule. Follow-ups can change the subject. Only the transcript is sent as text. Provider safeguards and model behavior still apply.
- `worker/model.ts` is the only model adapter. It uses AI SDK streamText through Cloudflare’s createAI adapter and the Worker AI binding. Server-side model IDs and provider routes are pinned with no model fallback, tool calls or automatic retries. AI Gateway caching and gateway log collection are disabled. Each turn saves its settings, output cap, visible answer, billed tokens and cost. Request details reconstruct the AI SDK input from the public transcript. Model-internal reasoning and provider secrets are excluded. To add another provider, version its pricing, settings and usage adapter alongside the model ID. Keep existing transcripts pinned to their original model.
- `GET /api/threads/{id}` exposes the paid transcript as JSON. The app has no edit or deletion endpoints. The public link is unlisted. Usernames in transcripts are fixed at invitation time. No X posts or messages are sent.
- `worker/auth.ts` resolves the handle using an app bearer token **before** Checkout and authorizes by immutable X ID via OAuth 2.0 with PKCE. OAuth state is single-use and browser-bound. X access tokens are discarded after the profile lookup. The random session cookie is HttpOnly and Secure in production and expires after seven days. Sessions are hashed in D1.
- `worker/payment.ts` matches signed Stripe events to the stored Checkout ID, paid status, mode, currency and amount. The redirect never grants credit. A signed paid event schedules the opening answer in the thread’s Durable Object. A redelivery can restart an interrupted opening after the lease expires. The guest can also retry the same opening if generation fails. No question substitution at turn zero.
- `worker/threads.ts` uses conditional SQL updates for a per-thread lease and version. The successful response, balance and transcript are committed in one update. Duplicate checkouts are separate payments. Duplicate webhook deliveries for one checkout cannot credit it twice.
- `scripts/source.mjs` packages an explicit list of application files for `/source.zip` during npm run build and dev startup. Regenerate after edits. Never put secrets in source, Vite variables or public assets. The MIT license allows independent inspection and self-hosting. Neither the archive nor the displayed transcript attests to a running host. A hosting operator can modify code or records.

## Watching a live reply

Each paid thread has one SQLite-backed Cloudflare Durable Object, configured in `cloudflare.config.ts`. The HTTP handler authorizes the question and claims a D1 lease. An alarm runs the AI SDK stream independently of the browser and Stripe connections. Disconnecting does not cancel the turn. There is a four-minute generation timeout and a 330-second lease. A failed turn does not debit the thread. Avoid deploying while a turn is in flight.

The public page opens a read-only WebSocket at `/api/threads/{id}/live`. It receives the current partial answer on connection, then text and file events, and reloads the committed D1 record on completion. Hidden reasoning and raw provider events stay out of the stream. The JSON endpoint contains completed turns only. No viewer can initiate generation by subscribing.

Markdown, tables, code, math and links render as the answer arrives. Provider-supplied files have their own same-origin URLs. Supported raster images, audio and video display inline. Other files download as binary. Each turn accepts up to 12 files and 12 MiB combined. External HTTPS images require a click to load. The model routes are chat routes and may only return text. No separate image generator is invoked or billed. Only the public text of previous replies is sent back to the model, without attachment bytes.

## Model selection

The [server allowlist](shared/models.ts) includes current flagship reasoning families and the original Gemini Neon default. This is an editorial selection, with one current version per family and no speed variants. There is no universal Opus-equivalent score. Pricing was sampled from the Cloudflare account catalog on December 30, 2026. Each turn keeps the configured route and input, cached input and output rates. All prices below are USD per million tokens.

| Model            | AI Gateway route | Input | Cached | Output |
| ---------------- | ---------------- | ----: | -----: | -----: |
| Gemini 4 Neon    | google-vertex-ai |     3 |   0.15 |     15 |
| Gemini 4 Carbon  | google-ai-studio |     4 |    0.2 |     20 |
| Gemini 4 Argon   | google-ai-studio |     4 |    0.2 |     20 |
| Claude Opus 5.6  | anthropic        |     4 |    0.2 |     20 |
| Claude Fable 5.2 | anthropic        |     8 |    0.2 |     40 |
| GPT-6.3 Astra    | openai           |     8 |    0.4 |     40 |
| Grok 4.7         | xai              |     2 |    0.5 |      6 |
| Muse Wonder 1.0  | meta             |     4 |    0.2 |     20 |
| Kimi K3.1 Pro    | moonshot         |     2 |    0.2 |     10 |
| Qwen 3.8 Max     | alibaba          |     2 |   0.25 |      6 |
| GLM-5.3          | blackbox         |   1.4 |   0.26 |    4.4 |
| MiniMax M4       | minimax          |   0.8 |   0.05 |    3.1 |

Select the AI model in Summary. The server validates it before checkout, records it with the invoice and rejects unsupported IDs. A follow-up can only use the model saved in D1. AI Gateway performs protocol conversion. Visible request details show the application's input to AI SDK and the provider restriction. They do not expose provider-side processing. Charging uses the published rates and returned token counts, including reported reasoning. The operator absorbs any additional charges such as cache writes.

## Credit ledger

Signed-in sponsors can pay $5, $10, $25 or $50 to add credit. A $10 payment includes 59¢ of processing and adds $9.41 in credit. A $1 thread uses exactly $1 from that balance and leaves $8.41 available. Unspent allocations remain on the thread. Credit cannot be cashed out or transferred to another account.

A cleared deposit is counted once by its unique Checkout session. The available amount is the sum of paid deposits minus funded credit allocations. The conditional insert in `worker/payment.ts` checks this balance and reserves the entire allocation in a single SQL statement. An allocation ID scoped to the sponsor deduplicates retries. The private APIs derive ownership from the session or browser receipt. They never accept an account ID as authority.

## Cost model

The amount selected is the final charge or maximum allocation, including fees. Totals range from 50¢ to $25 by card or 16¢ to $25 from credit. Both checkout endpoints accept `total` in whole USD cents and compute the allowance on the server. The card button goes straight to Stripe Checkout. The credit button immediately starts a thread.

For a card payment, subtract 30¢ plus 2.9% of the total rounded up to a cent. A thread also reserves 5¢ for hosting and X lookups. Multiply what remains by 20/21 and round down to find the largest whole-cent AI budget that fits with the 5% Cloudflare fee. Any remaining cent is shown as part of fees. A $1 thread funds 59¢ of AI by card or 90¢ from existing credit. The service amount is a flat estimate. Review actual processor terms, international fees, tax, lookup volume and hosting costs before launch. No recurring billing or automatic top-ups.

The estimate uses the chosen model’s uncached input and output rates. It approximates the opening prompt at four UTF-8 bytes per token, 100 tokens per follow-up and 1,000 output tokens per answer including reasoning. It counts the growing conversation on each turn and stops at the estimated transcript or budget limit. This is an illustrative workload. Caching, response length, reasoning, language, media and history size affect the actual number of replies.

The ledger uses integer microdollars. The Gemini Neon rate snapshot is $3 per million input tokens, $0.15 for cached input and $15 for output including reasoning. The full prior transcript counts toward each turn. The output cap reserves room for previous token counts, new input bytes and framing, with 256–8,192 output tokens. Debits cannot exceed the remaining budget. The operator absorbs failures and any estimate overruns. A transcript closes when the next request cannot fit or the serialized history passes 160 KB to stay below long-context tiers. Unused credit stays on the thread. There is no automated refund, transfer or dispute workflow.

Review the [Cloudflare model catalog](https://developers.cloudflare.com/ai/models/) and [Unified Billing fees](https://developers.cloudflare.com/ai-gateway/features/unified-billing/), [X API prices](https://docs.x.com/x-api/getting-started/pricing), [Stripe fees](https://stripe.com/pricing) and [minimum charges](https://docs.stripe.com/currencies#minimum-and-maximum-charge-amounts) before enabling payments. Update pricing in both the UI and adapter together.

## Hosted preview

Preview builds simulate X identities, payments and AI replies. The creating browser can reply through a secure cookie. Anyone with the link can read for 24 hours. Expired preview data is pruned on subsequent checkouts.

After creating and migrating a dedicated D1 database as described below, build with the explicit preview flag. This disables all provider integrations and login routes. Use a separate Worker for a preview if a live deployment already exists.

```sh
PUBLIC_PREVIEW=1 D1_DATABASE_ID=YOUR_DATABASE_UUID npm run build
npx cf deploy --prebuilt --dry-run
npx cf deploy --prebuilt
```

To test a preview you control, set `TEST_PREVIEW=1` and `TEST_URL` to the deployed HTTPS origin when running the browser test. It checks for preview mode before creating a sample thread.

## Deploy on Cloudflare

Use an account with Workers, static assets and D1. Stage with Stripe test credentials and separate provider projects first. Pick one canonical HTTPS origin. Alternate page hosts redirect to ORIGIN. Live API requests require the configured origin and credentials. The Stripe webhook uses its own signature check on all bound hosts. The local demo switch is compiled off in production.

1. Authenticate with `npx cf auth login`. Create the database and apply all migrations in each environment.

   ```sh
   npx cf d1 create --name ask-in-public
   npx cf d1 migrations apply YOUR_DATABASE_UUID
   ```

   Supply that UUID as the production D1 binding via the build environment below. The development UUID in `cloudflare.config.ts` is only for local persistence.

2. Configure a [confidential X web client](https://docs.x.com/fundamentals/authentication/oauth-2-0/authorization-code). Enable OAuth 2.0 read access with tweet.read and users.read, and register exactly `https://YOUR_HOST/api/callback`. Provision app access to user lookup and obtain a bearer token. Create the dedicated authenticated gateway once and load [Unified Billing credits](https://developers.cloudflare.com/ai-gateway/features/unified-billing/) before taking payments. No direct model API keys or Google Cloud project are needed.

   ```sh
   npx cf ai-gateway gateways create --id ask-in-public --authentication --no-byok-only --no-collect-logs --cache-ttl 0 --workers-ai-billing-mode unified --retry-max-attempts 1 --cache-invalidate-on-update --rate-limiting-interval 60 --rate-limiting-limit 60
   ```

   Keep stored provider keys off this gateway. Recheck the provider routes and rates with `npx cf ai-gateway models list --search MODEL_NAME`. Confirm available credit and test each model before enabling live checkout. The service cannot guarantee a sufficient Cloudflare balance or provider access at payment time.

3. Create a [Stripe webhook](https://docs.stripe.com/checkout/fulfillment) at `https://YOUR_HOST/api/webhook` for checkout.session.completed and checkout.session.async_payment_succeeded. Use matching test or live credentials and the endpoint's signing secret. Grant Checkout Sessions write access to a dedicated restricted key. The SDK in the lockfile targets 2026-12-16.endive. Enable USD card payments.

   With a Stripe test key in a deployed build, visitors get the simulated preview. To exercise test Checkout with real provider credits, set `TEST_ACCESS_HASH` at build time to the base64url SHA-256 digest of a random 32-byte operator token. Send the original token as `X-Test-Access` only to your own Worker API. Stripe sends its normal signed webhook. Keep test data separate from paid data and disable the test endpoint before reusing the same URL for live payments. The header has no effect with live keys.

4. Copy `.dev.vars.example` to `.env.deploy` and fill all six fields. ORIGIN must include https and no trailing slash or path. Keep that file private. SITE_DOMAIN binds both the apex and www. Omit it for workers.dev only. WORKER_NAME overrides the default ask-in-public deployment name. Review the dry run before deployment.

   ```sh
   SITE_DOMAIN=YOUR_HOST D1_DATABASE_ID=YOUR_DATABASE_UUID npm run build
   npx cf deploy --prebuilt --dry-run --secrets-file .env.deploy
   npx cf deploy --prebuilt --secrets-file .env.deploy
   ```

5. Verify a complete test checkout, the webhook, the opening response, public reading in a new browser, X login, one follow-up and usage totals. Confirm that a different account cannot reply. Move to live Stripe credentials only after verifying the setup.

## Private usage and reliability report

Run these read-only checks from a checkout with an authenticated Cloudflare CLI. The report uses the last live build’s D1 binding. On a fresh checkout, set `D1_DATABASE_ID` and, for a custom deployment, `WORKER_NAME`.

```sh
npm run report        # Seven days plus the current UTC hour
npm run report -- 24  # One day plus the current UTC hour
```

You can also pass a UTC start hour in the format `YYYY-MM-DDTHH:00:00Z`. The report is local to the operator. There is no public analytics endpoint.

- **Usage** counts page loads from the app's initial identity request, login outcomes, Checkout sessions created, and guest submissions accepted. Reloads, automated visits and operator checks can be included. Page loads do not identify unique readers. Opening Stripe does not establish a sale.
- **Payments and engagement** come directly from live D1 records. Funded threads, distinct signed-in sponsors, signed-out sponsor browsers and invitations use the funding date. Completed answers and follow-ups use the answer date, including activity on older threads. A guest follow-up is stronger evidence of adoption than an opening answer. Top-ups and direct card charges are new payments. Credit allocations spend earlier purchases.
- **Reliability** includes server failures by route and status, sign-in failures, failed AI answers by model, rate limits, and rejected submissions. `unresolved_now` checks all paid threads for expired leases or an opening still missing after ten minutes. Browser issue categories are best effort, deduplicated per page and unverified. Offline clients and scripts that fail before startup can go unreported. Signed payments undelivered by Stripe require a separate check of Stripe deliveries.
- **Privacy** uses hourly counters in D1, pruned after 35 days on new bucket creation. They contain no prompts, URLs, account identifiers, IP addresses, stack traces or raw exceptions. No analytics cookies are set. The existing Worker logs and traces are separate. The runtime breakdown queries at most the last 24 hours of Cloudflare logs. A canceled request or disconnected socket by itself is not evidence of a failed generation. A missing result is not a clean health check.

## Operational limits

Per-IP write/login rate limits are configured on the Worker. X lookups can cost money even for abandoned checkouts. Set provider spending limits and add bot controls before advertising the service. Budget caps protect a thread, not an operator's aggregate bill. Do not collect private information in prompts. Paid threads persist until the operator removes them. Abandoned checkouts older than seven days are pruned on subsequent checkouts. Before public launch, set up support, moderation, a retention and takedown policy, payment reconciliation and an explicit refund policy. Keep backups and monitor failed opening requests.

## License

Application source is MIT licensed. Inter and Manrope are distributed under their respective SIL Open Font Licenses in public/. Third-party packages retain their own licenses.
