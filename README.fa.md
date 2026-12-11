# helperbot

ربات تلگرام/بله روی **Cloudflare Workers** — پلی بین پیام‌رسان و تعدادی ابزار آنلاین.

🇬🇧 English: [README.md](README.md)

## دستورات

| دستور | کار | مثال |
| --- | --- | --- |
| `/dl <لینک>` | دانلود مستقیم فایل | `/dl https://example.com/file.zip` |
| `/html <آدرس> [تعداد صفحه]` | میرور آفلاین سایت (ZIP، مثل wget) | `/html https://example.com 5` |
| `/tg <کانال> [تعداد پیام]` | خواندن آخرین پیام‌های کانال عمومی | `/tg varzesh3 40` |
| `/gh <owner/repo>` | دانلود ریپوی گیت‌هاب (ZIP) | `/gh owner/repo` |

## نصب و استقرار

```bash
npm install

# ۱. تنظیم سکرت‌های لازم قبل از deploy
npx wrangler secret put TG_BOT_TOKEN        # توکن از BotFather
npx wrangler secret put TG_WEBHOOK_SECRET   # یک رشته دلخواه

# ۲. استقرار — ورکر ساخته می‌شود و آدرس آن چاپ می‌شود
npm run deploy

# ۳. حالا آدرسی که در بالا چاپ شد را به‌صورت سکرت بگذار
npx wrangler secret put WORKER_URL          # مثلاً https://helperbot.<subdomain>.workers.dev

# ۴. اتصال وب‌هوک تلگرام (از طریق ورکر — بدون نیاز به شبکه محلی)
curl -H "X-Setup-Key: <TG_WEBHOOK_SECRET>" \
  "https://helperbot.<subdomain>.workers.dev/setup?platform=tg"
```

> ورکر وب‌هوک را در مسیر `/webhook` با هدر
> `X-Telegram-Bot-Api-Secret-Token` می‌پذیرد و در صورت عدم تطابق 401 می‌دهد.

## اتصال هم‌زمان بله (Bale) + تلگرام

همان ورکر به هر دو پیام‌رسان وصل می‌شود. API بله هم‌ساختار با تلگرام است.

```bash
# سکرت‌های مخصوص بله
npx wrangler secret put BALE_BOT_TOKEN          # توکن از @BotFather بله
npx wrangler secret put BALE_WEBHOOK_SECRET
npx wrangler secret put BALE_WORKER_URL         # همان آدرس ورکر

# استقرار (اگر هنوز بعد از تغییرات deploy نکرده‌اید)
npm run deploy

# وب‌هوک بله (از طریق ورکر — بدون نیاز به شبکه محلی)
curl -H "X-Setup-Key: <BALE_WEBHOOK_SECRET>" \
  "https://helperbot.<subdomain>.workers.dev/setup?platform=bale"
```

- هر دو پلتفرم از همان endpoint `/setup` استفاده می‌کنند — تلگرام با `?platform=tg` (→ `/webhook`) و بله با `?platform=bale` (→ `/webhook/bale/<BALE_WEBHOOK_SECRET>`).
- API بله برای `setWebhook` فقط `url` را می‌پذیرد و هدر secret ندارد؛ به همین دلیل secret بله در مسیر وب‌هوک قرار گرفته است. درخواست به هر مسیر دیگر بله 401 می‌گیرد. این secret در URL است و ممکن است در لاگ‌های درخواست ظاهر شود.
- پورت‌های وب‌هوک بله 443 و 88 هستند؛ ورکر از 443 استفاده می‌کند.
- هر پلتفرم توکن، رمز و وب‌هوک جدا دارد؛ هندلرهای دستورات مشترک‌اند.
- توجه: دستور `/tg` از `t.me/s` (پیش‌نمای عمومی تلگرام) می‌خواند؛ کانال‌های بله را پوشش نمی‌دهد.

## کنترل دسترسی

- **حالت‌ها** (در Workers KV و جدا برای هر پیام‌رسان ذخیره می‌شود و بدون deploy مجدد عوض می‌شود): `private` (پیش‌فرض) فقط به مدیران و کاربران مجاز پاسخ می‌دهد و به بقیه پاسخی داده نمی‌شود. `public` به همه پاسخ می‌دهد.
- **چه کسانی**: `ADMIN_TG_IDS`، `ALLOWED_TG_IDS`، `ADMIN_BALE_IDS` و `ALLOWED_BALE_IDS` در `[vars]` فایل `wrangler.toml` (شناسه‌ها با کاما جدا می‌شوند). مدیران همیشه مجازند. دستور `/id` شناسه شما را نشان می‌دهد و در هر دو حالت کار می‌کند.
- **دستورات مدیر**: `/mode` حالت فعلی را نشان می‌دهد؛ `/mode public` و `/mode private` حالت را عوض می‌کنند.
- **حالت عمومی**: هر کاربر غیرمدیر در ساعت `RATE_LIMIT_PER_HOUR` درخواست مجاز دارد (پیش‌فرض ۱۰) برای `/dl`، `/html`، `/tg` و `/gh`. `/dl` و `/html` به localhost، بازه‌های IP خصوصی و نام میزبان خود ورکر دسترسی نمی‌دهند، حتی بعد از redirect.
- **راه‌اندازی**: با `npx wrangler kv namespace create BOT_KV` فضای KV بسازید و بلاک `[[kv_namespaces]]` در `wrangler.toml` را از حالت کامنت خارج کنید. سقف نوشتن Workers KV در طرح رایگان ۱٬۰۰۰ بار در روز است؛ محدودیت نرخ در حالت عمومی برای هر درخواست شمرده‌شده یک کلید می‌نویسد.

## ساختار

```
src/
  index.js              # ورودی وب‌هوک + مسیریابی دستورات
  lib/
    telegram.js         # سرویس API تلگرام (sendMessage/sendDocument)
    util.js             # پارس دستور، decodeHtml، هلپرها
  handlers/
    dl.js               # /dl
    html.js             # /html (خزش + زیپ با fflate)
    tg.js               # /tg (اسکرپ t.me/s)
    gh.js               # /gh (codeload)
```

## نکات و محدودیت‌ها

- **میرور HTML**: فقط صفحات HTML هم‌دامنه + لینک‌های داخلی خزش می‌شوند (تعداد صفحه ۱ تا ۱۰). تصاویر/رسانه خزش نمی‌شوند و لینک‌های داخلی در HTML بازنویسی نمی‌شوند (v2).
- **/tg**: از پیش‌نمای عمومی `t.me/s/<channel>` استفاده می‌کند؛ کانال‌های خصوصی قابل خواندن نیستند.
- **حجم/محدودیت**: ورکرهای رایگان محدودیت اندازه پاسخ و زمان اجرا دارند؛ فایل‌های خیلی بزرگ ممکن است fail شوند.
- **/gh**: شاخه پیش‌فرض ریپو به‌صورت خودکار شناسایی می‌شود.
