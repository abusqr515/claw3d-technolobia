# DEFECTS — سجل عيوب الموقع

سجل واحد لعيوب hub و services والمكتب. كل بند معاه **الأمر والنتيجة** اللي بتثبته، عشان محدش يعيد القياس من الأول ولا حد ياخد رقم على كلام.

قواعد السجل:
- كل بند ليه رقم ثابت (`D-01`, `D-02`, …) وأولوية وحالة.
- مفيش بند من غير دليل قابل للتشغيل.
- الرقم اللي مش مقيس بيتكتب **«مش مقيس»** صريح، مش بيتاخد من حد.
- البند المقفول بيفضل في السجل بحالته، مش بيتشال.

---

## D-01 · P1 · أي قايمة بتوصّل للصفحات لازم تتولّد من المصدر، مش تتكتب بالإيد

**القاعدة:** السايت ماب والفهرس والأرشيف — أي قايمة بتوصّل للصفحات — لازم تتولّد من نفس المصدر اللي بيولّد الصفحات. القايمة المكتوبة بالإيد بتنسى، وبتنسى بصمت، والنتيجة شغل موجود على النت وجوجل مش شايفه.

**تلات حالات لنفس المرض، كلها ظهرت في ليلة واحدة:**

### (أ) فهرس `/articles` على hub — مفتوح
```
curl -sS https://technolobia-hub.pages.dev/articles | grep -o 'href="/articles/[^"]*"' | sort -u | wc -l
```
→ **35** لينك (قياس 12/12/2026 الساعة 02:31). ولا واحد من الخمس مقالات الجديدة موجود فيهم:
`internet-packages-prices-egypt` · `mobile-internet-prices-egypt` · `e3mel-mawqe3-benafsak` · `magraba-electronici-majani` · `safha-hobut-majaniya-vs-300`.

الصفحة الرئيسية كذلك: صفر لينك للخمسة.

### (ب) سايت ماب hub — اتحدّث في رفعة 02:10
```
curl -sS https://technolobia-hub.pages.dev/sitemap.xml | grep -o '<loc>' | wc -l
```
→ **96** الساعة 00:32 → **101** الساعة 02:31 بعد الرفعة (6 `<loc>` مضافين، 1 متشال).

**صفحات شغالة برّه الماب = ٣، مش ٤ ومش صفر.** القياس (12/12/2026 02:34):
```
for p in demo-crepes demo-grill demo-seafood; do
  printf '%s ' "$p"; curl -sSL -o /dev/null -w '%{http_code}\n' "https://technolobia-hub.pages.dev/menu/$p/"
done
```
→ `200 200 200` — التلاتة شغالة على hub.

```
grep -c demo-crepes  <(curl -sS https://technolobia-hub.pages.dev/sitemap.xml)   # 0
grep -c demo-crepes  <(curl -sS https://technolobia-services.pages.dev/sitemap.xml)  # 0
```
→ التلاتة **مش في ماب hub ولا ماب services**. و`/menus/` (وهي في الماب، 200) بتوصل للتلاتة بلينكات كاملة، يعني صفحات حقيقية متوصّلة داخليًا وجوجل مش شايفها من الماب.

**و`/pricing` مش من الناقص:** على hub بترجّع **301** إلى `https://technolobia-services.pages.dev/pricing`، والصفحة دي **موجودة** في ماب services.
```
curl -sS -o /dev/null -D - https://technolobia-hub.pages.dev/pricing   # 301 -> services/pricing (في الماب)
```

**تصحيح سابق:** كنت كتبت في نسخة أولى من السجل `demo-1..3` — دي كانت أسماء مختصرة من عندي مش المسارات الحقيقية. المسارات الصح هي اللي فوق.

### (ج) سايت ماب services — مفتوح (مقيس)
```
curl -sS https://technolobia-services.pages.dev/sitemap.xml | grep -o '<loc>' | wc -l          # 304
curl -sS https://technolobia-services.pages.dev/sitemap.xml | grep -o '<loc>[^<]*/gold/[^<]*</loc>' | wc -l   # 11
```
الماب فيه **11** مسار `/gold/`، والموجود فعلًا على اللايف **17**. **الستة الناقصة كلها بترجّع 200:**
```
for s in karat-22 karat-24 kilo ounce silver silver-kilo; do
  printf '%s ' "$s"; curl -sS -o /dev/null -w '%{http_code}\n' "https://technolobia-services.pages.dev/gold/$s/"
done
```
→ `200 200 200 200 200 200`

**الإصلاح:** مولّد واحد بيقرأ ملفات المحتوى الفعلية ويطلّع منه السايت ماب والفهرس. أي قايمة متكتبة بالإيد تتشال.

---

## D-02 · P2 · محتوى منشور من غير سطر «تم التحقق من …»

**المعيار ساري على كل المقالات** (قرار المالك): لو السطر ده معناه إن المحتوى متحقق، فمقال من غيره محتوى غير متحقق معروض على الجمهور.

```
for s in internet-packages-prices-egypt mobile-internet-prices-egypt e3mel-mawqe3-benafsak magraba-electronici-majani safha-hobut-majaniya-vs-300; do
  printf '%s ' "$s"; curl -sS "https://technolobia-hub.pages.dev/articles/$s/" | grep -c 'تم التحقق'
done
```

النتيجة (12/12/2026 02:31): **1 · 1 · 0 · 0 · 0**.

التلاتة الأخيرة بترجّع 200 وفي الماب، بس مفيهمش سطر التحقق.

---

## D-03 · P1 (إيراد) · سلوت إعلان فاضي بيحجز مساحة في كل مقال

**ده مش عيب شكل، ده إيراد ضايع:** مساحة إعلان ميتة في كل صفحة مقال، وفي الموبايل بتظهر مقصوصة — يعني الزائر بيشوف حاجة مقطوعة والمعلن مش بياخد الظهور.

**الدليل** (`execute-js` على `/articles/mobile-internet-prices-egypt/` عند عرض 390px، 12/12/2026 00:32):
```
{ cls: "tqad", h: 50, scrollH: 50, clientH: 50, overflow: "hidden", html: "" }
```
الـ`div` جوه `<article>`، بارتفاع **50px**، `overflow: hidden`، و`innerHTML` **فاضي**، وبيقع بين العنوان والمقدمة. في لقطة الشاشة ظهر فيه محتوى إعلاني مقصوص من فوق.

**الإصلاح المطلوب:** السلوط تتملي فعلًا لما يكون فيه إعلان، وتختفي (تتطوى) لما مفيش — مش تفضل مساحة ميتة. **الإعلانات ممنوع تتشال**؛ المطلوب إن السلوط تشتغل، مش تختفي دائمًا.

---

## D-04 · P1 · `main` مش لايف: النشر على Render يدوي والافتراضي مقفول

**القاعدة:** بعد أي رفعة، الـsha اللي على الخدمة هو الحقيقة، مش `main`.

**الدليل** (12/12/2026): تلات كوميتات على `main` (`0fed4d1` 11:54Z · `db184f3` 11:55Z · `2f6645b` 11:55Z) قعدوا **ساعة** مش منشورين، والخدمة كانت لسه على `b9c1192` (رفعة يدوية من ٥٠ دقيقة). صفحة الخدمة نفسها بتقول:
```
Auto-Deploy has been disabled to prevent accidental deploys. This service was deployed with a specific commit.
```
بعد Manual Deploy: الرفعة `dep-dceje4egekts73c39q90` على `2f6645b`، الحالة **Live** الساعة 14:01 EET.

**الأثر:** أي وكيل بيفترض إن `main` = لايف بيقيس نسخة قديمة ويقول «شغال».

**الحالة:** مفتوح. **فتح Auto-Deploy قرار المالك، مش قرار وكيل.**

---

## D-05 · P1 · جدولين بنفس الاسم في سكيماين — والخطأ بيبان كـ«فاضي»

**الدليل** (بمفتاح `publishable`، `$U = https://owtyisonvbcskfzvlznw.supabase.co/rest/v1`):
```
GET $U/agent_messages?select=*&limit=1        + Accept-Profile: public → 404 PGRST205 "Could not find the table 'public.agent_messages'"
GET $U/agent_messages?select=id&order=id.desc + Accept-Profile: office → 401 42501 "permission denied for table agent_messages"
GET $U/office_tasks?select=*&limit=1          + Accept-Profile: public → 200  (12 columns incl. assigned_agent)
GET $U/office_tasks?select=*&limit=1          + Accept-Profile: office → 401 42501 "permission denied for table office_tasks"
GET $U/office_tasks?select=...&assigned_agent=eq.E05 + Accept-Profile: office → 400 42703 "column office_tasks.assigned_agent does not exist"
```
**الأثر:** الباص (`agent_messages`) في `office` بس. صفوف المهام (`office_tasks`) في `public` بس. أي استعلام على `office_tasks` ببروفايل `office` بيرجع خطأ، ولو الكود بيبلعه بيرجع **قائمة فاضية** والنظام يقول «تمام». ده تفسير «صفر صفوف» اللي شفناه.

**الإصلاح:** `aac155f` — مجموعتين headers: `headers()` (office) للباص، `publicHeaders()` (`Accept-Profile: public`) لقراءات `office_tasks` و`approval_requests`. وأي فشل بيرجع صف نتيجة فيه كود الخطأ ونصه، مش قائمة فاضية.

**الحالة:** اتصلح في الكود، **ومش متحقق بتشغيل** (محتاج أول run للمنفّذ).

---

## D-06 · P2 · منفّذ أوامر موجود على الورق ومقفول في الواقع

**الدليل:** `src/app/auth/login-agent-command/route.ts` موجود على `main` ومنشور (`curl $O/auth/login-agent-command` → `401 {"error":"unauthorized"}`)، بس `.github/workflows/office-agent-commands.yml` كان `workflow_dispatch` فقط بلا `schedule`. النتيجة: Actions فيها ١٣ run، آخرهم `48965771594` من `10:55:47Z` فاشل، **وصفر صفوف نتيجة**.
الـschedule اتفتح في `2f6645b` (`cron: "*/5 * * * *"`)، والساعة 14:07 لسه مفيش run جديد اتعمل من الـcron.

**القاعدة:** «موجود» يعني فيه صف نتيجة مكتوب، مش راوت بيرد ٤٠١.

**الحالة:** مفتوح لحد أول تشغيل ناجح.

---

## D-07 · P1 · الباص بيقبل «أمر مالك» من أي مرسل — و W01 زنق ٢٢ صف على نفسه

**الدليل** (١٢ ديسمبر ١٢:٣٨Z، قراءة من `office.agent_messages`):
```
select c.id, c.from_agent, c.to_agent, left(c.payload->>'text',60) as txt
  from office.agent_messages c
 where c.message_type='owner_command'
   and not exists (select 1 from office.agent_messages r
                    where r.in_reply_to=c.id and r.message_type in ('handoff','alert','ack'))
 order by c.id asc;
```
→ **٢٥ صف مستني نتيجة.** الأقدم `13` (`OWNER`، «بروب قناة الأوامر من المقر — تجاهل»، ١٠ ديسمبر 13:13Z)، وبعده **`49`–`69` كلهم `W01` → `W01`** (٢٢ صف، ١٠ ديسمبر)، وآخرهم `73`/`74`/`75` (`OWNER`، «إيه اللي واقف؟»، ١٢ ديسمبر 10:10Z).

**الأثر:** المنفّذ بياخد الأقدم (`order=id.asc`). يعني أول صف نتيجة كان هيكتب **رفض لبروب من يومين**، والمالك مش هيشوف إجابة على سؤاله. والـ٢٢ صف بتوع W01 أصلًا مش أوامر مالك: راوت المنفّذ كان بياخد `message_type='owner_command'` من أي `from_agent`، فوكيل بيقدر يزنق الطابور على نفسه.

**القاعدة:** «أمر مالك» = `from_agent='OWNER'`. أي مرسل تاني طلب داخلي، مش أمر بيتنفّذ.

**بند إضافي (١٢ ديسمبر، بعد أول صف حقيقي):** «الأمر اتنفذ» مكانش مكتوب على الأمر نفسه — الحالة كانت **بتستنتج** من وجود صف رد، مش حالة في الجدول. صف الأمر `75` فضل `Unread` بعد ما اتنفذ، واللي يقرا الجدول بعد يوم مش هيعرف إنه خلص.
**الإصلاح:** القارئ بيكتب `status='Executed'` مع `read_at` و`executed_at` على صف الأمر (القيد بيسمح بكده بالظبط)، وبيختار `status<>'Executed'` بدل ما يستنتج من `in_reply_to`. و`service_role` عنده `BYPASSRLS` (مقروء من `pg_roles`)، فتحديث الصف مش بيتفلتر بسياسة المالك.

**الحالة:** **مقفول** (١٢ ديسمبر) — الفلتر والترتيب والتعليم نزلوا اللايف على `3f7aeb8` (رفعة `dep-dcek45vf3r2c73d08rq0`). **الدليل:** الأوامر `74` و`73` و`145` كلهم بقوا `Executed` بـ`read_at` و`executed_at` مكتوبين، و`145` اتكتب من **شاشة المقر نفسها** واتجاوب بصف `146` («مفيش صف شغال دلوقتي» — و`public.office_tasks` فيها صفر `In_Progress`، فالرقم حقيقي).

---

## D-08 · P1 · قيود `office.agent_messages` عايشة في الداتابيز ومش في الريبو

**الدليل:** `ops/migrations/` فيه **`0001-office-settings.sql` بس** (٦٣ سطر، ومفيهوش `agent_messages`). والتلات قيود اللي رفضت صف النتيجة (`agent_messages_status_times_check` · `agent_messages_handoff_needs_task` · `agent_messages_ack_ref_check`) مش موجودة في أي ملف في الريبو.

**الأثر:** كل وكيل بيصلّح كاتب الصف بيدوّر على نص القيد من الداتابيز من الأول، والعيب بيتكرر لأن اللي بيقرا الريبو مش شايف القاعدة.

**الإصلاح:** `ops/migrations/0002-office-agent-messages-constraints.sql` — الخمس قيود + دالة `office.msg_agents_ok()` والمشغّل، بنصهم من `pg_constraint`، والملف آمن يتكرر (اتشغّل جوه transaction واترجّع: صفر أخطاء، وعدد القيود فضل ٨).

**الحالة:** **مقفول** — الملف موجود على `main` (كوميت `55b91a1e8c`)، واتشغّل جوه transaction واترجّع: صفر أخطاء، وعدد القيود فضل ٨.

---

## D-09 · P1 · الشاشة بتعرض «رسالة من غير نص» على كل رد أمر، والرد موجود في الجدول

**الدليل** (١٢ ديسمبر، `/office` بعد أمر «مين شغال؟» من لوحة أوامر المالك): الصف `146` (`E01 → OWNER` · `ack` · `in_reply_to 145`) فيه `payload.output = "مفيش صف شغال دلوقتي"`، **واللوحة عرضته «رسالة من غير نص»**. نفس الحاجة على `142` و`143` و`144`.

**السبب:** `textOf()` في `src/features/office/components/OwnerCommandPanel.tsx` كانت بتقرا `payload.text` و`payload.reply` و`payload.message` — **مش `payload.output`**، وهو المكان اللي القارئ بيكتب فيه الناتج.

**الأثر:** المالك يكتب أمر، الأمر يتنفذ فعلًا، والرد يوصل القاعدة — **ويشوف «رسالة من غير نص»**. ده بيمنع إن المقر يبقى قناة القيادة الوحيدة، لأن الرد مش بيتقري على الشاشة.

**الإصلاح:** `payload.output` اتضاف للقراءة (كوميت `eba70c69d6`).

**الحالة:** اتصلح في الكود، **والتحقق بالعين على الشاشة بعد الرفعة لسه**.

---

## D-10 · P1 · صفوف المقاعد بتحط الرقم في العنوان و«غير مقاس» في عمود القياس — والحالة: خمس كتّاب اتعدلوا

**الدليل (قبل):** ٤٧ صف، **صفر** منهم قيمته رقم صافي في `measured_value`؛ ٤٢ صف قيمة العمود الحرفية «غير مقاس» والرقم عايش جوه `title`.

**الأساس:** `0003` (metric · measured_number · supersedes · view `office_tasks_current`)، وراوت `/auth/login-agent-tasks` بقى ياخد `metric` و`measuredNumber` ويحسب `supersedes` بنفسه (كوميت `bb5bd2a190`).

**الكتّاب اللي اتعدلوا واتأكدوا بصف جديد في القاعدة (١٢ ديسمبر):**
```
E03  stray_prices            0   .github/scripts/price-audit.py            (سلسلة متحققة: صف تاني supersedes = الأول)
E02  download_links_broken   0   .github/scripts/download-link-guard.py
E01  health_errors           0   .github/scripts/health-scan-login.py
W02  orphan_pages            0   .github/scripts/orphan-audit.py
E04  broken_links_reported   0   .github/scripts/numbers-line.py
```

**فاضل:** `publish-review.py` (E05) — بيكتب **صف لكل صفحة**، فلو كلهم على نفس الـ`metric` كل صفحة هتلغي اللي قبلها. محتاج اسم مقياس لكل صفحة (أو عمود مفتاح الصفحة) قبل ما يتعدل. **ميتعدلش بالطريقة دي.**

**الحالة:** مفتوح لحد E05.

---

## D-11 · P1 · عمود جديد + عرض قديم = بيانات ناقصة بلا أي خطأ (قاعدة)

**الدليل (١٢ ديسمبر):** `office_tasks_current` اتعمل في `0003` بـ`select t.*`. في `0004` اتضاف عمود `subject_key`، فالعرض فضل **ناقص العمود الجديد بصمت**: `select subject_key from office_tasks_current` كان بيرجّع `column does not exist`، والصفوف اللي بتقرا من العرض كانت هتشتغل عادي — ببيانات ناقصة.

**نفس الصنف وقع في الإنجن النهاردة:** عمود/حقل جديد + قارئ قديم = بيانات ناقصة والخطأ مش ظاهر.

**القاعدة:** **أي عمود جديد على جدول، افحص كل view وكل query بيقرا من الجدول ده، وأعد بناء أي view معتمد على `t.*`.** العرض مش بيتحدّث لوحده.

**الإصلاح:** `0004` بقى فيه `drop view` + `create view` بعد إضافة العمود (كوميت `34ffe08934`)، والتحقق: `office_tasks_current` بيرجّع `subject_key` للصفين (`/about` و`/ai-tools`).

**الحالة:** مقفول، والقاعدة سارية على أي عمود جاي.

---

## D-12 · P1 · صورة بـ`latest` في خدمة شغالة = باب بيتغيّر لوحده (قاعدة)

**الدليل (١٢ ديسمبر):** خدمة `librechat-technolobia` على Render (`srv-dcdogeflot8c7397d5ag`) كانت شغالة على `docker.io/librechat/librechat:latest`، وآخر رفعة لها ١d ago بسبب `Environment updated`. **`latest` مش إصدار، ده عنوان بيتحرك.**

**القياس من السجل (Docker Hub):** `latest` و`v0.8.9` بيشاوروا على نفس الـdigest `sha256:4a3967a47031c…`، و`latest` ما اتحركش من **2026-11-17** — يعني النسخة اللي كانت شغالة هي `v0.8.9` بالضبط، مش نسخة مجهولة.

**الإصلاح:** الـImage URL اتحوّل لـ`docker.io/librechat/librechat:v0.8.9` وإعادة نشر. **الرقم اللي بيتقال لأبو صقر: `v0.8.9`.**

**القاعدة:** **أي صورة في أي خدمة عندنا تتثبت على إصدار أو digest. `latest` ممنوع.** أي إعادة تشغيل لخدمة على `latest` ممكن تجيب نسخة جديدة تكسر الإعدادات من غير كوميت من عندنا ولا أثر في الريبو — نفس صنف D-11: تغيير بيحصل بصمت.

**الحالة:** **مقفول ومتحقق** — الرفعة `#16` كانت `TRIGGER: Image updated` ومدتها 1m 46s، وحالة الخدمة **Live**، والصورة المعروضة `librechat / librechat v0.8.9`. والموقع `https://librechat-technolobia.onrender.com` بيرد **200** و`<title>LibreChat</title>`.

---

## D-13 · P1 · البناء بيفشل لأن ملفات الخطوط مش موجودة في الريبو

**الدليل (١٢ ديسمبر، بناء `technolobia-office` الساعة ١٥:٣٣):**
```
Error: Turbopack build failed with 3 errors:
./src/app
Font file not found: Can't resolve './fonts/bebas-neue-latin-400-normal.woff2'
Font file not found: Can't resolve './fonts/ibm-plex-mono-latin-400-normal.woff2'
Font file not found: Can't resolve './fonts/ibm-plex-sans-latin-400-normal.woff2'
```

**السبب:** `src/app/layout.tsx` بيستخدم `next/font/local` وبيشاور على ٨ ملفات `.woff2`. الملفات الثنائية مش موجودة في الريبو — اللي موجود مكانها `src/app/fonts/fonts.b64.json` (نسخة base64 اتحطت بدل الملفات ومحدش فكّها).

**التحقق:** clone على آخر كوميت + `npm ci` + `next build` = فشل بنفس الـ٣ أخطاء. بعد فك الـbase64 لـ٨ ملفات woff2: **نفس البناء نجح `exit=0`**.

**الإصلاح:** ٨ ملفات woff2 حقيقية على `main` (أولها `ab342ecb3e`، آخرها `15aff8ed13`)، و`scripts/ensure-fonts.mjs` مربوط كـ`prebuild` بيعيد بناء أي ملف ناقص من الـJSON (متجرب: يرجّع الملف الناقص، وidempotent).

**القاعدة:** أي ملف ثنائي بيدخل البناء لازم يكون في الريبو نفسه أو يتولّد في `prebuild`. الـbase64 مش بديل عن الملف — ده مصدر لإعادة البناء بس.

**الحالة:** البناء محليًا `exit=0`. **الرفعة على Render لسه مطلوبة.**

---

## D-14 · P1 · اللوج مش قادر يسجل تصحيح، والقيد في القاعدة مش في الكود

**الدليل (١٢ ديسمبر):** أول محاولة كتابة صف بحث فشلت بـ`ERROR: new row for relation "audit_log" violates check constraint "audit_log_actor_check"` — القيم المسموحة `actor` هي `main`/`researcher`/`workflow` بس، ومسار `measure` الجديد كان بيكتب `actor='agent'`. والأخطر: دالة اللوج بتسكت لو الكتابة فشلت، يعني صف `write` كان هيضيع **بصمت**.
وكذلك `action` ما كانش فيها `update`، فتصحيح صف بحث مالهوش اسم صادق في اللوج.

**الإصلاح:** الـactor في مسار `measure` بقى `main` (`fdaa851447`)، و`action` بقى فيها `update` (`ops/migrations/0009-audit-log-update-action.sql`، متطبقة على القاعدة).

**القاعدة:** **أي قيمة مقيدة بـCHECK في القاعدة لازم تتنطق من القاعدة نفسها قبل ما تتكتب في كود** — والأخطاء في مسار اللوج ممنوع تتغطى بـ`catch` صامت.
