-- 0003 · public.office_tasks: القياس رقم، والسلسلة صريحة.
--
-- المقروء من القاعدة 2026-12-12T12:57Z:
--   measured_value نوعه text NOT NULL، و٤٢ صف قيمته الحرفية «غير مقاس»،
--   والباقي جمل نثر («8 workers على كلاودفلير · … · HTTP 200 · 289ms»).
--   يعني العمود اللي اسمه قياس مش بيحمل رقم، والرقم عايش جوه title.
--
-- والمشكلة التانية: نفس المقعد كتب النهاردة ٢٤٠ → ٢٤٨ → ٢٣٦ → ٢٤١ لنفس المقياس،
-- و٤٧٠ → ٨٤ → ٨٤ → ١٦ → ٠ في ٢٠ دقيقة، وكلهم status='Done' بنفس الوزن.
-- مفيش حاجة بتقول أنهي واحد الحقيقة.
--
-- الحل هنا: رقم في عمود رقمي، ومقياس باسم ثابت، وسلسلة supersedes.
-- القراءة بتاخد آخر صف في السلسلة من office_tasks_current.

alter table public.office_tasks add column if not exists metric text;
alter table public.office_tasks add column if not exists measured_number numeric;
alter table public.office_tasks
  add column if not exists supersedes uuid references public.office_tasks(id) on delete set null;

-- تعبئة رجعية: الرقم لو القيمة رقم صافي بس. «غير مقاس» والجمل النثرية تفضل مكانها
-- كتاريخ، ومش بتتحول لتخمين.
update public.office_tasks
   set measured_number = nullif(regexp_replace(measured_value, '[^0-9.\-]', '', 'g'), '')::numeric
 where measured_number is null
   and measured_value ~ '^\s*-?[0-9]+(\.[0-9]+)?\s*$';

-- صفوف مش متجاوَزة: مفيش صف تاني بيقول إنه بيصحّحها.
create or replace view public.office_tasks_current as
select t.*
  from public.office_tasks t
 where not exists (
   select 1 from public.office_tasks n where n.supersedes = t.id
 );

comment on column public.office_tasks.metric is
  'اسم المقياس الثابت لنفس القياس المتكرر (مثال: download_links_total). السلسلة بتتبني على (assigned_agent, metric).';
comment on column public.office_tasks.measured_number is
  'الرقم نفسه. NULL معناها مش متقاس — مش صفر.';
comment on column public.office_tasks.supersedes is
  'الصف اللي قبله في نفس السلسلة (نفس المقعد ونفس metric). القراءة من office_tasks_current.';
