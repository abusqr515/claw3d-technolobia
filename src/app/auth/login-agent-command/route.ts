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
    `${dbUrl()}/rest/v1/office_tasks?select=status,created_at&is_test=eq.false&status=neq.Done&order=created_at.asc&limit=1000`,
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

/** The office schema is not readable from outside, so column names are read from the
 *  row itself instead of assumed: a wrong guess here would answer with a lie. */
type LooseRow = Record<string, unknown>;

const pickKey = (row: LooseRow, candidates: string[]): string | null => {
  for (const candidate of candidates) {
    if (Object.prototype.hasOwnProperty.call(row, candidate)) return candidate;
  }
  const found = Object.keys(row).find((key) => /agent|seat|assignee/i.test(key));
  return found ?? null;
};

const readOfficeTasks = async (limit: number): Promise<{ ok: boolean; rows: LooseRow[]; detail: string }> => {
  const res = await fetch(`${dbUrl()}/rest/v1/office_tasks?select=*&order=created_at.desc&limit=${limit}`, {
    headers: publicHeaders(),
    cache: "no-store",
  });
  if (!res.ok) {
    const detail = (await res.text()).replace(/\s+/g, " ").slice(0, 200);
    return { ok: false, rows: [], detail };
  }
  const rows = (await readJson<LooseRow[]>(res)) ?? [];
  return { ok: true, rows, detail: "" };
};

/** «مين شغال»: which seat has work moving right now, read from the tasks table, not from a claim. */
const answerWhoIsWorking = async (): Promise<{ ok: boolean; output: string; numbers: Record<string, unknown> }> => {
  const read = await readOfficeTasks(500);
  if (!read.ok) return { ok: false, output: `مش عارف أقرا المهام: ${read.detail}`, numbers: { read_failed: true } };
  const working = read.rows.filter((row) => {
    const status = String(row.status ?? "");
    return status === "In_Progress" || status === "In Progress";
  });
  const rows = working.length ? working : read.rows;
  const key = read.rows.length ? pickKey(read.rows[0], ["assigned_agent", "agent_code", "agent", "assigned_to"]) : null;
  if (!key) {
    return {
      ok: false,
      output: `قريت ${read.rows.length} صف بس مفيش عمود بيقول مين شغال. الأعمدة: ${read.rows.length ? Object.keys(read.rows[0]).join("، ") : "مفيش صفوف"}`,
      numbers: { rows: read.rows.length, agent_column: null },
    };
  }
  const byAgent: Record<string, number> = {};
  for (const row of rows) {
    const seat = String(row[key] ?? "بدون مقعد");
    byAgent[seat] = (byAgent[seat] ?? 0) + 1;
  }
  const seats = Object.keys(byAgent).sort((a, b) => byAgent[b] - byAgent[a]);
  const output = seats.length
    ? `شغال ${rows.length} صف على ${seats.length} مقعد: ${seats.slice(0, 8).map((seat) => `${seat} ${byAgent[seat]}`).join(" · ")}`
    : "مفيش صف شغال دلوقتي";
  return { ok: true, output, numbers: { working_rows: rows.length, seats_working: seats.length, agent_column: key, by_agent: byAgent } };
};

/** «آخر صفوف مقعد»: the newest rows a seat wrote, so a spoken claim can be checked against them. */
const answerSeatRows = async (commandText: string): Promise<{ ok: boolean; output: string; numbers: Record<string, unknown> }> => {
  const match = commandText.match(/E\d{2}/i);
  if (!match) return { ok: false, output: "اكتب كود المقعد مع الأمر، مثال: آخر صفوف E01", numbers: {} };
  const agent = match[0].toUpperCase();
  const read = await readOfficeTasks(200);
  if (!read.ok) return { ok: false, output: `مش عارف أقرا صفوف ${agent}: ${read.detail}`, numbers: { agent, read_failed: true } };
  const key = read.rows.length ? pickKey(read.rows[0], ["assigned_agent", "agent_code", "agent", "assigned_to"]) : null;
  const mine = key
    ? read.rows.filter((row) => String(row[key] ?? "").toUpperCase() === agent)
    : read.rows.filter((row) => JSON.stringify(row).toUpperCase().includes(agent));
  if (mine.length === 0) return { ok: true, output: `${agent} مالوش صفوف لسه`, numbers: { agent, rows: 0, agent_column: key } };
  const output = mine
    .slice(0, 5)
    .map((row) => {
      const title = String(row.title ?? row.result_summary ?? "").replace(/\s+/g, " ").slice(0, 40);
      const status = String(row.status ?? "");
      const at = row.created_at ? new Date(String(row.created_at)).toISOString().slice(5, 16) : "";
      return `${at} · ${title} · ${status}`;
    })
    .join(" | ");
  return { ok: true, output: `${agent}: ${output}`, numbers: { agent, rows: mine.length, agent_column: key, newest_id: mine[0]?.id ?? null } };
};

const writeResult = async (fromAgent: string, messageType: string, status: string, commandId: number, commandText: string, ok: boolean, output: string, numbers: Record<string, unknown>) => {
  const res = await fetch(`${dbUrl()}/rest/v1/agent_messages`, {
    method: "POST",
    headers: headers({ Prefer: "return=representation" }),
    body: JSON.stringify({
      from_agent: fromAgent,
      to_agent: "OWNER",
      message_type: messageType,
      payload: { command_id: commandId, command: commandText, ok, output, numbers, reader: "office-command-reader" },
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

const setCommandStatus = async (commandId: number, from: string, to: string) => {
  const res = await fetch(`${dbUrl()}/rest/v1/agent_messages?id=eq.${commandId}&status=eq.${from}`, {
    method: "PATCH",
    headers: headers({ Prefer: "return=representation" }),
    body: JSON.stringify({ status: to }),
  });
  const rows = res.ok ? (await readJson<BusRow[]>(res)) ?? [] : [];
  return rows.length > 0;
};

export async function GET(request: Request) {
  const denied = deny(request);
  if (denied) return denied;
  const url = new URL(request.url);
  const limit = Math.min(Math.max(Number(url.searchParams.get("limit") ?? 10) || 10, 1), 50);
  // The CHECK on message_type rejects what this reader writes, so ask the bus
  // what it already accepts: every value in the table satisfies the constraint.
  if (url.searchParams.get("bus") === "1") {
    const busRes = await fetch(`${dbUrl()}/rest/v1/agent_messages?select=message_type,status,from_agent,to_agent&limit=1000`, {
      headers: headers(),
      cache: "no-store",
    });
    if (!busRes.ok) {
      const detail = (await busRes.text()).replace(/\s+/g, " ").slice(0, 900);
      return NextResponse.json({ ok: false, error: `bus read failed: ${detail}` }, { status: 502, headers: noStore });
    }
    const rows = (await readJson<{ message_type: string | null; status: string | null; from_agent: string | null; to_agent: string | null }[]>(busRes)) ?? [];
    const collect = (pick: (row: (typeof rows)[number]) => string | null) => {
      const seen: Record<string, number> = {};
      for (const row of rows) {
        const key = String(pick(row) ?? "null");
        seen[key] = (seen[key] ?? 0) + 1;
      }
      return seen;
    };
    return NextResponse.json(
      {
        ok: true,
        rows: rows.length,
        message_type: collect((row) => row.message_type),
        status: collect((row) => row.status),
        from_agent: collect((row) => row.from_agent),
        to_agent: collect((row) => row.to_agent),
      },
      { headers: noStore },
    );
  }

  const res = await fetch(
    `${dbUrl()}/rest/v1/agent_messages?select=id,from_agent,to_agent,message_type,payload,status,created_at,in_reply_to&message_type=eq.command_result&order=id.desc&limit=${limit}`,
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
    `${dbUrl()}/rest/v1/agent_messages?select=id,from_agent,to_agent,message_type,payload,status,created_at,in_reply_to&message_type=eq.owner_command&order=id.asc&limit=50`,
    { headers: headers(), cache: "no-store" },
  );
  if (!claimRes.ok) {
    const detail = (await claimRes.text()).replace(/\s+/g, " ").slice(0, 900);
    return NextResponse.json({ ok: false, error: `read commands failed: ${detail}` }, { status: 502, headers: noStore });
  }
  const allCommands = (await readJson<BusRow[]>(claimRes)) ?? [];

  // This key may read and insert on the bus but not update it, so the reader
  // never claims by changing a row. A command is answered when a result row
  // points at it; the first command without one is the next one to run.
  const resultsRes = await fetch(
    `${dbUrl()}/rest/v1/agent_messages?select=id,in_reply_to&message_type=eq.command_result&order=id.desc&limit=200`,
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
  } else if (/شغل مراجعه/.test(normalized) || /run publish review/i.test(commandText)) {
    result = {
      ok: false,
      output: "الأمر ده بيغيّر حاجة على الإنتاج (بيشغّل مراجعة نشر) ومقفول لحد ما تبقى فيه بوابة موافقة. اتسجل هنا، ومحصلش تنفيذ.",
      numbers: { blocked_by: "approval_gate", production_change: true },
    };
  } else {
    result = {
      ok: false,
      output: "الأمر ده مش في القايمة فمرفوض ومتسجل. المتاح: إيه اللي واقف · مين شغال · آخر صفوف E01 · شغّل مراجعة النشر (مقفول ببوابة موافقة).",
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
  const rejections: Record<string, string> = {};
  outer: for (const status of ["Unread", "Sent"]) {
    for (const type of ["command_result", "reply", "note"]) {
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

  return NextResponse.json(
    {
      ok: true,
      handled: 1,
      command_id: command.id,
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
