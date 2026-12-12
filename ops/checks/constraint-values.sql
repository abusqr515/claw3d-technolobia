-- Every CHECK constraint that guards a value we write from code.
-- Run this before writing a literal into a column that has a CHECK: the database
-- is the source of truth for the allowed list, not the code, not memory.
--   psql "$DATABASE_URL" -f ops/checks/constraint-values.sql
SELECT c.conrelid::regclass AS table_name,
       c.conname          AS constraint_name,
       pg_get_constraintdef(c.oid) AS definition
FROM pg_constraint c
JOIN pg_namespace n ON n.oid = c.connamespace
WHERE c.contype = 'c'
  AND n.nspname IN ('public', 'office')
  AND c.conrelid::regclass::text IN (
    'public.audit_log', 'public.research_findings', 'public.research_keys',
    'public.office_tasks', 'office.agent_messages'
  )
ORDER BY 1, 2;
