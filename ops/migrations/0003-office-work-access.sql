-- Run only in an isolated database. Login roles are created separately, without credentials in SQL files.
BEGIN;
CREATE ROLE office_work_read_scope NOLOGIN;
CREATE ROLE office_work_review_scope NOLOGIN;
GRANT USAGE ON SCHEMA office_work TO office_work_read_scope, office_work_review_scope;
CREATE VIEW office_work.read_snapshot AS
 SELECT jsonb_build_object(
  'agents','[]'::jsonb,
  'tasks',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',t.id,'attempt',t.current_attempt,'status',t.status,'title',t.title,'agent_code',t.agent_code,'result_id',r.result_id) ORDER BY t.id)
   FROM office_work.tasks t LEFT JOIN office_work.results r ON (r.task_id,r.attempt)=(t.id,t.current_attempt)), '[]'::jsonb),
  'approvals',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',h.id,'task_id',h.task_id,'attempt',h.attempt,'result_id',h.result_id,'status','pending','agent_code',t.agent_code,'summary',t.title) ORDER BY h.id)
   FROM office_work.handoffs h JOIN office_work.tasks t ON (t.id,t.current_attempt)=(h.task_id,h.attempt) WHERE t.status='awaiting_review'), '[]'::jsonb),
  'reviews',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',v.result_id,'task_id',v.task_id,'attempt',v.attempt,'result_id',v.result_id,'decision',v.decision) ORDER BY v.result_id)
   FROM office_work.reviews v JOIN office_work.tasks t ON (t.id,t.current_attempt)=(v.task_id,v.attempt)), '[]'::jsonb)) AS snapshot;
GRANT SELECT ON office_work.read_snapshot TO office_work_read_scope;
-- The function uses schema-qualified objects and a fixed search path. No table grants to the reviewer.
ALTER FUNCTION office_work.review(text,text,integer,text,text,text,text) SECURITY DEFINER;
GRANT EXECUTE ON FUNCTION office_work.review(text,text,integer,text,text,text,text) TO office_work_review_scope;
COMMIT;
