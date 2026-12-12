# تسليم المقر — ١٢ ديسمبر ٢٠٢٦

آخر commit على `main`: **`aac155f`** — `2026-12-12T12:06:52Z` (`fix(office): read task rows from public, keep the bus in office`).
الخدمة الحية: `https://technolobia-office.onrender.com` — Render `srv-dcd5c0sipgvc73abag30`.
**Auto-Deploy مقفول على الخدمة** (`Auto-Deploy has been disabled to prevent accidental deploys`)، فكل رفعة يدوية: Manual Deploy → Deploy latest commit. **`main` ≠ لايف لحد ما حد يدوس.**

## مسارات مقيسة، بالأمر نفسه

`$O` = `https://technolobia-office.onrender.com`

| الأمر | المخرج |
|---|---|
| `curl -s $O/healthz` | `200 {"ok":true,"gate":"enabled"}` |
| `curl -s $O/auth/login-agent-command` | `401 {"error":"unauthorized"}` (فحص مفتاح الوكيل، مش بوابة الستوديو) |
| `curl -s $O/auth/login-agent-tasks` (GET) | `405` — الراوت POST فقط، يعني موجود |
| `curl -s $O/api/v1/office/commands` | `401 {"error":"Studio access token required..."}` — البوابة بترد قبل الراوتينج، فالمسار ده مش دليل على وجود أو غياب أي راوت |
| `curl -s $O/office` | `401` نفس بوابة الستوديو |

## ١) متحقق

- راوت المنفّذ `src/app/auth/login-agent-command/route.ts` موجود على `main` ومنشور (قبل التعديل: `md5 383f37b4b228620c63fd9b23535f9942` = نسخة `main`).
- العميل اللي بينده موجود: `.github/workflows/office-agent-commands.yml`.
- كتابة الصفوف من `/auth/login-agent-tasks` شغالة: صفوف E01–E05 النهاردة اتكتبت عن طريقها.
- الـschedule على `cron: "*/5 * * * *"` موجود على `main`.
- **مكان صفوف المهام:** `src/app/auth/login-agent-tasks/route.ts` بيقول في تعليقه «public.office_tasks» وبيستعلم `rest/v1/office_tasks` **من غير** بروفايل `office`، يعني الصفوف في **`public.office_tasks`**.

## ٢) مبني ومش متحقق

- **أربع أوامر بالاسم** (إيه اللي واقف · مين شغال · آخر صفوف E01 · شغّل مراجعة النشر) — منشورة في `aac155f`، **وصفر تشغيلات وصفر صفوف نتيجة**. Actions لسه ١٣ run قديم، آخرهم `48965771594` من `10:55:47Z` فاشل. الـ`Run workflow` من الواجهة ما استجابش لتلات محاولات.
- **رفض الأمر الخامس** (بيغيّر الإنتاج) مكتوب كصف نتيجة بنفس مسار الكتابة — مش متحقق، نفس السبب.
- **قعدة الوكلاء على المكاتب** و**الفاصل**: مفيش صورة ٣٩٠ النهاردة، فمش مقيسين. كوميتات المشهد الأخيرة (`ce435c8`, `2acf392`, `49819ae`, `5a5dc7f`) بتخص الشيبس والزوم والفوكس، مش القعدة ولا الفاصل.

## ٣) مش مبني خالص

- بوابة موافقة للأوامر اللي بتغيّر الإنتاج (بترفض وبتتسجل، مفيش مسار موافقة).
- الأرقام جوه المقر (proxy) · الموافقات من جوه المقر · بوابة الصلاحيات (كود ٤ أرقام) · LibreChat جوه المقر.

## ٤) `public` مقابل `office` — الفرق كله، بالدليل

الاستعلامات بمفتاح `publishable` (نفس اللي الشاشة بتستخدمه)، `$U` = `https://owtyisonvbcskfzvlznw.supabase.co/rest/v1`.

| الاستعلام | المخرج |
|---|---|
| `GET $U/office_tasks?select=*&limit=1` + `Accept-Profile: public` | `200` — ١٢ عمود: `asset_ref, assigned_agent, created_at, id, is_test, measured_value, owner_account, result_summary, source_url, status, title, updated_at` |
| `GET $U/office_agents?select=*&limit=1` + `public` | `200` — `agent_id, is_test, last_seen, name, role, state` |
| `GET $U/approval_requests?select=*&limit=1` + `public` | `200` — (فاضي، الأعمدة مش ظاهرة من صف فاضي) |
| `GET $U/agent_messages?select=*&limit=1` + `public` | `404 PGRST205` — «Could not find the table 'public.agent_messages'» يعني **مش موجودة في public خالص** |
| `GET $U/agent_messages?select=...&order=id.desc` + `office` | `401 42501 permission denied for table agent_messages` — يعني **موجودة في office** ومش مقروءة بالمفتاح العام |
| `GET $U/office_tasks?select=*&limit=1` + `office` | `401 42501 permission denied for table office_tasks` |
| `GET $U/office_tasks?select=...&assigned_agent=eq.E05` + `office` | `400 42703 column office_tasks.assigned_agent does not exist` |

**الخلاصة:** جدولين بنفس الاسم في سكيماين مختلفين.
- **الباص** (`agent_messages`) في **`office`** فقط — مفيش نسخة في `public`.
- **صفوف المهام** (`office_tasks`) اللي المقاعد بتكتبها في **`public`** — وهي اللي فيها `assigned_agent`.
- أي استعلام على `office_tasks` ببروفايل `office` بيرجع `42501`/`42703`، ولو الكود بيبلع الخطأ بيرجع **فاضي** والنظام يقول «تمام». ده تفسير «صفر صفوف» اللي شفناه.

**الإصلاح في `aac155f`:** مجموعتين headers — `headers()` (office) للباص، و`publicHeaders()` (`Accept-Profile: public`) لقراءات `office_tasks` و`approval_requests`. ولو الاستعلام فشل، الأمر بيرجع صف نتيجة فيه **كود الخطأ ونصه**، مش قائمة فاضية.

## ٥) أول خطوة للوكيل اللي بعدي

**شغّل `office-agent-commands.yml` مرة واحدة (Run workflow)، وابعت صف النتيجة أو نص رفض القاعدة بالحرف** — كل حاجة فوق مستنية أول تشغيل واحد.
