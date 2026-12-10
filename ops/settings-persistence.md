# حفظ إعدادات المالك في قاعدة البيانات

## المشكلة المقيسة
`src/lib/studio/settings-store.ts` و`src/lib/office/layoutSnapshotStore.ts` بيقروا ويكتبوا في ملفات JSON
على قرص خدمة Render:

- `~/.openclaw/claw3d/settings.json`
- `~/.openclaw/claw3d/retro-office-layouts.json`

قرص Render المجاني مؤقت: أي نشر أو إعادة تشغيل بيمسح الملفين. ده معناه إن كل ده بيضيع:
المكاتب (`deskAssignments`) · الأفاتار (`avatars`) · الأدوار · الـstandups (`standup`) ·
لوحة المهام (`taskBoard`) · الطوابق (`officeFloors`, `activeFloorId`) · لقطة تصميم المكتب (`officeLayouts`) ·
إعدادات الاتصال (`gateway`).

## الحل
جدول واحد في سكيما `office`، صف واحد لكل مستخدم، كل الإعدادات في عمود `settings` من نوع jsonb:

- الملف: `ops/migrations/0001-office-settings.sql`
- إضافي فقط: مفيش أي تغيير على `office.office_layouts` أو أي جدول موجود.

## مين بيعمل إيه
- **وكيل المكتب** (مالك كتابات سكيما `office`): ينفّذ ملف الـmigration، ويبعت ناتج فحوصات
  القسم الأخير من الملف (وجود الجدول · المفتاح · RLS · السياسة · اختبار كتابة/قراءة · عدد صفوف `office_layouts` قبل وبعد).
- **أنا**: بعد ما التنفيذ يترجع، بضيف في الكود:
  0. الإيميل بيتكتب من الجلسة المصادَق عليها (`OFFICE_OWNER_EMAIL` على Render، ويتحط في الكوكي وقت الدخول).
     مفيش default على العمود في القاعدة، ولو الإيميل مش معروف الكتابة **تفشل** بصوت عالي بدل ما تخمّن.
  1. `pg` كاعتمادية، ومتغير بيئة `DATABASE_URL` على خدمة Render (سر، مش في الشات).
  2. `src/lib/server/settings-db.ts`: Pool واحد، قراءة/كتابة الصف، مع `version` كقفل تفاؤلي.
  3. `settings-store.ts`: القراءة من القاعدة أولًا، ولو القاعدة مش موصولة يرجع للملف (fallback) ويعلن
     `source: "file"` في `/api/studio` بدل ما يدّعي إن الحفظ شغال.
  4. `layoutSnapshotStore.ts`: نفس المنطق، ولقطات المكتب تتخزن جوه `settings.officeLayouts`.
  5. اختبار قبول: أغيّر مكان مكتب + أضيف أفاتار + أعمل standup → أعيد النشر → أتحقق إن كلهم لسه موجودين،
     وأقيس قبل/بعد بنفس القيم.

## قاعدة القياس
مفيش «تم» من غير: قيمة قبل التغيير، قيمة بعد إعادة النشر، ونفس القيمة بعدها.
