# تسليم المقر — ١٢ ديسمبر ٢٠٢٦

آخر commit على `main`: **`2f6645b`** — `2026-12-12T11:55:25Z` (`chore(office): turn the command reader schedule on`).
الخدمة الحية: `https://technolobia-office.onrender.com` — Render `srv-dcd5c0sipgvc73abag30`، الرفعة `dep-dceje4egekts73c39q90` على `2f6645b`، **Live** الساعة ١٤:٠١ EET.
**Auto-Deploy مقفول على الخدمة** (`Auto-Deploy has been disabled to prevent accidental deploys`)، فكل رفعة يدوية: Manual Deploy → Deploy latest commit.

## مسارات مقيسة، بالأمر نفسه

| الأمر | المخرج |
|---|---|
| `curl -s $O/healthz` | `200 {"ok":true,"gate":"enabled"}` |
| `curl -s $O/auth/login-agent-command` | `401 {"error":"unauthorized"}` (فحص مفتاح الوكيل، مش بوابة الستوديو) |
| `curl -s $O/auth/login-agent-tasks` (GET) | `405` — الراوت POST فقط، يعني موجود |
| `curl -s $O/api/v1/office/commands` | `401 {"error":"Studio access token required..."}` — البوابة بترد قبل الراوتينج، فالمسار ده مش دليل على وجود أو غياب أي راوت |
| `curl -s $O/office` | `401` نفس بوابة الستوديو |

`$O` = `https://technolobia-office.onrender.com`.

## ١) متحقق

- راوت المنفّذ `src/app/auth/login-agent-command/route.ts` **موجود على main ومنشور**: قبل التعديل كان `md5 383f37b4b228620c63fd9b23535f9942` مطابق لنسخة main، وبعد الرفعة الخدمة بقت على `2f6645b` وحالتها Live.
- العميل اللي بينده: `.github/workflows/office-agent-commands.yml` موجود في الريبو.
- كتابة الصفوف من `/auth/login-agent-tasks` شغالة: صفوف E01–E05 النهاردة اتكتبت عن طريقها (من تشغيلات النهاردة).
- الـschedule على `cron: "*/5 * * * *"` موجود على main (سطر ١٧ من الملف من GitHub API).

## ٢) مبني ومش متحقق

- **أربع أوامر بالاسم** في الراوت: «إيه اللي واقف» · «مين شغال» · «آخر صفوف E01» · «شغّل مراجعة النشر». الكود على main ومنشور، **بس مفيش تشغيل واحد اتنفذ**: الـActions لسه ١٣ run قديم، آخرهم `48965771594` من `10:55:47Z` فاشل. **صفر صفوف نتيجة اتكتبت من المنفّذ.**
- **رفض الأمر الخامس** (اللي بيغيّر حاجة على الإنتاج) مكتوب في الكود كصف نتيجة بنفس مسار الكتابة — ومش متحقق برضه لنفس السبب.
- **قعدة الوكلاء على المكاتب** و**الفاصل** في المشهد: مفيش صورة ٣٩٠ في الجولة دي، فمش مقيسين. الكوميتات الأخيرة على المشهد (`ce435c8`, `2acf392`, `49819ae`, `5a5dc7f`) بتخص الشيبس والزوم والفوكس على ٣٩٠، مش القعدة ولا الفاصل.

## ٣) مش مبني خالص

- بوابة موافقة للأوامر اللي بتغيّر الإنتاج (الأمر بيترفض وبيتسجل، مفيش مسار موافقة).
- الأرقام جوه المقر (محتاجة proxy في الباك-إند).
- الموافقات من جوه المقر.
- بوابة الصلاحيات (كود ٤ أرقام).
- LibreChat جوه المقر.

## ٤) أعمدة وصلاحيات اتأكد إنها **مش** متاحة (سبب «الكود بيرجع فاضي والنظام بيقول تمام»)

| الاستعلام | المخرج |
|---|---|
| `GET /rest/v1/agent_messages?select=...&order=id.desc` بـ`Accept-Profile: office` ومفتاح publishable | `401 {"code":"42501","message":"permission denied for table agent_messages"}` |
| `GET /rest/v1/office_tasks?select=*&limit=1` بنفس البروفايل | `401 {"code":"42501","message":"permission denied for table office_tasks"}` |
| `GET /rest/v1/office_tasks?select=...&assigned_agent=eq.E05` بـ`Accept-Profile: office` | `400 {"code":"42703","message":"column office_tasks.assigned_agent does not exist"}` |
| نفس الاستعلام بـ`Accept-Profile: public` | `200` — وفيه `assigned_agent` فعلًا |

الخلاصة: `public.office_tasks` و`office.office_tasks` **مش نفس الشكل**، والمفتاح العام مبيقراش سكيما `office` خالص. أي كود بيفترض أسماء أعمدة على سكيما `office` بيرجع فاضي أو خطأ. عشان كده المنفّذ بقى بيقرا `select=*` ويستنتج عمود المقعد من الصف نفسه، ولو ملقاهوش بيطبع أسماء الأعمدة اللي شافها.

## ٥) أول خطوة للوكيل اللي بعدي

**شغّل `office-agent-commands.yml` مرة واحدة (Run workflow)، وابعت صف النتيجة أو نص رفض القاعدة بالحرف** — لأن كل حاجة فوق مبنية ومستنية أول تشغيل واحد بس.
