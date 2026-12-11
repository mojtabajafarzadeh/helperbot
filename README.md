# helperbot

A Telegram/Bale bot running on **Cloudflare Workers** — a bridge between your messenger and a set of online tools.

🇮🇷 فارسی: [README.fa.md](README.fa.md)

## Commands

| Command | What it does | Example |
| --- | --- | --- |
| `/dl <url>` | Download a file from a direct link | `/dl https://example.com/file.zip` |
| `/html <url> [pages]` | Offline website mirror (ZIP, wget-style) | `/html https://example.com 5` |
| `/tg <channel> [count]` | Read latest messages of a public channel | `/tg varzesh3 40` |
| `/gh <owner/repo>` | Download a GitHub repo (ZIP) | `/gh owner/repo` |

## Install & deploy

```bash
npm install

# 1. Set the secrets needed before deploy
npx wrangler secret put TG_BOT_TOKEN        # token from BotFather
npx wrangler secret put TG_WEBHOOK_SECRET   # any random string

# 2. Deploy — this creates the worker and prints its URL
npm run deploy

# 3. Now set the worker URL secret with the URL printed above
npx wrangler secret put WORKER_URL          # e.g. https://helperbot.<subdomain>.workers.dev

# 4. Connect the Telegram webhook (via the worker — no local network needed)
curl -H "X-Setup-Key: <TG_WEBHOOK_SECRET>" \
  "https://helperbot.<subdomain>.workers.dev/setup?platform=tg"
```

> The worker accepts the webhook at `/webhook` and verifies the
> `X-Telegram-Bot-Api-Secret-Token` header, returning 401 on mismatch.

## Bale + Telegram simultaneously

The same worker serves both messengers. Bale's Bot API is Telegram-compatible.

```bash
# Bale-specific secrets
npx wrangler secret put BALE_BOT_TOKEN          # token from Bale @BotFather
npx wrangler secret put BALE_WEBHOOK_SECRET
npx wrangler secret put BALE_WORKER_URL         # same worker URL

# Deploy (if you haven't after changes)
npm run deploy

# Bale webhook (via the worker — no local network needed)
curl -H "X-Setup-Key: <BALE_WEBHOOK_SECRET>" \
  "https://helperbot.<subdomain>.workers.dev/setup?platform=bale"
```

- Both platforms use the same `/setup` endpoint — Telegram uses `?platform=tg` (→ `/webhook`), Bale `?platform=bale` (→ `/webhook/bale/<BALE_WEBHOOK_SECRET>`).
- Bale's `setWebhook` accepts only a `url` (its docs define no secret-token header), so the Bale secret is part of the webhook path. Updates to any other Bale path get 401. The secret is in the URL, so it can appear in request logs.
- Bale supports webhook ports 443 and 88; the Worker uses 443.
- Each platform has its own token, secret, and webhook; command handlers are shared.
- Note: the `/tg` command reads from `t.me/s` (Telegram's public preview); it does not cover Bale channels.

## Background processing

The webhook checks the request, puts the command on a Cloudflare Queue and returns 200 at once, so slow downloads never hold the webhook open. The queue consumer runs the command and sends a short "processing" message first.

```bash
npx wrangler queues create helperbot-updates   # once, before deploy
```

- A redelivered update (same platform and `update_id`) is not run again once it has finished. This uses `BOT_KV`; without the namespace, every delivery runs.
- A failed run is retried twice (after 10 s and 20 s), then dropped.
- Each consumer invocation handles one update (`max_batch_size = 1`).
- If the queue is unavailable, the webhook returns 503 so the messenger redelivers the update.

## Access control

- **Modes** (stored in Workers KV, per platform, switched without redeploying): `private` (default) serves only admins and allowed users; unlisted users get no reply. `public` serves everyone.
- **Who is who**: `ADMIN_TG_IDS`, `ALLOWED_TG_IDS`, `ADMIN_BALE_IDS`, `ALLOWED_BALE_IDS` in `wrangler.toml` `[vars]` (comma-separated IDs). Admins are always allowed. Send `/id` to the bot to see your ID; it works in both modes.
- **Admin commands**: `/mode` shows the mode, `/mode public` and `/mode private` change it.
- **Public mode**: each non-admin gets `RATE_LIMIT_PER_HOUR` requests per hour (default 10) for `/dl`, `/html`, `/tg` and `/gh`. `/dl` and `/html` refuse localhost, private IP ranges and the Worker's own hostname, including after redirects.
- **Setup**: create the KV namespace with `npx wrangler kv namespace create BOT_KV` and uncomment the `[[kv_namespaces]]` block in `wrangler.toml`. Workers KV Free allows 1,000 writes per day (checked on Cloudflare's limits page), and both dedupe and public-mode rate limiting write per command, so a busy bot will need the Paid plan.
- **Plans**: Queues on Workers Free allow 10,000 operations per day with 24 h retention; each update uses about 3 operations. The Workers Free CPU limit is 10 ms per request, which `/html`, `/tg` and `/dl` may exceed on large pages. Workers Paid lifts both limits. Check the current numbers before you deploy.

## Structure

```
src/
  index.js              # webhook entry + command routing
  lib/
    telegram.js         # messenger API client (sendMessage/sendDocument)
    util.js             # command parsing, decodeHtml, helpers
  handlers/
    dl.js               # /dl
    html.js             # /html (crawl + zip with fflate)
    tg.js               # /tg (t.me/s scraping)
    gh.js               # /gh (codeload)
```

## Notes & limitations

- **HTML mirror**: only same-origin HTML pages + internal links are crawled. The number is the maximum number of HTML pages saved (1–10), not a crawl depth; CSS/JS assets found on those pages are saved too and do not use up one of the requested pages — they are fetched after the pages, with whatever is left of the fetch budget, so a page full of stylesheets cannot starve the crawl. Each run makes at most 30 fetches (redirects and failures included) and stores at most 40 MB, staying within the Workers Free subrequest limit of 50 per invocation. Images/media are not crawled and internal links are not rewritten in the HTML (v2).
- **/tg**: uses the public preview `t.me/s/<channel>`; private channels cannot be read. It returns the newest N messages (1–100), oldest first, reading older pages with `?before=` (at most 8 pages per command). Posts without text are skipped and line breaks are kept.
- **Size/limits**: free Workers have response-size and execution-time limits; very large files may fail.
- **/gh**: downloads the repository's default branch from `codeload.github.com/<owner>/<repo>/zip/HEAD`. No API call is made, so `master`, `develop` and other default branches all work.
