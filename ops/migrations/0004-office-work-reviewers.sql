-- Reviewer identity: every decision carries the person who made it.
BEGIN;
CREATE TABLE office_work.reviewers (
 id text PRIMARY KEY CHECK(id ~ '^[a-z0-9-]{3,64}$'),
 email text NOT NULL UNIQUE CHECK(position('@' in email) > 1),
 display_name text NOT NULL CHECK(length(display_name) > 0),
 role text NOT NULL DEFAULT 'reviewer' CHECK(role IN ('owner','reviewer')),
 password_hash text NOT NULL CHECK(length(password_hash) > 20),
 active boolean NOT NULL DEFAULT true,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER reviewers_no_delete BEFORE DELETE ON office_work.reviewers
 FOR EACH ROW EXECUTE FUNCTION office_work.reject_history_change();
CREATE TRIGGER reviewers_no_update BEFORE UPDATE ON office_work.reviewers
 FOR EACH ROW EXECUTE FUNCTION office_work.reject_history_change();

-- The reader role may verify a sign-in; it never sees task tables.
CREATE VIEW office_work.reviewer_directory AS
 SELECT id, lower(email) AS email, display_name, role, password_hash, active
 FROM office_work.reviewers;
GRANT SELECT ON office_work.reviewer_directory TO office_work_read_scope;

CREATE OR REPLACE VIEW office_work.read_snapshot AS
 SELECT jsonb_build_object(
  'agents','[]'::jsonb,
  'tasks',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',t.id,'attempt',t.current_attempt,'status',t.status,'title',t.title,'agent_code',t.agent_code,'result_id',r.result_id) ORDER BY t.id)
   FROM office_work.tasks t LEFT JOIN office_work.results r ON (r.task_id,r.attempt)=(t.id,t.current_attempt)), '[]'::jsonb),
  'approvals',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',h.id,'task_id',h.task_id,'attempt',h.attempt,'result_id',h.result_id,'status','pending','agent_code',t.agent_code,'summary',t.title) ORDER BY h.id)
   FROM office_work.handoffs h JOIN office_work.tasks t ON (t.id,t.current_attempt)=(h.task_id,h.attempt) WHERE t.status='awaiting_review'), '[]'::jsonb),
  'reviews',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',v.result_id,'task_id',v.task_id,'attempt',v.attempt,'result_id',v.result_id,'decision',v.decision,'reviewer',v.reviewer,'reviewer_name',(SELECT rv.display_name FROM office_work.reviewers rv WHERE rv.id=v.reviewer)) ORDER BY v.result_id)
   FROM office_work.reviews v JOIN office_work.tasks t ON (t.id,t.current_attempt)=(v.task_id,v.attempt)), '[]'::jsonb)) AS snapshot;
GRANT SELECT ON office_work.read_snapshot TO office_work_read_scope;

-- Same contract, plus: the actor must be an active reviewer.
CREATE OR REPLACE FUNCTION office_work.review(p_id text,p_task text,p_attempt integer,p_result text,p_decision text,p_key text,p_actor text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,office_work AS $$
DECLARE request jsonb; response jsonb; prior office_work.receipts%ROWTYPE; t office_work.tasks%ROWTYPE;
BEGIN
 IF p_key IS NULL OR p_key='' OR p_actor IS NULL OR p_actor='' OR p_decision IS NULL OR p_decision NOT IN ('approved','rejected') THEN
   RAISE EXCEPTION 'invalid review' USING ERRCODE='22023';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM office_work.reviewers WHERE id=p_actor AND active) THEN
   RAISE EXCEPTION 'unknown reviewer' USING ERRCODE='42501';
 END IF;
 request := jsonb_build_array(p_id,p_task,p_attempt,p_result,p_decision);
 PERFORM pg_advisory_xact_lock(hashtextextended(p_key,0));
 SELECT * INTO prior FROM office_work.receipts WHERE idempotency_key=p_key;
 IF FOUND THEN
  IF prior.actor IS DISTINCT FROM p_actor OR prior.input IS DISTINCT FROM request THEN RAISE EXCEPTION 'review key reused' USING ERRCODE='P0001'; END IF;
  RETURN prior.outcome;
 END IF;
 SELECT * INTO t FROM office_work.tasks WHERE id=p_task FOR UPDATE;
 IF NOT FOUND OR t.current_attempt IS DISTINCT FROM p_attempt OR t.status<>'awaiting_review'
    OR NOT EXISTS(SELECT 1 FROM office_work.handoffs WHERE id=p_id AND task_id=p_task AND attempt=p_attempt AND result_id=p_result) THEN
  RAISE EXCEPTION 'stale or unreviewable' USING ERRCODE='P0001';
 END IF;
 INSERT INTO office_work.reviews(task_id,attempt,result_id,decision,reviewer) VALUES(p_task,p_attempt,p_result,p_decision,p_actor);
 IF p_decision='approved' THEN
  UPDATE office_work.tasks SET status='completed',approved_result_id=p_result WHERE id=p_task;
 ELSE
  INSERT INTO office_work.attempts(task_id,attempt) VALUES(p_task,p_attempt+1);
  UPDATE office_work.tasks SET status='revision_requested',current_attempt=p_attempt+1 WHERE id=p_task;
 END IF;
 INSERT INTO office_work.events(task_id,attempt,kind,actor,detail) VALUES(p_task,p_attempt,'review_recorded',p_actor,jsonb_build_object('result_id',p_result,'decision',p_decision));
 response:=jsonb_build_object('result_id',p_result,'decision',p_decision);
 INSERT INTO office_work.receipts VALUES(p_key,p_actor,request,response);
 RETURN response;
END; $$;
ALTER FUNCTION office_work.review(text,text,integer,text,text,text,text) SECURITY DEFINER;
REVOKE ALL ON FUNCTION office_work.review(text,text,integer,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION office_work.review(text,text,integer,text,text,text,text) TO office_work_review_scope;
COMMIT;
