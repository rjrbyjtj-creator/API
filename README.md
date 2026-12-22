# UI-TARS Launch Manager

سرویس مستقل Node.js + Express + TypeScript برای روشن‌کردن Worker مدل UI-TARS روی Kaggle GPU و ارائه API سازگار با OpenAI.

> این مخزن مستقل است و به کد یا مخازن پلتفرم اصلی دست نمی‌زند.

## نکته مهم درباره اولین درخواست
وقتی Worker خاموش باشد، اولین درخواست به `/v1/chat/completions` اجرای Notebook در Kaggle را آغاز می‌کند و پاسخ `503 MODEL_STARTING` همراه `Retry-After: 20` می‌دهد. بعد از آماده‌شدن Worker، درخواست را دوباره ارسال کنید. این نسخه درخواست اول را در حافظه نگه نمی‌دارد.

این معماری ۲۴/۷ تضمین‌شده نیست؛ Kaggle سهمیه GPU و محدودیت اجرای Notebook دارد. اجرای تمیز Notebook هر بار llama.cpp را build و مدل را دانلود می‌کند.

## فایل‌ها
- `src/server.ts`: API، احراز هویت، شروع Kaggle، callbackها و proxy
- `kaggle/worker.py`: اسکریپت GPU برای llama-server و Cloudflare Tunnel
- `kaggle/kernel-metadata.json`: تنظیمات Kernel فعلی Kaggle
- `Dockerfile`: Node.js + Kaggle CLI
- `render.yaml`: تنظیمات Blueprint در Render

## تنظیمات Render
Runtime را Docker انتخاب کنید و Environment Variables زیر را بسازید:

| Key | مقدار |
|---|---|
| `KAGGLE_API_TOKEN` | توکن API از Kaggle Settings → API |
| `KAGGLE_KERNEL_ID` | `yjtjrjrb/notebook115fe72e9b` |
| `WORKER_SHARED_SECRET` | رشته تصادفی قوی |
| `API_KEY` | کلید API که سرویس فراخواننده استفاده می‌کند |
| `KAGGLE_RUN_TIMEOUT_SECONDS` | `42000` |

Render متغیر `PORT` را خودش تنظیم می‌کند.

## تنظیمات Kaggle
در Notebook با شناسه `yjtjrjrb/notebook115fe72e9b` از Add-ons → Secrets این دو مورد را اضافه کنید:
- `RENDER_CALLBACK_URL`: آدرس عمومی سرویس Render، بدون اسلش انتهایی
- `WORKER_SHARED_SECRET`: دقیقاً همان مقدار Render

## Endpoints
- `GET /health`
- `GET /admin/status` (با Bearer API_KEY)
- `POST /admin/launch` (با Bearer API_KEY)
- `POST /v1/chat/completions` (با Bearer API_KEY)
- `POST /v1/ui-tars/act` و `/v1/ui-tars/ground` (alias)
- Callback داخلی: `/internal/worker/ready` و `/internal/worker/heartbeat`

## Deploy
در Render یک Web Service از همین Repository بسازید، Runtime = Docker و Health Check Path = `/health`. قبل از Deploy متغیرهای محرمانه را وارد کنید.
