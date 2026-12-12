-- Agents and their states move into the isolated source.
BEGIN;
CREATE TABLE office_work.agents (
 agent_code text PRIMARY KEY,
 agent_name text NOT NULL CHECK(length(agent_name) > 0),
 name_ar text,
 role text,
 role_ar text,
 status text NOT NULL DEFAULT 'idle',
 location_zone text,
 current_task_id text,
 current_tool text,
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER agents_no_delete BEFORE DELETE ON office_work.agents
 FOR EACH ROW EXECUTE FUNCTION office_work.reject_history_change();

-- Reviewer rows are immutable except for a deliberate decommission.
CREATE OR REPLACE FUNCTION office_work.reject_reviewer_delete() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF current_setting('office_work.allow_reviewer_delete', true) = 'on' THEN RETURN OLD; END IF;
 RAISE EXCEPTION 'reviewer rows are immutable' USING ERRCODE='42501';
END; $$;
DROP TRIGGER reviewers_no_delete ON office_work.reviewers;
CREATE TRIGGER reviewers_no_delete BEFORE DELETE ON office_work.reviewers
 FOR EACH ROW EXECUTE FUNCTION office_work.reject_reviewer_delete();

CREATE OR REPLACE VIEW office_work.read_snapshot AS
 SELECT jsonb_build_object(
  'agents',COALESCE((SELECT jsonb_agg(jsonb_build_object('agent_code',a.agent_code,'agent_key',a.agent_code,'agent_name',a.agent_name,'name',a.agent_name,'name_ar',a.name_ar,'role',a.role,'role_ar',a.role_ar,'status',a.status,'current_task',a.current_task_id,'location_zone',a.location_zone) ORDER BY a.agent_code)
   FROM office_work.agents a), '[]'::jsonb),
  'tasks',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',t.id,'attempt',t.current_attempt,'status',t.status,'title',t.title,'agent_code',t.agent_code,'result_id',r.result_id) ORDER BY t.id)
   FROM office_work.tasks t LEFT JOIN office_work.results r ON (r.task_id,r.attempt)=(t.id,t.current_attempt)), '[]'::jsonb),
  'approvals',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',h.id,'task_id',h.task_id,'attempt',h.attempt,'result_id',h.result_id,'status','pending','agent_code',t.agent_code,'summary',t.title) ORDER BY h.id)
   FROM office_work.handoffs h JOIN office_work.tasks t ON (t.id,t.current_attempt)=(h.task_id,h.attempt) WHERE t.status='awaiting_review'), '[]'::jsonb),
  'reviews',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',v.result_id,'task_id',v.task_id,'attempt',v.attempt,'result_id',v.result_id,'decision',v.decision,'reviewer',v.reviewer,'reviewer_name',(SELECT rv.display_name FROM office_work.reviewers rv WHERE rv.id=v.reviewer)) ORDER BY v.result_id)
   FROM office_work.reviews v JOIN office_work.tasks t ON (t.id,t.current_attempt)=(v.task_id,v.attempt)), '[]'::jsonb)) AS snapshot;
GRANT SELECT ON office_work.read_snapshot TO office_work_read_scope;
COMMIT;
