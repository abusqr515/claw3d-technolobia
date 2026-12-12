-- 0005 · research_findings: ما يكتبه الباحث، بمصدر وبدرجة ثقة.
--
-- أمر المالك 2026-12-12 15:28: «اربط الباحث معاك، ودخله معانا في قاعدة البيانات،
-- ووصله توصيل كامل، خليه يكتب ويقرا من قاعدة البيانات.»
--
-- القاعدة اللي بيمنعها الجدول: صف «verified» من غير مصدر مش بيتكتب.
-- والثقة مش نص حر: واحدة من تلاتة.

create table if not exists public.research_findings (
  id           uuid primary key default gen_random_uuid(),
  topic        text not null,
  claim        text not null,
  source_url   text,
  source_type  text,
  confidence   text not null default 'unknown',
  published_at timestamptz,
  body         text,
  created_at   timestamptz not null default now(),
  author       text not null default 'researcher',
  constraint research_findings_confidence_check
    check (confidence in ('verified', 'estimated', 'unknown')),
  constraint research_findings_verified_needs_source
    check (confidence <> 'verified' or (source_url is not null and length(btrim(source_url)) > 0)),
  constraint research_findings_claim_len check (length(btrim(claim)) > 0),
  constraint research_findings_topic_len check (length(btrim(topic)) > 0)
);

create index if not exists research_findings_topic_idx on public.research_findings (topic, created_at desc);

comment on table public.research_findings is
  'نتائج البحث بمصدر ودرجة ثقة. الكتابة من الباحث فقط عبر /api/research/findings. verified بدون source_url مرفوض في القاعدة نفسها، مش في الكود بس.';
