# تسليم المقر — ١٢ ديسمبر ٢٠٢٦

آخر commit على `main`: **`b031c82`** — `2026-12-12T12:40:53Z`. الخدمة الحية على **`b031c82` · Live** (`srv-dcd5c0sipgvc73abag30`، الرفعة `dep-dcek1ql9fdbs73fcsdp0`).
**Auto-Deploy مقفول**: كل رفعة يدوية — Manual Deploy → Deploy latest commit. **`main` ≠ لايف لحد ما حد يدوس.**

## ١) متحقق — بدليل قابل لإعادة التشغيل

**أول صف نتيجة حقيقي اتكتب** (run `48975727277` · job `150636629142`، ١٤:٤٤:٢٦ EET):
```
{"ok":true,"handled":1,"command_id":75,"command":"إيه اللي واقف؟","result_ok":true,
 "output":"واقف 6 مهمة (6 Ready) · موافقات مستنية 0 · أقدمهم 2 يوم",
 "numbers":{"open_tasks":6,"by_status":{"Ready":6},"pending_approvals":0,"oldest_days":2},
 "result_message_id":142,"result_from":"E01","result_type":"ack","result_status":"Unread"}
```
- الجدول `office.agent_messages` · id **142** · نوع `ack` · حالة `Unread` · من `E01` · بيرد على الأمر **75**.

**المسارات الحية** (`$O` = `https://technolobia-office.onrender.com`):

| الأمر | المخرج |
|---|---|
| `curl -s $O/healthz` | `200 {"ok":true,"gate":"enabled"}` |
| `curl -s -X POST $O/auth/login-agent-exec` | `401 {"error":"unauthorized"}` (فحص المفتاح) |
| `curl -s -X POST $O/auth/login-agent-result` | `401` |
| `curl -s -X POST $O/auth/login-agent-run` | `401` |
| `curl -s $O/auth/login-agent-schema` | `401` |
| `curl -s $O/api/v1/office/commands` | `401` بوابة الستوديو (مش دليل على راوت) |

**المسار الشغال الوحيد هو `login-agent-exec`.** الباقي نسخ تطورية على main ومش مستخدمة.

## ٢) مبني ومش متحقق

- **الأوامر التلاتة التانية**: «مين شغال» · «آخر صفوف E01» · «شغّل مراجعة النشر» (الأخير بيرفض بنص) — موجودة في الكود، **واحد بس اللي اتنفذ فعليًا** («إيه اللي واقف»).
- **قعدة الوكلاء على المكاتب** و**الفاصل**: مفيش صورة ٣٩٠ النهاردة، مش مقيسين.
- **`select=*` في `readOfficeTasks`** (سطر ١٥٦ من `login-agent-command`) — عيب تصميم مسجّل، مش متصلح.

## ٣) مش مبني خالص

بوابة موافقة للأوامر اللي بتغيّر الإنتاج · الأرقام جوه المقر (proxy) · الموافقات من جوه المقر · بوابة الصلاحيات (٤ أرقام) · LibreChat جوه المقر.

## ٤) القيود والفرق بين السكيماين (اللي كان بيخلي الكود يرجع فاضي)

```
agent_messages_message_type_check  →  owner_command · alert · handoff · ack · data_sync · conflict_lock · review_request
agent_messages_status_times_check  →  Unread(read_at NULL, executed_at NULL) · Read(read_at NOT NULL) · Executed(الاثنين NOT NULL)
agent_messages_handoff_needs_task  →  handoff/review_request لازم task_id
agent_messages_ack_ref_check       →  ack لازم payload فيه in_reply_to
```
- `public.agent_messages` → `404 PGRST205` (مش موجودة) · `office.agent_messages` → موجودة وممنوعة على anon (`42501`).
- `public.office_tasks` → `200` وفيها `assigned_agent` · `office.office_tasks` → `42501`، و`assigned_agent` عليه `42703`.
- **الباص في `office`، صفوف المهام في `public`.** راوت `login-agent-exec` بيستخدم `publicHeaders()` لقراءة المهام و`headers()` للباص.

## ٥) أول خطوة للوكيل اللي بعده

**افتح `login-agent-exec/route.ts` وانقل التلات أوامر الباقية من النسخ القديمة، وبعدين شيل المسارات الميتة (`login-agent-command` · `login-agent-run` · `login-agent-result`) في كوميت واحد** — كل واحدة منها كانت محاولة على نفس الطريق، والصح واحد بس.

**قاعدة اتعلمناها النهاردة:** محرر GitHub بيفشل في استبدال ملف ١٧ كيلو بعد أول تعديل؛ الحل اللي نجح: **ملف جديد** بدل تعديل القديم.
