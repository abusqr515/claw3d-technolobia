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
