-- Business numbers are not agents. They used to be written into office_tasks,
-- whose assigned_agent has a foreign key to agents_state(agent_code), so a
-- follower count could only be stored by inventing a seat for it. It gets its own
-- table instead, keyed by the metric name, with the time and the source of each
-- reading. No existing constraint is widened.
create table if not exists public.metric_measurements (
  id            uuid primary key default gen_random_uuid(),
  metric        text not null references public.metric_definitions(metric),
  subject_key   text,
  value         numeric not null,
  measured_at   timestamptz not null default now(),
  source        text,
  note          text,
  created_at    timestamptz not null default now()
);

create index if not exists metric_measurements_metric_time_idx
  on public.metric_measurements (metric, measured_at desc);

-- the old view exposed a seat column; dropping it is required before the rebuild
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
       d.source_ar
from ranked r
join public.metric_definitions d on d.metric = r.metric
where r.rn = 1;
