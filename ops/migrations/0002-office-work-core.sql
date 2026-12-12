-- Additive, local acceptance first. Do not apply to a shared/staging database.
BEGIN;
CREATE SCHEMA office_work;
REVOKE ALL ON SCHEMA office_work FROM PUBLIC;
CREATE TABLE office_work.tasks (
 id text PRIMARY KEY, title text NOT NULL, agent_code text NOT NULL,
 current_attempt integer NOT NULL DEFAULT 1 CHECK(current_attempt>0),
 status text NOT NULL CHECK(status IN ('queued','running','result_saved','awaiting_review','revision_requested','completed')),
 approved_result_id text, approved_decision text GENERATED ALWAYS AS ('approved'::text) STORED,
 CHECK ((status='completed') = (approved_result_id IS NOT NULL))
);
CREATE TABLE office_work.attempts (
 task_id text NOT NULL REFERENCES office_work.tasks(id), attempt integer NOT NULL CHECK(attempt>0),
 generation integer NOT NULL DEFAULT 0 CHECK(generation>=0), worker text, lease_until timestamptz,
 PRIMARY KEY(task_id,attempt), CHECK ((worker IS NULL)=(lease_until IS NULL))
);
ALTER TABLE office_work.tasks ADD FOREIGN KEY(id,current_attempt) REFERENCES office_work.attempts(task_id,attempt) DEFERRABLE INITIALLY DEFERRED;
CREATE TABLE office_work.steps (
 task_id text NOT NULL, attempt integer NOT NULL, step text NOT NULL, generation integer NOT NULL CHECK(generation>0), output jsonb NOT NULL,
 PRIMARY KEY(task_id,attempt,step), FOREIGN KEY(task_id,attempt) REFERENCES office_work.attempts(task_id,attempt)
);
CREATE TABLE office_work.results (
 result_id text PRIMARY KEY, task_id text NOT NULL, attempt integer NOT NULL, generation integer NOT NULL CHECK(generation>0), summary jsonb NOT NULL,
 FOREIGN KEY(task_id,attempt) REFERENCES office_work.attempts(task_id,attempt), UNIQUE(task_id,attempt), UNIQUE(task_id,attempt,result_id)
);
CREATE TABLE office_work.handoffs (
 id text PRIMARY KEY, task_id text NOT NULL, attempt integer NOT NULL, result_id text NOT NULL,
 FOREIGN KEY(task_id,attempt,result_id) REFERENCES office_work.results(task_id,attempt,result_id), UNIQUE(task_id,attempt,result_id)
);
CREATE TABLE office_work.reviews (
 task_id text NOT NULL, attempt integer NOT NULL, result_id text NOT NULL, decision text NOT NULL CHECK(decision IN ('approved','rejected')),
 reviewer text NOT NULL CHECK(length(reviewer)>0), decided_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(task_id,attempt), UNIQUE(task_id,attempt,result_id,decision),
 FOREIGN KEY(task_id,attempt,result_id) REFERENCES office_work.handoffs(task_id,attempt,result_id)
);
ALTER TABLE office_work.tasks ADD FOREIGN KEY(id,current_attempt,approved_result_id,approved_decision)
 REFERENCES office_work.reviews(task_id,attempt,result_id,decision);
CREATE TABLE office_work.events (
 seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, task_id text NOT NULL, attempt integer NOT NULL, kind text NOT NULL,
 actor text NOT NULL, detail jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(task_id,attempt) REFERENCES office_work.attempts(task_id,attempt)
);
CREATE INDEX events_by_task ON office_work.events(task_id,seq);
CREATE TABLE office_work.receipts (
 idempotency_key text PRIMARY KEY, actor text NOT NULL, input jsonb NOT NULL, outcome jsonb NOT NULL
);
CREATE FUNCTION office_work.reject_history_change() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN RAISE EXCEPTION 'immutable office history' USING ERRCODE='55000'; END; $$;
CREATE TRIGGER immutable_events BEFORE UPDATE OR DELETE OR TRUNCATE ON office_work.events FOR EACH STATEMENT EXECUTE FUNCTION office_work.reject_history_change();
CREATE TRIGGER immutable_steps BEFORE UPDATE OR DELETE OR TRUNCATE ON office_work.steps FOR EACH STATEMENT EXECUTE FUNCTION office_work.reject_history_change();
CREATE TRIGGER immutable_results BEFORE UPDATE OR DELETE OR TRUNCATE ON office_work.results FOR EACH STATEMENT EXECUTE FUNCTION office_work.reject_history_change();
CREATE TRIGGER immutable_handoffs BEFORE UPDATE OR DELETE OR TRUNCATE ON office_work.handoffs FOR EACH STATEMENT EXECUTE FUNCTION office_work.reject_history_change();
CREATE TRIGGER immutable_reviews BEFORE UPDATE OR DELETE OR TRUNCATE ON office_work.reviews FOR EACH STATEMENT EXECUTE FUNCTION office_work.reject_history_change();
CREATE TRIGGER immutable_receipts BEFORE UPDATE OR DELETE OR TRUNCATE ON office_work.receipts FOR EACH STATEMENT EXECUTE FUNCTION office_work.reject_history_change();

-- Production callers must be bound to stable worker identities before granting EXECUTE.
CREATE FUNCTION office_work.claim_work(p_task text,p_attempt integer,p_worker text,p_lease_seconds integer)
RETURNS integer LANGUAGE plpgsql SET search_path=pg_catalog,office_work AS $$
DECLARE t office_work.tasks%ROWTYPE; next_gen integer;
BEGIN
 IF p_worker IS NULL OR p_worker='' OR p_lease_seconds IS NULL OR p_lease_seconds NOT BETWEEN 1 AND 900 THEN
  RAISE EXCEPTION 'invalid claim' USING ERRCODE='22023'; END IF;
 SELECT * INTO t FROM office_work.tasks WHERE id=p_task FOR UPDATE;
 IF NOT FOUND OR t.current_attempt IS DISTINCT FROM p_attempt OR t.status NOT IN ('queued','running','revision_requested') THEN
  RAISE EXCEPTION 'not runnable' USING ERRCODE='P0001'; END IF;
 UPDATE office_work.attempts SET generation=generation+1,worker=p_worker,lease_until=clock_timestamp()+make_interval(secs=>p_lease_seconds)
 WHERE task_id=p_task AND attempt=p_attempt AND (lease_until IS NULL OR lease_until<=clock_timestamp()) RETURNING generation INTO next_gen;
 IF NOT FOUND THEN RAISE EXCEPTION 'lease already held' USING ERRCODE='P0001'; END IF;
 UPDATE office_work.tasks SET status='running' WHERE id=p_task;
 INSERT INTO office_work.events(task_id,attempt,kind,actor,detail) VALUES(p_task,p_attempt,'worker_started',p_worker,jsonb_build_object('generation',next_gen));
 RETURN next_gen;
END; $$;
CREATE FUNCTION office_work.checkpoint_work(p_task text,p_attempt integer,p_worker text,p_gen integer,p_step text,p_output jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,office_work AS $$
DECLARE t office_work.tasks%ROWTYPE; a office_work.attempts%ROWTYPE; prior jsonb;
BEGIN
 IF p_step IS NULL OR p_step='' OR p_output IS NULL THEN RAISE EXCEPTION 'invalid step' USING ERRCODE='22023'; END IF;
 SELECT * INTO t FROM office_work.tasks WHERE id=p_task FOR UPDATE;
 IF NOT FOUND OR t.current_attempt IS DISTINCT FROM p_attempt OR t.status<>'running' THEN
  RAISE EXCEPTION 'not runnable' USING ERRCODE='P0001'; END IF;
 SELECT * INTO a FROM office_work.attempts WHERE task_id=p_task AND attempt=p_attempt FOR UPDATE;
 IF NOT FOUND OR a.worker IS DISTINCT FROM p_worker OR a.generation IS DISTINCT FROM p_gen OR a.lease_until IS NULL OR a.lease_until<=clock_timestamp() THEN
  RAISE EXCEPTION 'inactive lease' USING ERRCODE='P0001'; END IF;
 SELECT output INTO prior FROM office_work.steps WHERE task_id=p_task AND attempt=p_attempt AND step=p_step;
 IF FOUND THEN RETURN prior; END IF;
 INSERT INTO office_work.steps VALUES(p_task,p_attempt,p_step,p_gen,p_output);
 INSERT INTO office_work.events(task_id,attempt,kind,actor,detail) VALUES(p_task,p_attempt,'step_completed',p_worker,jsonb_build_object('step',p_step,'generation',p_gen));
 IF a.lease_until<=clock_timestamp() THEN RAISE EXCEPTION 'expired during checkpoint' USING ERRCODE='P0001'; END IF;
 RETURN p_output;
END; $$;
CREATE FUNCTION office_work.save_work(p_task text,p_attempt integer,p_worker text,p_gen integer,p_result text,p_summary jsonb)
RETURNS text LANGUAGE plpgsql SET search_path=pg_catalog,office_work AS $$
DECLARE t office_work.tasks%ROWTYPE; a office_work.attempts%ROWTYPE;
BEGIN
 SELECT * INTO t FROM office_work.tasks WHERE id=p_task FOR UPDATE;
 IF NOT FOUND OR t.current_attempt IS DISTINCT FROM p_attempt OR t.status<>'running' THEN
  RAISE EXCEPTION 'not runnable' USING ERRCODE='P0001'; END IF;
 SELECT * INTO a FROM office_work.attempts WHERE task_id=p_task AND attempt=p_attempt FOR UPDATE;
 IF NOT FOUND OR a.worker IS DISTINCT FROM p_worker OR a.generation IS DISTINCT FROM p_gen OR a.lease_until IS NULL OR a.lease_until<=clock_timestamp() THEN
  RAISE EXCEPTION 'inactive lease' USING ERRCODE='P0001'; END IF;
 INSERT INTO office_work.results VALUES(p_result,p_task,p_attempt,p_gen,p_summary);
 INSERT INTO office_work.events(task_id,attempt,kind,actor,detail) VALUES(p_task,p_attempt,'result_saved',p_worker,jsonb_build_object('result_id',p_result,'generation',p_gen));
 UPDATE office_work.tasks SET status='result_saved' WHERE id=p_task;
 IF a.lease_until<=clock_timestamp() THEN RAISE EXCEPTION 'expired during commit' USING ERRCODE='P0001'; END IF;
 RETURN p_result;
END; $$;
CREATE FUNCTION office_work.handoff_work(p_id text,p_task text,p_attempt integer,p_result text,p_actor text)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,office_work AS $$
DECLARE t office_work.tasks%ROWTYPE;
BEGIN
 SELECT * INTO t FROM office_work.tasks WHERE id=p_task FOR UPDATE;
 IF NOT FOUND OR t.current_attempt IS DISTINCT FROM p_attempt OR t.status<>'result_saved' THEN
  RAISE EXCEPTION 'not ready for review' USING ERRCODE='P0001'; END IF;
 INSERT INTO office_work.handoffs VALUES(p_id,p_task,p_attempt,p_result);
 UPDATE office_work.tasks SET status='awaiting_review' WHERE id=p_task;
 INSERT INTO office_work.events(task_id,attempt,kind,actor,detail) VALUES(p_task,p_attempt,'handed_off',p_actor,jsonb_build_object('result_id',p_result,'handoff_id',p_id));
END; $$;

-- A service must bind p_actor to a verified reviewer. No direct grants or network endpoints here.
CREATE FUNCTION office_work.review(p_id text,p_task text,p_attempt integer,p_result text,p_decision text,p_key text,p_actor text)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,office_work AS $$
DECLARE request jsonb; response jsonb; prior office_work.receipts%ROWTYPE; t office_work.tasks%ROWTYPE;
BEGIN
 IF p_key IS NULL OR p_key='' OR p_actor IS NULL OR p_actor='' OR p_decision IS NULL OR p_decision NOT IN ('approved','rejected') THEN
   RAISE EXCEPTION 'invalid review' USING ERRCODE='22023';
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
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA office_work FROM PUBLIC;
COMMIT;
