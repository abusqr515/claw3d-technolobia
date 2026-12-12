-- 0004 · subject_key: مفتاح الصف جوه المقياس.
--
-- المشكلة: E05 بيراجع صفحات، وبيكتب صف لكل صفحة. لو كل الصفوف على نفس الـmetric،
-- فسلسلة supersedes على (assigned_agent, metric) بتخلي كل صفحة تلغي اللي قبلها —
-- يعني آخر صفحة بس تفضل ظاهرة. واسم مقياس لكل صفحة بيولّد أسماء بلا نهاية.
--
-- الحل: عمود مفتاح للصف. السلسلة بقت على (assigned_agent, metric, subject_key).
-- الصفوف اللي subject_key فيها NULL بتفضل زي ما هي: سلسلة واحدة لكل مقياس.

alter table public.office_tasks add column if not exists subject_key text;

comment on column public.office_tasks.subject_key is
  'مفتاح الصف جوه المقياس (مسار صفحة، معرّف كيان…). NULL = مفيش مفتاح، والسلسلة على (المقعد + المقياس) بس.';

create index if not exists office_tasks_chain_idx
  on public.office_tasks (assigned_agent, metric, subject_key, created_at desc);

-- العرض مبني على supersedes نفسه، فمش محتاج تعديل: الصف اللي حد بيصحّحه بيخرج،
-- والصفوف اللي مالهاش خليفة بتفضل. المطلوب بس إن الكاتب يحسب supersedes
-- على المفتاح الصح.
