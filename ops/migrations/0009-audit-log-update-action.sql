-- D-14: the audit trail could not record a correction.
-- audit_log.action only allowed read/write/publish/refuse, so an in-place edit of a
-- finding had no honest action name and the row would have been filed as a `write`
-- (a lie) or not filed at all (worse). Added `update`.
--
-- Applied to the office database on 2026-12-12 before the first corrected row.
ALTER TABLE public.audit_log DROP CONSTRAINT audit_log_action_check;
ALTER TABLE public.audit_log ADD CONSTRAINT audit_log_action_check
  CHECK (action = ANY (ARRAY['read'::text, 'write'::text, 'update'::text, 'publish'::text, 'refuse'::text]));

-- WHO ASKED: main, 2026-12-12 15:49 EET, after a correction to a research row
-- needed an honest action name. Recorded here because widening a CHECK is a
-- schema decision, not a code detail: it has to be readable later without asking anyone.
-- NEW LIST (read back from the database after applying):
--   action = read | write | update | publish | refuse
