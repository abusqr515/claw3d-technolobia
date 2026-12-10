-- 0001-office-settings.sql
-- الغرض: حفظ إعدادات المالك (المكاتب، الأفاتار، الأدوار، الـstandups، لوحة المهام،
-- إعدادات الاتصال) في Postgres بدل القرص المؤقت في Render اللي بيتمسح مع كل نشر.
--
-- إضافي فقط: مفيش ALTER ولا DROP على أي جدول موجود. office.office_layouts مش بتتلمس.
-- ينفّذه وكيل المكتب (مالك كتابات سكيما office).

begin;

create table if not exists office.office_settings (
  user_email text primary key,
  settings   jsonb not null default '{}'::jsonb,
  version    integer not null default 1,
  updated_at timestamptz not null default now()
);

comment on table office.office_settings is
  'إعدادات مكتب تكنولوبيا للمالك: صف واحد لكل مستخدم، كل الإعدادات في عمود settings واحد.';
comment on column office.office_settings.settings is
  'كل إعدادات الاستوديو: gateway, office, officeFloors, activeFloorId, deskAssignments, avatars, focused, analytics, voiceReplies, standup, taskBoard, officeLayouts (لقطات تصميم المكتب).';
comment on column office.office_settings.user_email is
  'إيميل المالك من الجلسة المصادَق عليها. ممنوع أي default على العمود ده: قيمة افتراضية على المفتاح بتخلّي أي صف من غير إيميل يتكتب لمستخدم غلط من غير أي خطأ.';
comment on column office.office_settings.version is
  'رقم نسخة الصف، يزيد مع كل كتابة، يمنع الكتابة القديمة إنها تغلب الأحدث (optimistic lock).';

alter table office.office_settings enable row level security;

drop policy if exists owner_all on office.office_settings;
create policy owner_all on office.office_settings
  for all
  using (office.is_office_owner());

commit;

-- ===== فحص بعد التنفيذ (انسخ الناتج في التقرير) =====
-- 1) الجدول موجود؟
--    select count(*) from information_schema.tables
--      where table_schema='office' and table_name='office_settings';        -- المتوقع 1
-- 2) المفتاح الأساسي؟
--    select conname, pg_get_constraintdef(oid) from pg_constraint
--      where conrelid='office.office_settings'::regclass;                    -- المتوقع pkey (user_email)
-- 3) RLS شغالة؟
--    select relrowsecurity from pg_class where oid='office.office_settings'::regclass;  -- المتوقع t
-- 4) السياسة؟
--    select policyname, cmd, qual from pg_policies
--      where schemaname='office' and tablename='office_settings';            -- المتوقع owner_all / ALL / office.is_office_owner()
-- 5) اختبار كتابة/قراءة/تحديث — على إيميل وهمي جوّه transaction وrollback، ومش على إيميل المالك:
--    begin;
--    insert into office.office_settings (user_email, settings) values ('probe@local.invalid', '{"probe":1}'::jsonb);
--    select user_email, settings, version from office.office_settings where user_email='probe@local.invalid';   -- صف واحد، version=1
--    update office.office_settings set settings='{"probe":2}'::jsonb, version=version+1, updated_at=now()
--      where user_email='probe@local.invalid';
--    select user_email, settings, version from office.office_settings where user_email='probe@local.invalid';   -- version=2
--    rollback;
--    select count(*) from office.office_settings where user_email='probe@local.invalid';                        -- المتوقع 0
--    ملاحظة: أي صف باقي بعد الاختبار = الاختبار غلط، مش الجدول. وإياك تكتب probe على إيميل المالك:
--    التطبيق هيقراها كأنها إعداداته الحقيقية، وأول ما يظبط مكتبه الإعداد «الموجود» يبقى probe.
-- 6) office.office_layouts ما اتغيرتش:
--    select count(*) from office.office_layouts;                             -- المتوقع 1 زي قبل التنفيذ

-- ===== تراجع (لو احتاج) =====
-- drop table if exists office.office_settings;
