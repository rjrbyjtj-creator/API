# UI-TARS Launch Manager

سرویس مستقل Node.js + Express + TypeScript برای روشن‌کردن Worker مدل UI-TARS روی Kaggle GPU و ارائه API سازگار با OpenAI.

> این مخزن مستقل است و به کد یا مخازن پلتفرم اصلی دست نمی‌زند. Notebook آزمایشی اصلی شما نیز دست‌نخورده می‌ماند.

## رفتار اولین درخواست
وقتی Worker خاموش باشد، اولین درخواست به `/v1/chat/completions` اجرای Kernel جداگانه Kaggle با شناسه `yjtjrjrb/ui-tars-auto-worker` را آغاز می‌کند. همان درخواست تا آماده‌شدن مدل در Render منتظر می‌ماند و سپس به مدل فرستاده می‌شود (حداکثر انتظار پیش‌فرض ۵۰ دقیقه). اگر مدل تا آن زمان آماده نشود، پاسخ `503 MODEL_START_TIMEOUT` برمی‌گردد.

برای اینکه درخواست اولیه قطع نشود، سرویس فراخواننده نیز باید timeout کافی داشته باشد. Render حداکثر زمان پاسخ HTTP بسیار طولانی‌تری از timeoutهای معمول کلاینت‌ها دارد.

این معماری ۲۴/۷ تضمین‌شده نیست؛ Kaggle سهمیه GPU و محدودیت اجرای Kernel دارد. اجرای تمیز Worker هر بار llama.cpp را build و مدل را دانلود می‌کند.

## فایل‌ها
- `src/server.ts`: API، احراز هویت، شروع Kaggle، انتظار برای آماده‌شدن، callbackها و proxy
- `kaggle/worker.py`: اسکریپت GPU برای llama-server و Cloudflare Tunnel
- `kaggle/kernel-metadata.json`: تنظیمات Kernel جداگانه و جدید
- `Dockerfile`: Node.js + Kaggle CLI
- `render.yaml`: تنظیمات Blueprint در Render

## تنظیمات Render
Runtime را Docker انتخاب کنید و Environment Variables زیر را بسازید:

| Key | مقدار |
|---|---|
| `KAGGLE_API_TOKEN` | توکن API از Kaggle Settings → API |
| `KAGGLE_KERNEL_ID` | `yjtjrjrb/ui-tars-auto-worker` |
| `WORKER_SHARED_SECRET` | رشته تصادفی قوی |
| `API_KEY` | کلید API که سرویس فراخواننده استفاده می‌کند |
| `KAGGLE_RUN_TIMEOUT_SECONDS` | `42000` |
| `STARTUP_WAIT_MS` | `3000000` (۵۰ دقیقه) |

Render متغیر `PORT` را خودش تنظیم می‌کند.

## ساخت Kernel جدید در Kaggle (قبل از اولین درخواست)
برای اینکه بتوانید Secrets را روی Kernel تنظیم کنید، یک Notebook جدید در Kaggle بسازید و عنوان آن را دقیقاً `ui-tars-auto-worker` بگذارید. آدرس آن باید به شکل `https://www.kaggle.com/code/yjtjrjrb/ui-tars-auto-worker` باشد. Notebook آزمایشی قدیمی `notebook115fe72e9b` را تغییر ندهید.

در Kernel جدید از Add-ons → Secrets این دو مورد را اضافه کنید:
- `RENDER_CALLBACK_URL`: آدرس عمومی سرویس Render، بدون اسلش انتهایی
- `WORKER_SHARED_SECRET`: دقیقاً همان مقدار Render

فایل‌های این مخزن در اولین درخواست به‌صورت خودکار با Kaggle CLI روی همین Kernel آپلود و اجرا می‌شوند.

## Endpoints
- `GET /health`
- `GET /admin/status` (با Bearer API_KEY)
- `POST /admin/launch` (با Bearer API_KEY)
- `POST /v1/chat/completions` (با Bearer API_KEY)
- `POST /v1/ui-tars/act` و `/v1/ui-tars/ground` (alias)
- Callback داخلی: `/internal/worker/ready` و `/internal/worker/heartbeat`

## Deploy
در Render یک Web Service از همین Repository بسازید، Runtime = Docker و Health Check Path = `/health`. قبل از Deploy متغیرهای محرمانه را وارد کنید.
