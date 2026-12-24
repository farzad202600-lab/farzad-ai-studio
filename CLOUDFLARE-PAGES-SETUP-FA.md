# راه‌اندازی رایگان استودیو هوش مصنوعی فرزاد روی Cloudflare Pages

این راهنما همان مخزن اصلی `farzad202600-lab/farzad-ai-studio` و شاخه `main` را به Cloudflare Pages متصل می‌کند؛ مخزن یا نسخه نرم‌افزاری موازی لازم نیست.

## تنظیمات ساخت
- Framework preset: **None**
- Production branch: **main**
- Build command: **exit 0**
- Build output directory: **.**
- Root directory: خالی (ریشه مخزن)

فایل `wrangler.toml` در ریشه مخزن، خروجی ریشه و تاریخ سازگاری Worker را مشخص می‌کند. پوشه `functions/api` مسیرهای API را در Cloudflare فراهم می‌کند.

## متغیرها و اسرار سرور
در تنظیمات پروژه Cloudflare Pages، بخش Settings → Variables and Secrets، این مقادیر را وارد کنید. مقادیر واقعی را فقط از داشبورد امن خودتان بردارید؛ هیچ کلیدی را در GitHub یا داخل کد قرار ندهید.

متغیرهای معمولی:
- `SUPABASE_URL`
- `SUPABASE_ANON_KEY`
- `STUDIO_GENERATION_ENABLED` = `false`
- `STUDIO_VIDEO_GENERATION_ENABLED` = `false`
- `STUDIO_IMAGE_TO_VIDEO_ENABLED` = `false`
- `OPENAI_IMAGE_MODEL` (در صورت نیاز؛ مقدار پیش‌فرض کد استفاده می‌شود)

فقط به‌صورت **Secret**:
- `SUPABASE_SERVICE_ROLE_KEY`
- `OPENAI_API_KEY`
- `FAL_KEY`

کلید service-role را هرگز در فرم سایت، GitHub، یا متغیر عمومی قرار ندهید. تا پایان آزمون‌های محیط آزمایشی، سه پرچم تولید باید روی `false` بمانند.

## مسیرهای API
رابط سایت از مسیرهای `/api/*` استفاده می‌کند. Cloudflare Pages آن‌ها را با فایل‌های `functions/api/*.js` اجرا می‌کند. برای حفظ سازگاری انتشار قدیمی، `netlify.toml` نیز مسیرهای `/api/*` را به توابع Netlify هدایت می‌کند.

## بررسی پس از انتشار
1. صفحه اصلی را باز کنید.
2. مسیر `/api/health` را باز کنید؛ پاسخ JSON با `ok: true` باید دیده شود.
3. وجود `supabaseConfigured: true` فقط نشان می‌دهد متغیرهای لازم سرور تعریف شده‌اند؛ به‌تنهایی سلامت کامل ورود یا پایگاه داده را ثابت نمی‌کند.
4. ورود، مشاهده اعتبار و کتابخانه رسانه را با یک حساب آزمایشی بررسی کنید.
5. تا وقتی همه آزمون‌ها موفق نشده‌اند، تولید تصویر و ویدئو را فعال نکنید.

## نکته هزینه
طرح رایگان Cloudflare محدودیت مصرف دارد؛ استفاده از Functions سهمیه درخواست روزانه دارد. این راه‌اندازی هزینه‌ای را به‌صورت خودکار فعال نمی‌کند، اما مصرف بیش از سهمیه رایگان ممکن است به محدودیت سرویس منجر شود. قبل از انتخاب هر گزینه پولی، باید تأیید صریح مالک گرفته شود.
