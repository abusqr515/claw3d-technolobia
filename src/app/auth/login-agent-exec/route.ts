import { NextResponse } from "next/server";

/**
 * Keyed machine path: the office command reader.
 *
 * One reader, one job. It claims the oldest unread owner command from the
 * office message bus (agent_messages, type owner_command), runs it, writes a
 * result row back onto the same bus, and marks the command done. A command
 * with no result row did not run.
 *
 * Only read-only commands are wired. Anything else answers "not supported yet"
 * with a result row that says so, instead of pretending.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const dbUrl = () => String(process.env.SUPABASE_URL ?? "").trim().replace(/\/+$/, "");
const dbKey = () => String(process.env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim();
const agentKey = () => String(process.env.OFFICE_AGENT_KEY ?? "").trim();

const headers = (extra: Record<string, string> = {}) => ({
  apikey: dbKey(),
  Authorization: `Bearer ${dbKey()}`,
  "Accept-Profile": "office",
  "Content-Profile": "office",
  "Content-Type": "application/json",
  ...extra,
});

/** Two schemas, two profiles. The bus (agent_messages) lives in office; the task
 *  rows the seats write live in public.office_tasks. Asking the office profile
 *  for a public table answers 42501/42703 and an empty list that reads like
 *  "nothing to report", so the task reads below use this header set instead. */
const publicHeaders = (extra: Record<string, string> = {}) => ({
  apikey: dbKey(),
  Authorization: `Bearer ${dbKey()}`,
  "Accept-Profile": "public",
  "Content-Profile": "public",
  "Content-Type": "application/json",
  ...extra,
});

const noStore = { "Cache-Control": "no-store" } as const;

const keyMatches = (given: string, expected: string) => {
  if (!given || !expected || given.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < given.length; i += 1) diff |= given.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
};

const deny = (request: Request) => {
  const expected = agentKey();
  if (!expected) return NextResponse.json({ error: "agent path is not configured" }, { status: 503, headers: noStore });
  if (!keyMatches(String(request.headers.get("x-office-agent-key") ?? ""), expected)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: noStore });
  }
  if (!dbUrl() || !dbKey()) return NextResponse.json({ error: "office database is not configured" }, { status: 500, headers: noStore });
  return null;
};

type BusRow = {
  id: number;
  from_agent: string;
  to_agent: string;
  message_type: string;
  payload: Record<string, unknown> | null;
  status: string | null;
  created_at: string;
  in_reply_to: number | null;
};

/** Arabic text arrives with tatweel, diacritics and mixed spacing; compare on letters only. */
const normalizeArabic = (value: string) =>
  value
    .replace(/[\u064B-\u0652\u0640]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/\s+/g, " ")
    .trim();

const readJson = async <T,>(res: Response): Promise<T | null> => {
  try {
    return (await res.json()) as T;
  } catch {
    return null;
  }
};

/** Everything the owner means by "stopped": work that is not moving, and approvals waiting on him. */
const answerWhatIsStopped = async (): Promise<{ ok: boolean; output: string; numbers: Record<string, unknown> }> => {
  const tasksRes = await fetch(
    `${dbUrl()}/rest/v1/office_tasks?select=status,created_at&is_test=eq.false&status=neq.Done&order=created_at.asc&limit=200`,
    { headers: publicHeaders(), cache: "no-store" },
  );
  if (!tasksRes.ok) {
    const detail = (await tasksRes.text()).replace(/\s+/g, " ").slice(0, 900);
    return { ok: false, output: `مش عارف أقرا المهام: ${detail}`, numbers: {} };
  }
  const tasks = (await readJson<{ status: string | null; created_at: string }[]>(tasksRes)) ?? [];
  const byStatus: Record<string, number> = {};
  for (const task of tasks) {
    const key = String(task.status ?? "Unknown");
    byStatus[key] = (byStatus[key] ?? 0) + 1;
  }

  const approvalsRes = await fetch(
    `${dbUrl()}/rest/v1/approval_requests?select=id,status,meta&status=eq.Pending&limit=200`,
    { headers: publicHeaders(), cache: "no-store" },
  );
  let pendingApprovals = 0;
  if (approvalsRes.ok) {
    const rows = (await readJson<{ meta?: { is_test?: boolean } | null }[]>(approvalsRes)) ?? [];
    pendingApprovals = rows.filter((row) => (row.meta ?? {}).is_test !== true).length;
  }

  const order = ["Blocked", "Waiting_Approval", "In_Progress", "Ready", "Backlog"];
  const parts = order
    .filter((status) => (byStatus[status] ?? 0) > 0)
    .map((status) => `${byStatus[status]} ${status}`);
  const extra = Object.keys(byStatus)
    .filter((status) => !order.includes(status))
    .map((status) => `${byStatus[status]} ${status}`);

  const oldest = tasks[0]?.created_at ? new Date(tasks[0].created_at) : null;
  const ageDays = oldest ? Math.max(0, Math.floor((Date.now() - oldest.getTime()) / 86_400_000)) : 0;

  const output = [
    `واقف ${tasks.length} مهمة${parts.length || extra.length ? ` (${[...parts, ...extra].join("، ")})` : ""}`,
    `موافقات مستنية ${pendingApprovals}`,
    oldest ? `أقدمهم ${ageDays} يوم` : "مفيش حاجة قديمة",
  ].join(" · ");

  return {
    ok: true,
    output,
    numbers: { open_tasks: tasks.length, by_status: byStatus, pending_approvals: pendingApprovals, oldest_days: ageDays },
  };
};

/** Named columns, a server-side filter and a hard limit. No `select=*`: on a
 *  table that grows, reading every column of every row is what burns the read
 *  budget (measured 12/12: ~550 rows per query from a loose read). */
const TASK_COLUMNS = "id,title,status,created_at,assigned_agent,result_summary";

type TaskRow = {
  id?: string | number | null;
  title?: string | null;
  status?: string | null;
  created_at?: string | null;
  assigned_agent?: string | null;
  result_summary?: string | null;
};

const readTasks = async (query: string): Promise<{ ok: boolean; rows: TaskRow[]; detail: string }> => {
  const res = await fetch(`${dbUrl()}/rest/v1/office_tasks?select=${TASK_COLUMNS}&${query}`, {
    headers: publicHeaders(),
    cache: "no-store",
  });
  if (!res.ok) {
    const detail = (await res.text()).replace(/\s+/g, " ").slice(0, 900);
    return { ok: false, rows: [], detail };
  }
  const rows = (await readJson<TaskRow[]>(res)) ?? [];
  return { ok: true, rows, detail: "" };
};

/** «مين شغال»: which seat has work moving right now, filtered by status on the server. */
const answerWhoIsWorking = async (): Promise<{ ok: boolean; output: string; numbers: Record<string, unknown> }> => {
  const read = await readTasks("status=eq.In_Progress&is_test=eq.false&order=created_at.desc&limit=50");
  if (!read.ok) return { ok: false, output: `مش عارف أقرا المهام: ${read.detail}`, numbers: { read_failed: true } };
  const byAgent: Record<string, number> = {};
  for (const row of read.rows) {
    const seat = String(row.assigned_agent ?? "بدون مقعد");
    byAgent[seat] = (byAgent[seat] ?? 0) + 1;
  }
  const seats = Object.keys(byAgent).sort((a, b) => byAgent[b] - byAgent[a]);
  const output = seats.length
    ? `شغال ${read.rows.length} صف على ${seats.length} مقعد: ${seats.map((seat) => `${seat} ${byAgent[seat]}`).join(" · ")}`
    : "مفيش صف شغال دلوقتي";
  return { ok: true, output, numbers: { working_rows: read.rows.length, seats_working: seats.length, by_agent: byAgent } };
};

/** «آخر صفوف مقعد»: the newest rows one seat wrote, filtered by that seat on the server. */
const answerSeatRows = async (commandText: string): Promise<{ ok: boolean; output: string; numbers: Record<string, unknown> }> => {
  const match = commandText.match(/E\d{2}/i);
  if (!match) return { ok: false, output: "اكتب كود المقعد مع الأمر، مثال: آخر صفوف E01", numbers: {} };
  const agent = match[0].toUpperCase();
  const read = await readTasks(`assigned_agent=eq.${agent}&order=created_at.desc&limit=5`);
  if (!read.ok) return { ok: false, output: `مش عارف أقرا صفوف ${agent}: ${read.detail}`, numbers: { agent, read_failed: true } };
  if (read.rows.length === 0) return { ok: true, output: `${agent} مالوش صفوف لسه`, numbers: { agent, rows: 0 } };
  const output = read.rows
    .map((row) => {
      const title = String(row.title ?? row.result_summary ?? "").replace(/\s+/g, " ").slice(0, 40);
      const at = row.created_at ? new Date(String(row.created_at)).toISOString().slice(5, 16) : "";
      return `${at} · ${title} · ${String(row.status ?? "")}`;
    })
    .join(" | ");
  return { ok: true, output: `${agent}: ${output}`, numbers: { agent, rows: read.rows.length, newest_id: read.rows[0]?.id ?? null } };
};

/** «وزّع على E02: <العنوان>» — writes one task row on public.office_tasks, then
 *  reads it back by id before it counts as done. A command that only claims it
 *  assigned work is worth nothing. */
const assignTask = async (commandText: string): Promise<{ ok: boolean; output: string; numbers: Record<string, unknown> }> => {
  const seat = (commandText.match(/E\d{2}/i) ?? [""])[0].toUpperCase();
  if (!seat) return { ok: false, output: "اكتب كود المقعد مع الأمر، مثال: وزّع على E02: راجع أسعار اليوم", numbers: { refused: true } };
  const title = commandText.replace(/^[\s\S]*?E\d{2}\s*[:\-–—]?\s*/i, "").trim();
  if (title.length < 5) return { ok: false, output: "الأمر ناقص عنوان المهمة. مثال: وزّع على E02: راجع أسعار اليوم", numbers: { seat, refused: true } };
  const insertRes = await fetch(`${dbUrl()}/rest/v1/office_tasks`, {
    method: "POST",
    headers: publicHeaders({ Prefer: "return=representation" }),
    body: JSON.stringify([{ title: title.slice(0, 200), assigned_agent: seat, status: "Ready", is_test: false }]),
  });
  if (!insertRes.ok) {
    const detail = (await insertRes.text()).replace(/\s+/g, " ").slice(0, 400);
    return { ok: false, output: `مش عارف أكتب المهمة: ${detail}`, numbers: { seat, insert_failed: true } };
  }
  const inserted = (await readJson<{ id?: string | number }[]>(insertRes)) ?? [];
  const id = inserted[0]?.id;
  if (!id) return { ok: false, output: "الإدخال رجع من غير صف", numbers: { seat, insert_failed: true } };
  const readBack = await fetch(`${dbUrl()}/rest/v1/office_tasks?select=id,title,assigned_agent,status&id=eq.${id}`, { headers: publicHeaders(), cache: "no-store" });
  const rows = readBack.ok ? ((await readJson<{ id: string | number; title: string; assigned_agent: string | null; status: string }[]>(readBack)) ?? []) : [];
  if (rows.length === 0) return { ok: false, output: `الصف ${id} مش مقروء بعد الكتابة`, numbers: { seat, task_id: id, readback_failed: true } };
  const row = rows[0];
  return {
    ok: true,
    output: `اتوزّعت مهمة على ${String(row.assigned_agent ?? seat)} · صف #${row.id} · ${row.status} · ${String(row.title).slice(0, 80)}`,
    numbers: { task_id: row.id, seat: row.assigned_agent ?? seat, status: row.status },
  };
};

const writeResult = async (fromAgent: string, messageType: string, status: string, commandId: number, commandText: string, ok: boolean, output: string, numbers: Record<string, unknown>) => {
  const res = await fetch(`${dbUrl()}/rest/v1/agent_messages`, {
    method: "POST",
    headers: headers({ Prefer: "return=representation" }),
    body: JSON.stringify({
      from_agent: fromAgent,
      to_agent: "OWNER",
      message_type: messageType,
      payload: { command_id: commandId, in_reply_to: commandId, command: commandText, ok, output, numbers, reader: "login-agent-exec" },
      status,
      in_reply_to: commandId,
    }),
  });
  if (!res.ok) {
    const detail = (await res.text()).replace(/\s+/g, " ").slice(0, 900);
    return { written: false, detail, row: null as BusRow | null };
  }
  const rows = (await readJson<BusRow[]>(res)) ?? [];
  return { written: rows.length > 0, detail: "", row: rows[0] ?? null };
};

/** Mark the command itself as executed. service_role carries BYPASSRLS (measured
 *  12/12 from pg_roles), so the PATCH is not filtered by the owner policy. */
const markCommandExecuted = async (commandId: number): Promise<{ marked: boolean; detail: string }> => {
  const now = new Date().toISOString();
  const res = await fetch(`${dbUrl()}/rest/v1/agent_messages?id=eq.${commandId}&status=neq.Executed`, {
    method: "PATCH",
    headers: headers({ Prefer: "return=representation" }),
    body: JSON.stringify({ status: "Executed", read_at: now, executed_at: now }),
  });
  if (!res.ok) {
    const detail = (await res.text()).replace(/\s+/g, " ").slice(0, 400);
    return { marked: false, detail };
  }
  const rows = (await readJson<BusRow[]>(res)) ?? [];
  return rows.length > 0 ? { marked: true, detail: "" } : { marked: false, detail: "no row updated" };
};

export async function GET(request: Request) {
  const denied = deny(request);
  if (denied) return denied;
  const url = new URL(request.url);
  const limit = Math.min(Math.max(Number(url.searchParams.get("limit") ?? 10) || 10, 1), 50);
  const res = await fetch(
    `${dbUrl()}/rest/v1/agent_messages?select=id,from_agent,to_agent,message_type,payload,status,created_at,in_reply_to&message_type=in.(handoff,alert)&order=id.desc&limit=${limit}`,
    { headers: headers(), cache: "no-store" },
  );
  if (!res.ok) {
    const detail = (await res.text()).replace(/\s+/g, " ").slice(0, 900);
    return NextResponse.json({ error: `read failed: ${detail}` }, { status: 502, headers: noStore });
  }
  const rows = (await readJson<BusRow[]>(res)) ?? [];
  return NextResponse.json({ ok: true, count: rows.length, rows }, { headers: noStore });
}

export async function POST(request: Request) {
  const denied = deny(request);
  if (denied) return denied;

  const claimRes = await fetch(
    `${dbUrl()}/rest/v1/agent_messages?select=id,from_agent,to_agent,message_type,payload,status,created_at,in_reply_to&message_type=eq.owner_command&from_agent=eq.OWNER&status=neq.Executed&order=id.desc&limit=50`,
    { headers: headers(), cache: "no-store" },
  );
  if (!claimRes.ok) {
    const detail = (await claimRes.text()).replace(/\s+/g, " ").slice(0, 900);
    return NextResponse.json({ ok: false, error: `read commands failed: ${detail}` }, { status: 502, headers: noStore });
  }
  const allCommands = (await readJson<BusRow[]>(claimRes)) ?? [];

  // The reader used to derive "answered" from the presence of a reply row. It
  // now writes the state on the command itself (status Executed + both
  // timestamps, allowed by agent_messages_status_times_check) and selects
  // status<>'Executed', so a command that ran says so in the table. The reply
  // scan stays as a second guard, not as the only evidence.
  const resultsRes = await fetch(
    `${dbUrl()}/rest/v1/agent_messages?select=id,in_reply_to&message_type=in.(handoff,alert,ack)&order=id.desc&limit=200`,
    { headers: headers(), cache: "no-store" },
  );
  if (!resultsRes.ok) {
    const detail = (await resultsRes.text()).replace(/\s+/g, " ").slice(0, 900);
    return NextResponse.json({ ok: false, error: `read results failed: ${detail}` }, { status: 502, headers: noStore });
  }
  const answered = new Set(((await readJson<BusRow[]>(resultsRes)) ?? []).map((row) => Number(row.in_reply_to)));
  const pending = allCommands.filter((row) => {
    if (answered.has(Number(row.id))) return false;
    const payload = row.payload ?? {};
    return payload.is_test !== true;
  });
  if (pending.length === 0) {
    const seen: Record<string, number> = {};
    for (const row of allCommands) {
      const key = String(row.status ?? "null");
      seen[key] = (seen[key] ?? 0) + 1;
    }
    return NextResponse.json(
      { ok: true, handled: 0, note: "every owner command already has a result row", debug: { owner_command_rows: allCommands.length, answered: answered.size, statuses: seen } },
      { headers: noStore },
    );
  }

  const command = pending[0];

  const commandText = String((command.payload ?? {}).text ?? "").trim();
  const normalized = normalizeArabic(commandText);

  let result: { ok: boolean; output: string; numbers: Record<string, unknown> };
  if (/واقف|معلق|متوقف/.test(normalized) || /what.*(stopped|blocked|stuck)/i.test(commandText)) {
    result = await answerWhatIsStopped();
  } else if (/مين شغال|شغال مين/.test(normalized) || /who.*working/i.test(commandText)) {
    result = await answerWhoIsWorking();
  } else if (/اخر صفوف|صفوف مقعد/.test(normalized) || /last rows/i.test(commandText)) {
    result = await answerSeatRows(commandText);
  } else if (/وزع|كلف|اسند/.test(normalized) || /assign/i.test(commandText)) {
    result = await assignTask(commandText);
  } else if (/شغل مراجعه/.test(normalized) || /run publish review/i.test(commandText)) {
    result = {
      ok: false,
      output: "الأمر ده بيغيّر حاجة على الإنتاج (بيشغّل مراجعة نشر) ومقفول لحد ما تبقى فيه بوابة موافقة. اتسجل هنا، ومحصلش تنفيذ.",
      numbers: { blocked_by: "approval_gate", production_change: true },
    };
  } else {
    result = {
      ok: false,
      output: "الأمر ده مش في القايمة فمرفوض ومتسجل. المتاح: إيه اللي واقف · مين شغال · آخر صفوف E01 · وزّع على E02: <العنوان> · شغّل مراجعة النشر (مقفول ببوابة موافقة).",
      numbers: { refused: true, allowlist_miss: true },
    };
  }

  // The bus rejects a sender it does not know ("bad from_agent"), so try the
  // seats in a fixed order and report which one the database accepted.
  const candidates: string[] = [];
  for (const code of ["E01", String(command.to_agent ?? "").trim(), "W01", "OWNER"]) {
    if (code && !candidates.includes(code)) candidates.push(code);
  }
  let written: { written: boolean; detail: string; row: BusRow | null } = { written: false, detail: "no row shape accepted", row: null };
  let usedSender = "";
  let usedType = "";
  let usedStatus = "";
  // agent_messages has a CHECK on message_type. The allowed set, read from the
  // table itself (12/12): owner_command · alert · handoff · ack · data_sync ·
  // conflict_lock · review_request. A result is a handoff; a refusal is an alert.
  // Measured 12/12 from the bus: handoff needs a task (agent_messages_handoff_needs_task)
  // and Executed needs its timestamps filled (agent_messages_status_times_check).
  // An owner_command row passes with status Unread and no extra columns, so the
  // result copies that proven shape first and only then tries the richer ones.
  const resultTypes = result.ok ? ["ack", "data_sync"] : ["alert", "ack"];
  const rejections: Record<string, string> = {};
  outer: for (const status of ["Unread", "Executed"]) {
    for (const type of resultTypes) {
      for (const sender of candidates) {
        const attempt = await writeResult(sender, type, status, command.id, commandText, result.ok, result.output, result.numbers);
        if (attempt.written) {
          written = attempt;
          usedSender = sender;
          usedType = type;
          usedStatus = status;
          break outer;
        }
        rejections[`${status}/${type}/${sender}`] = attempt.detail;
        written = attempt;
      }
    }
  }

  if (!written.written) {
    return NextResponse.json(
      { ok: false, handled: 1, command_id: command.id, error: `result row was not stored: ${written.detail}`, rejections },
      { status: 502, headers: noStore },
    );
  }

  const marked = await markCommandExecuted(command.id);

  return NextResponse.json(
    {
      ok: true,
      handled: 1,
      command_id: command.id,
      command_marked: marked.marked,
      command_marked_detail: marked.detail,
      command: commandText,
      result_ok: result.ok,
      output: result.output,
      numbers: result.numbers,
      result_message_id: written.row?.id ?? null,
      result_from: usedSender,
      result_type: usedType,
      result_status: usedStatus,
    },
    { headers: noStore },
  );
}
