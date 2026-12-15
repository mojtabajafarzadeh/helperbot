# helperbot

A Telegram/Bale bot running on **Cloudflare Workers** — a bridge between your messenger and a set of online tools.

🇮🇷 فارسی: [README.fa.md](README.fa.md)

## Commands

| Command | What it does | Example |
| --- | --- | --- |
| `/start` | Show the welcome message | `/start` |
| `/dl <url>` | Download a file from a direct link | `/dl https://example.com/f.zip` |
| `/html <url> [pages]` | Store a site's HTML/CSS/JS pages as a ZIP (structured like a wget mirror; see Notes) | `/html https://example.com 5` |
| `/tg <channel> [count]` | Read latest messages of a public Telegram channel | `/tg varzesh3 40` |
| `/gh <owner/repo>` | Download a GitHub repo as ZIP | `/gh owner/repo` |
| `/id` | Show your own user ID (works in both modes) | `/id` |
| `/mode public\|private` | Switch access mode (admins only) | `/mode public` |

## One-click deploy

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/mojtabajafarzadeh/helperbot)

Do these steps **in order**. The button only creates the Worker — the bot stays
silent until steps 3–5 are also done.

1. **Run the build.**
   1. Click the button above, sign in to Cloudflare and choose **Save and deploy**.
      Cloudflare forks this repository into your account and builds the Worker.
   2. The setup page asks for **nothing** — leave every field empty. `[vars]` in
      `wrangler.toml` is empty and `.dev.vars.example` has no uncommented names on
      purpose, because the button turns every such name into a **required** field
      that blocks the deploy until it is filled.
   3. Wait for the build/deploy to finish. The Worker comes up with **no platform
      connected** and an empty "Runtime variables and secrets" table — that is
      expected at this point, not a bug. The `BOT_KV` namespace and the updates
      queue (`<worker-name>-updates`) are provisioned automatically.

2. **Turn on the Production Worker URL.** Open your Worker →
   **Domains** and enable the toggle next to **Worker URL → Production**
   (`<worker>.workers.dev`). The template sets `workers_dev = true`, but a button
   deployment can leave that toggle off; then webhook posts never reach the Worker
   and the bot stays silent even after a successful `/setup`.

3. **Set the variables for the platform you want** (Telegram, Bale, or both).
   Under **Workers & Pages → your Worker → Settings → Variables and Secrets**,
   click **Add variable** for each row of the platform(s) you use and choose
   **Deploy**. A platform is active only when **both** its token and webhook
   secret are set; set just one and that platform stays off.

   | Name | Type | Value |
   | --- | --- | --- |
   | `TG_BOT_TOKEN` | Secret | Telegram bot token from @BotFather |
   | `TG_WEBHOOK_SECRET` | Secret | any random string; checked in the `X-Telegram-Bot-Api-Secret-Token` header |
   | `BALE_BOT_TOKEN` | Secret | Bale bot token from Bale's @BotFather |
   | `BALE_WEBHOOK_SECRET` | Secret | any random string; part of Bale's webhook path |

   Optional variables (type **Variable**): `ADMIN_TG_IDS`, `ALLOWED_TG_IDS`,
   `ADMIN_BALE_IDS`, `ALLOWED_BALE_IDS` (comma-separated numeric IDs — filled in
   step 5), `RATE_LIMIT_PER_HOUR` (default `10`) and `MAX_FILE_MB` (default `50`;
   the `/html` mirror total is 80% of it, and the per-platform cap still applies).
   No `WORKER_URL` is needed: `/setup` derives this Worker's public URL from the
   request itself.

4. **Register the webhook once per platform.** Deploying does not connect
   Telegram/Bale by itself — without this step the platform never delivers updates
   to the Worker, even with its secrets set. Replace `YOUR_WORKER_URL` with the
   deployed Worker's address (from step 2) and run the matching GET command for
   each platform you enabled in step 3. Each call goes through the Worker, so it
   needs no local network and no CLI. `/setup` is a **GET** endpoint — it returns
   404 for a POST. A successful answer looks like `{"ok":true,"result":true}`.

   ```bash
   # Telegram
   curl "https://YOUR_WORKER_URL/setup?platform=tg" \
     -H "X-Setup-Key: YOUR_TG_WEBHOOK_SECRET"

   # Bale (only if the BALE_* secrets are set)
   curl "https://YOUR_WORKER_URL/setup?platform=bale" \
     -H "X-Setup-Key: YOUR_BALE_WEBHOOK_SECRET"
   ```

   Run them again whenever a token or the Worker URL changes. Telegram's webhook
   is accepted at `/webhook` and checked against `X-Telegram-Bot-Api-Secret-Token`
   (401 on mismatch); Bale's lives at `/webhook/bale/<BALE_WEBHOOK_SECRET>`.

5. **Allow your own account with `/id` then `ADMIN_*_IDS`.** With no IDs set, the
   bot runs in private mode: it still answers `/id`, but unlisted users get no
   reply and trigger no outbound work. So: (a) message the bot `/id` and copy the
   numeric ID it answers; (b) add it as a **Variable** named `ADMIN_TG_IDS`
   (Telegram) and/or `ADMIN_BALE_IDS` (Bale) in **Settings → Variables and
   Secrets**, then **Deploy**; (c) message `/start` — the welcome text should
   arrive. `ALLOWED_*_IDS` lists additional non-admin users the same way.

1. **Add the platform secrets (required to activate a platform).** The setup page asks
   for nothing: `[vars]` in `wrangler.toml` is empty and `.dev.vars.example` has no
   uncommented names, because the Deploy button turns every such name into a
   **required** field and blocks the deploy until it is filled. So add the secrets
   **after** the deploy, under
   **Workers & Pages → your Worker → Settings → Variables and Secrets**
   (button **Add variable**, type **Secret**), or with
   `npx wrangler secret put <NAME>`. A platform becomes active only when **both** its
   token and webhook secret are set; set just one and that platform stays off.

   | Name | Value |
   | --- | --- |
   | `TG_BOT_TOKEN` *(secret, optional)* | Telegram bot token from @BotFather |
   | `TG_WEBHOOK_SECRET` *(secret, optional)* | any random string; checked in the `X-Telegram-Bot-Api-Secret-Token` header |
   | `BALE_BOT_TOKEN` *(secret, optional)* | Bale bot token from @BotFather |
   | `BALE_WEBHOOK_SECRET` *(secret, optional)* | any random string; part of Bale's webhook path |
   | `ADMIN_TG_IDS` *(variable, optional)* | comma-separated Telegram admin user IDs (`/id` shows yours) |
   | `ALLOWED_TG_IDS` *(variable, optional)* | comma-separated Telegram allowed user IDs |
   | `ADMIN_BALE_IDS` *(variable, optional)* | comma-separated Bale admin user IDs |
   | `ALLOWED_BALE_IDS` *(variable, optional)* | comma-separated Bale allowed user IDs |
   | `RATE_LIMIT_PER_HOUR` *(variable, optional, default `10`)* | per-user public-mode requests per hour |
| `MAX_FILE_MB` *(variable, optional, default `50`)* | largest file (MB) `/dl`, `/gh` and the `/html` mirror may hold; capped again per platform (Bale's official limit is unconfirmed, so the same 50 MB applies) |

   No `WORKER_URL` is needed during setup: `/setup` derives this Worker's public URL
   from the request itself, so it never asks you to enter an address that only exists
   after the first deploy.

   With no IDs configured the bot stays in private mode — it still answers `/id`, but
   unlisted users get no reply and trigger no outbound work.

2. **Register the webhooks once per platform (required).** Deploying does not connect
   Telegram/Bale by itself — without this step the platform never delivers updates to
   the Worker, even with its secrets set. Replace `YOUR_WORKER_URL` with the deployed
   Worker's address and run the matching command, for each platform you enabled in
   step 1. Each call goes through the Worker, so it needs no local network and no CLI.
   `/setup` is a **GET** endpoint — it returns 404 for a POST. The Worker derives the
   webhook URL from the request host, so no worker-URL secret needs to be configured
   first.

   ```bash
   # Telegram
   curl "https://YOUR_WORKER_URL/setup?platform=tg" \
     -H "X-Setup-Key: YOUR_TG_WEBHOOK_SECRET"

   # Bale (optional, only if the BALE_* secrets are set)
   curl "https://YOUR_WORKER_URL/setup?platform=bale" \
     -H "X-Setup-Key: YOUR_BALE_WEBHOOK_SECRET"
   ```

   Run them again whenever a token or the Worker URL changes. Telegram's webhook is
   accepted at `/webhook` and checked against `X-Telegram-Bot-Api-Secret-Token` (401 on
   mismatch); Bale's lives at `/webhook/bale/<BALE_WEBHOOK_SECRET>`.

## Requirements

- **Node.js 22.12 or newer.** It is pinned in `.nvmrc` and in `package.json` `engines`,
  so Cloudflare Workers Builds — and therefore the Deploy Button — use it; `vitest` 5
  requires it. With an older local Node, run `nvm use 22` before `npm install`,
  `npm test` or `npm run deploy`.
- A Cloudflare account. On both deploy paths, Wrangler automatically provisions the
  KV namespace (the binding omits its id) and the queue on first deploy.

> ⚠️ **Important:** if the build fails with "Missing package", `Missing: vitest@… from
> lock file` or an integrity error, `package-lock.json` is out of date. Run `npm install`
> locally with Node 22 and commit the updated lock file before pushing — Cloudflare
> Builds runs a strict `npm ci` and does not fall back to `npm install`.

## Deploy with Wrangler (optional)

This path is an **alternative** to the button, for people who already use the CLI. It is
not needed for the one-click flow.

```bash
npm install
# Optional: deploy as-is works with no secrets. To enable a platform first:
npx wrangler secret put TG_BOT_TOKEN        # Telegram needs its webhook secret too
npx wrangler secret put TG_WEBHOOK_SECRET
npm run deploy
```

- The `BOT_KV` binding omits `id`/`preview_id` on purpose, so Wrangler automatically
  provisions and links a KV namespace in your account on `npm run deploy` (pin requires
  Wrangler `>= 4.45.0`; this repo locks `4.171.1`). A `<worker-name>-updates` queue is
  provisioned the same way on deploy. If you prefer an existing namespace, add its real
  `id`/`preview_id` to the binding in `wrangler.toml` yourself.
- Then run the same `/setup` calls as in step 2.

## Bale + Telegram simultaneously

The same Worker serves both messengers; Bale's Bot API is Telegram-compatible. Set the
`BALE_*` secrets from the table above and call `/setup?platform=bale` once (step 2);
Telegram with its own token and secret is registered by `/setup?platform=tg`.

- Both platforms use the same `/setup` endpoint — Telegram uses `?platform=tg` (→ `/webhook`), Bale `?platform=bale` (→ `/webhook/bale/<BALE_WEBHOOK_SECRET>`).
- Bale's `setWebhook` accepts only a `url` (its docs define no secret-token header), so the Bale secret is part of the webhook path. Updates to any other Bale path get 401. The secret is in the URL, so it can appear in request logs.
- Bale supports webhook ports 443 and 88; the Worker uses 443.
- Each platform has its own token, secret, and webhook; command handlers are shared.
- Note: the `/tg` command reads from `t.me/s` (Telegram's public preview); it does not cover Bale channels.

## Background processing

The webhook checks the request, puts the command on a Cloudflare Queue and returns 200 at once, so slow downloads never hold the webhook open. The queue consumer runs the command and sends a short "processing" message first. The queue is named `<worker-name>-updates` and provisioned by the Deploy to Cloudflare button, or created once in the dashboard for a manual deploy. A queue can have only one consumer, so each deployed Worker needs its own queue: when the Deploy Button names the Worker after the fork (for example `helperbot4`), set both queue blocks in `wrangler.toml` to `<worker-name>-updates` before deploying — reusing another Worker's queue fails with error 11004 ("already has a consumer").

- A redelivered update (same platform and `update_id`) is not run again once it has finished. This uses `BOT_KV`; without the namespace, every delivery runs.
- A command that fails is answered with a Persian error message by the handler (best effort — a failed reply is logged, not rethrown) and then acknowledged. The queue does not run it again, so a file is never sent twice because a later reply failed.
- Only an exception that escapes the command handler — for example a reply that cannot be sent on `/id`, or the Worker dying before the message is acked — is retried, after 10 s and 20 s; the third delivery is acknowledged (`MAX_ATTEMPTS = 3` in `src/index.js`).
- `max_retries = 3` in `wrangler.toml` is a backstop for a consumer that dies before it can ack; it does not add a fourth run of a command the handler already answered.
- If a delivery dies mid-command (CPU/memory kill), the "processing" message is not repeated, and the next attempt answers with a failure note instead of running the command again — so a file is never sent twice. The same failure note is sent when the last delivery throws.
- Each consumer invocation handles one update (`max_batch_size = 1`).
- If the queue is unavailable, the webhook returns 503 so the messenger redelivers the update.

## Access control

- **Modes** (stored in Workers KV, per platform, switched without redeploying): `private` (default) serves only admins and allowed users; unlisted users get no reply. `public` serves everyone.
- **Who is who**: `ADMIN_TG_IDS`, `ALLOWED_TG_IDS`, `ADMIN_BALE_IDS`, `ALLOWED_BALE_IDS` (comma-separated IDs), set after deploy in **Settings → Variables and Secrets** — not in `wrangler.toml` `[vars]`, which stays empty on purpose (see step 1). `keep_vars = true` in `wrangler.toml` keeps these dashboard values across later deploys; remove it and you must store them as Secrets or in `[vars]` instead. Admins are always allowed. Send `/id` to the bot to see your ID; it works in both modes.
- **Admin commands**: `/mode` shows the mode, `/mode public` and `/mode private` change it.
- **Public mode**: each non-admin gets `RATE_LIMIT_PER_HOUR` requests per hour (default 10) for `/dl`, `/html`, `/tg` and `/gh`. `/dl` and `/html` refuse localhost, private IP ranges and the Worker's own hostname, including after redirects.
- **Setup**: the `BOT_KV` binding in `wrangler.toml` omits its namespace id, so Wrangler automatically provisions and links a namespace in your account on deploy; add a real `id`/`preview_id` only if you want to pin an existing namespace. Workers KV Free allows 1,000 writes per day (checked on Cloudflare's limits page), and both dedupe and public-mode rate limiting write per command, so a busy bot will need the Paid plan.
- **Plans**: Queues on Workers Free allow 10,000 operations per day with 24 h retention; each update uses about 3 operations. The Workers Free CPU limit is 10 ms per request, which `/html`, `/tg` and `/dl` may exceed on large pages. Workers Paid lifts both limits. Check the current numbers before you deploy.

## Structure

```
src/
  index.js        # webhook + /setup + queue consumer
  lib/
    dispatch.js   # run one update: access, rate limit, command routing
    access.js     # private/public mode, admin/allowed lists, rate limit
    net.js        # checked fetch (redirects, SSRF guard, size caps)
    platforms.js  # per-platform config (token, secret, API, webhook path)
    telegram.js   # Bot API client (sendText/sendDocumentBytes)
    util.js       # parseCommand, decodeHtml, safeName, safeEqual
    constants.js  # MAX_ATTEMPTS and other shared tuning
  handlers/       # dl.js html.js tg.js gh.js
scripts/set-webhook.js   # register a webhook from the CLI (npm run deploy:webhook)
test/                    # vitest suite
```

## Notes & limitations

- **HTML mirror**: stores the HTML/CSS/JS pages of the same domain; images and media are not stored and links are not rewritten (rewriting links is not supported yet). The number is the maximum number of HTML pages saved (1–10), not a crawl depth; CSS/JS assets do not use up the page quota and are fetched after the pages with whatever budget remains — at most 30 fetches per run (redirects and failures included) and at most 80% of the file cap (default 50 MB, so 40 MB). Pages without an extension are stored as `<path>/index.html` so the mirror opens in a browser.
- **/tg**: uses the public preview `t.me/s/<channel>`; private channels cannot be read. It returns the newest N messages (1–100), oldest first, reading older pages with `?before=` (at most 8 pages per command). Media-only posts are skipped; when fewer text messages are found, or the oldest ones are dropped to stay under the free-plan ceiling of 50 subrequests per invocation, the reply says so.
- **Size/limits**: one file is capped at 50 MB by default (override with `MAX_FILE_MB`; the `/html` total is 80% of that), `/html` makes at most 30 fetches, `/tg` reads at most 8 pages, and free-plan Workers allow 50 subrequests per invocation. Very large files may still fail on CPU/memory.
- **/gh**: downloads the repository's default branch from `codeload.github.com/<owner>/<repo>/zip/HEAD` (or a given `owner/repo` from a github.com URL). No API call is made, so `master`, `develop` and other default branches all work. A 404 answers "repo not found or private".
- **SSRF guard**: the private/self-hosted target block applies **only in public mode**. In private mode the allow-listed users are trusted, so `/dl` and `/html` fetch whatever URL they give it.

## Local development

```bash
cp .dev.vars.example .dev.vars   # then fill in the values you need locally
npm ci
npm run dev                      # wrangler dev
npm test
```

## Registering a webhook from the CLI (optional)

`/setup` (step 2 above) is the recommended path. The script does the same from
your machine and needs the webhook secret for **both** platforms:

```bash
# Telegram
TG_BOT_TOKEN=... WORKER_URL=https://<worker>.workers.dev TG_WEBHOOK_SECRET=... npm run deploy:webhook

# Bale
PLATFORM=bale BALE_BOT_TOKEN=... BALE_WORKER_URL=https://<worker>.workers.dev BALE_WEBHOOK_SECRET=... npm run deploy:webhook
```

It exits non-zero and prints the API answer when registration fails.

## Troubleshooting

- **The bot does not reply.** Check, in order: (1) the toggle next to your
  `<worker>.workers.dev` address under **Domains** is on — an off toggle means
  webhook posts never reach the Worker; (2) `/setup` was run (step 2) and
  answered `ok:true`; (3) `getWebhookInfo` for the bot points at this Worker;
  (4) `npx wrangler tail` shows `POST /webhook...` arriving when you message it.
- **`/start` gets no reply in private mode.** You are not on an allow-list yet.
  Send `/id` (answered for everyone), then add your ID as `ADMIN_<PLATFORM>_IDS`
  in **Settings → Variables and Secrets**.
- **Deploy fails with error 11004** ("queue already has a consumer"). Rename this
  Worker's queue to `<worker-name>-updates` in both blocks of `wrangler.toml`.
- **"پردازش ناموفق بود" (processing failed).** The run hit a CPU/memory limit or
  died mid-command; the bot answers instead of staying silent or resending.
  Retry with a smaller file/page count.
