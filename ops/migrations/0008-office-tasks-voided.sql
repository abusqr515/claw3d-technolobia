-- 0008 · voided_at / void_reason: صف غلط بيتعلّم، مش بيتشال.
--
-- السبب (12 ديسمبر): E05 كتب صفين بمفتاح ناقص المضيف (/about و /ai-tools)
-- قبل ما المفتاح يبقى العنوان الكامل. بعد التصحيح بقى فيه صفين لنفس الحكم:
-- واحد مش منسوب لموقع، وواحد صح. القراءة كانت هتعدّهم حكمين.
--
-- الحذف بيمسح التاريخ، والتعليم بيحفظه ويمنع القراءة المزدوجة.

alter table public.office_tasks add column if not exists voided_at timestamptz;
alter table public.office_tasks add column if not exists void_reason text;

comment on column public.office_tasks.voided_at is
  'لو مليان: الصف ملغي (مش محذوف). office_tasks_current بيستثنيه، والتاريخ بيفضل.';
comment on column public.office_tasks.void_reason is 'سبب الإلغاء بنص واضح، بيتقرا مع الصف.';

drop view if exists public.office_tasks_current;
create view public.office_tasks_current as
select t.*
  from public.office_tasks t
 where t.voided_at is null
   and not exists (
     select 1 from public.office_tasks n where n.supersedes = t.id and n.voided_at is null
   );
