# إعدادات اتصال البوابة — ملاحظة تشغيلية

## الحقيقة اللي بتتكرر كعطل
إعدادات الاتصال (عنوان الـupstream، نوع الـadapter، البروفايلات) **بتتحفظ في حالة السيرفر لكل خدمة**،
في ملف `settings.json` داخل مجلد حالة التطبيق (`src/lib/studio/settings-store.ts`).
**مش في الكود، ومش في متغيرات البيئة، ومش في المستودع.**

يعني:
- أي خدمة جديدة (staging، نسخة تجريبية، سيرفر تاني) **بتبدأ بعنوان افتراضي `ws://localhost:18789`**
  حتى لو كل متغيرات البيئة مظبوطة.
- `UPSTREAM_ALLOWLIST` وحده مش كفاية: هو بيسمح بالـhost، لكن العنوان اللي التطبيق بيبعته
  جاي من الإعدادات المحفوظة.
- الحالة على القرص **مش بتتنقل** مع النشر، وبترجع للافتراضي لو المجلد اتمسح.

## الخطوة الصريحة لأي خدمة جديدة
1. سجّل دخول المالك على الخدمة.
2. `PUT /api/studio` بجلسة الدخول، بالجسم:
   `{"gateway":{"url":"wss://<upstream-host>","adapterType":"demo","profiles":{"demo":{"url":"wss://<upstream-host>","token":""}}}}`
3. أعد تحميل `/office` واضغط `Connect`، واقرا العدّاد من الشاشة.

## أعطال بتتشابه وبتتفرق في الـlog
- `refusing upstream connection: UPSTREAM_ALLOWLIST is empty in production` → المتغير مش متظبط.
- `refusing upstream connection to "<host>": host not in UPSTREAM_ALLOWLIST` → العنوان اللي التطبيق
  بيبعته غلط (غالبًا الافتراضي `localhost`)، مش المتغير.
- `Upstream gateway WebSocket error… WebSocket was closed before the connection was established`
  و`upstream closed code=1006` → البروكسي بيحاول فعلاً، والخدمة المجانية بتصحى. **محاولة تانية بتنجح.**
- `Gateway closed (4008)` على الشاشة = كود إغلاق من كودنا (`CONNECT_FAILED_CLOSE_CODE`)، مش HTTP ومش من Render.

## ملاحظة على الاختبار الآلي
حقن القيمة في حقل الواجهة برمجيًا **مش بيحدّث حالة React**، فالتطبيق بيفضل يبعت القيمة القديمة.
الطريق الموثوق: اكتب الإعداد من `PUT /api/studio` وأعد تحميل الصفحة.

## الافتراضي من البيئة (تعديل ١٠:٤٠)
الافتراضي بقى من متغيرات البيئة: **`GATEWAY_URL`** و**`GATEWAY_ADAPTER`** (واختياري **`GATEWAY_TOKEN`**).
- ملف الحالة **override** عليها، مش المصدر الوحيد.
- خدمة جديدة من غير ملف حالة: بتقرا العنوان من البيئة وبتشتغل من غير أي جلسة ولا ضغطة.
- الخدمة اللي عندها ملف حالة فيه `gateway` بتفضل على قيمته (الـoverride بيفوز).
- `render.yaml` بيعلن `GATEWAY_URL` (sync: false) و`GATEWAY_ADAPTER=demo`، فأي خدمة جديدة بتاخدهم.
