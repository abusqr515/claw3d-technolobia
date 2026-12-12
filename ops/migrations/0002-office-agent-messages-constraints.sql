-- 0002 · قيود office.agent_messages — كانت في الداتابيز بس، ومش في الريبو.
--
-- المصدر: pg_constraint على مشروع Supabase `owtyisonvbcskfzvlznw`، مقروء 2026-12-12T12:38Z.
-- الأمر اللي طلّعها:
--   select conname, pg_get_constraintdef(oid)
--     from pg_constraint where conrelid='office.agent_messages'::regclass order by conname;
--
-- السبب: راوت المنفّذ كان بيكتب صف النتيجة بـ status='Executed' من غير read_at و executed_at،
-- وبنوع handoff من غير task_id، وبـ ack من غير مفتاح in_reply_to جوه الحمولة.
-- التلاتة اترفضوا في تشغيل واحد (run 48974906464) والتشغيل رجع 502، وصف النتيجة فضل صفر.
--
-- الملف ده idempotent: بيعدّي على قاعدة فيها القيود بالفعل من غير ما يلمسها.
-- ومفيهوش transaction control، عشان يشتغل جوه أي transaction.

-- 1) الحالة والوقت: Executed معناها اتقرا واتنفّذ، والعمودين لازم يتكتبوا مع بعض.
do $do$
begin
  if not exists (select 1 from pg_constraint
                  where conrelid = 'office.agent_messages'::regclass
                    and conname  = 'agent_messages_status_times_check') then
    alter table office.agent_messages
      add constraint agent_messages_status_times_check
      check ((((status = 'Unread'::text)   and (read_at is null)     and (executed_at is null))
           or ((status = 'Read'::text)     and (read_at is not null) and (executed_at is null))
           or ((status = 'Executed'::text) and (read_at is not null) and (executed_at is not null))));
  end if;
end
$do$;

-- 2) التسليم والمراجعة مربوطين بمهمة حقيقية: task_id مش اختياري.
do $do$
begin
  if not exists (select 1 from pg_constraint
                  where conrelid = 'office.agent_messages'::regclass
                    and conname  = 'agent_messages_handoff_needs_task') then
    alter table office.agent_messages
      add constraint agent_messages_handoff_needs_task
      check (((message_type <> all (array['handoff'::text, 'review_request'::text])) or (task_id is not null)));
  end if;
end
$do$;

-- 3) الإيصال لازم يشاور على الرسالة اللي بيرد عليها جوه الحمولة نفسها.
do $do$
begin
  if not exists (select 1 from pg_constraint
                  where conrelid = 'office.agent_messages'::regclass
                    and conname  = 'agent_messages_ack_ref_check') then
    alter table office.agent_messages
      add constraint agent_messages_ack_ref_check
      check (((message_type <> 'ack'::text) or (payload ? 'in_reply_to'::text)));
  end if;
end
$do$;

-- 4) الأنواع المسموحة على الباص.
do $do$
begin
  if not exists (select 1 from pg_constraint
                  where conrelid = 'office.agent_messages'::regclass
                    and conname  = 'agent_messages_message_type_check') then
    alter table office.agent_messages
      add constraint agent_messages_message_type_check
      check ((message_type = any (array['handoff'::text, 'data_sync'::text, 'conflict_lock'::text,
                                         'review_request'::text, 'ack'::text, 'alert'::text,
                                         'owner_command'::text])));
  end if;
end
$do$;

-- 5) الحالات المسموحة.
do $do$
begin
  if not exists (select 1 from pg_constraint
                  where conrelid = 'office.agent_messages'::regclass
                    and conname  = 'agent_messages_status_check') then
    alter table office.agent_messages
      add constraint agent_messages_status_check
      check ((status = any (array['Unread'::text, 'Read'::text, 'Executed'::text])));
  end if;
end
$do$;

-- 6) مين يقدر يبعت على الباص: OWNER، أو وكيل موجود فعلًا في office.agents_state.
--    ده مش قيد جدول، ده trigger — وسببه إن «أمر مالك» بقى يتبعت من أي وكيل (شوف D-07).
create or replace function office.msg_agents_ok()
 returns trigger
 language plpgsql
as $function$ begin if new.from_agent<>'OWNER' and not exists(select 1 from office.agents_state where agent_key=new.from_agent) then raise exception 'bad from_agent %',new.from_agent; end if; if new.to_agent not in ('OWNER','ALL') and not exists(select 1 from office.agents_state where agent_key=new.to_agent) then raise exception 'bad to_agent %',new.to_agent; end if; return new; end $function$;

do $do$
begin
  if not exists (select 1 from pg_trigger
                  where tgrelid = 'office.agent_messages'::regclass
                    and tgname  = 'agent_messages_agents_ok') then
    create trigger agent_messages_agents_ok
      before insert or update on office.agent_messages
      for each row execute function office.msg_agents_ok();
  end if;
end
$do$;
