-- A small Arabic-Indic numeral can be misread on its own: ٥ looks like a ring and
-- ٠ like a dot. The unit next to the number removes the doubt in the same line, so
-- the unit belongs to the metric definition, not to the screen.
alter table public.metric_definitions add column if not exists unit_ar text;

update public.metric_definitions set unit_ar = 'متابع' where metric = 'followers';
update public.metric_definitions set unit_ar = 'جلسة' where metric = 'visits';
update public.metric_definitions set unit_ar = 'طلب' where metric = 'real_orders';
update public.metric_definitions set unit_ar = 'جنيه' where metric = 'revenue_egp';

drop view if exists public.business_metrics_current;
create view public.business_metrics_current as
with ranked as (
  select m.*,
         row_number() over (partition by m.metric, coalesce(m.subject_key, '') order by m.measured_at desc, m.created_at desc) as rn
  from public.metric_measurements m
)
select r.metric,
       r.subject_key,
       r.value as measured_number,
       r.measured_at,
       d.label_ar,
       d.definition_ar,
       d.window_ar,
       d.source_ar,
       d.unit_ar
from ranked r
join public.metric_definitions d on d.metric = r.metric
where r.rn = 1;
