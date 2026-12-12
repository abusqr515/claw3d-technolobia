-- A number shown to the owner without its definition and window is a number he
-- cannot judge. This keeps the definition next to the metric name, so any screen
-- that reads a measure can read what it means in the same query.
create table if not exists public.metric_definitions (
  metric       text primary key,
  label_ar     text not null,
  definition_ar text not null,
  window_ar    text not null,
  source_ar    text not null,
  updated_at   timestamptz not null default now()
);

insert into public.metric_definitions (metric, label_ar, definition_ar, window_ar, source_ar) values
  ('followers', 'المتابعين',
   'عدد المتابعين كما يعرضه المنصّة نفسها لكل قناة على حدة',
   'لقطة وقت القراءة، مش تراكم', 'واجهة المنصّة (فيسبوك Graph · يوتيوب Data API · تليجرام)'),
  ('visits', 'زيارات (جلسات) غير-بوت',
   'عدد الجلسات غير الآلية كما يعدّها Cloudflare — جلسات مش زوار فريدين',
   'آخر ٢٤ ساعة', 'Cloudflare Analytics'),
  ('real_orders', 'طلبات حقيقية',
   'صفوف الطلبات اللي مش تجريبية ومش سبام ومش مشتبه فيها ومش محتاجة مراجعة',
   'من أول صف في القاعدة لحد وقت القراءة', 'D1 technolobia-orders'),
  ('revenue_egp', 'إيراد مستلم (جنيه)',
   'مجموع المبالغ المؤكدة غير التجريبية في سجل الإيراد',
   'من أول صف لحد وقت القراءة', 'D1 revenue_ledger')
on conflict (metric) do update
  set label_ar = excluded.label_ar,
      definition_ar = excluded.definition_ar,
      window_ar = excluded.window_ar,
      source_ar = excluded.source_ar,
      updated_at = now();

create or replace view public.business_metrics_current as
select t.assigned_agent as seat,
       t.metric,
       t.subject_key,
       t.measured_number,
       t.created_at as measured_at,
       d.label_ar,
       d.definition_ar,
       d.window_ar,
       d.source_ar
from public.office_tasks_current t
join public.metric_definitions d on d.metric = t.metric;
