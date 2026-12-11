/**
 * The only module allowed to touch the office database.
 *
 * Server-only: SUPABASE_SERVICE_ROLE_KEY never leaves this process, never goes
 * into a client component and never into a public route. The key may be the new
 * `sb_secret_…` shape, so it is treated as an opaque string: sent as `apikey`
 * and as `Bearer`, never decoded, never inspected for a `role` claim.
 */
const readEnv = (name: string) => String(process.env[name] ?? "").trim();

export const officeDbBaseUrl = () => readEnv("SUPABASE_URL").replace(/\/+$/, "");
export const officeDbKey = () => readEnv("SUPABASE_SERVICE_ROLE_KEY");
export const isOfficeDbConfigured = () => Boolean(officeDbBaseUrl() && officeDbKey());

export const officeOwnerEmail = () => readEnv("OFFICE_OWNER_EMAIL");

const dbHeaders = (extra: Record<string, string> = {}) => ({
  apikey: officeDbKey(),
  Authorization: `Bearer ${officeDbKey()}`,
  "Accept-Profile": "office",
  "Content-Profile": "office",
  "Content-Type": "application/json",
  ...extra,
});

export type OfficeSettingsRow = {
  settings: Record<string, unknown>;
  version: number;
};

export class OfficeDbError extends Error {
  status: number;
  detail: string;
  constructor(message: string, status = 0, detail = "") {
    super(message);
    this.name = "OfficeDbError";
    this.status = status;
    this.detail = detail;
  }
}

/** Upstream error bodies are the only way to tell a missing schema from a bad key. */
const readFailure = async (label: string, res: Response): Promise<OfficeDbError> => {
  let detail = "";
  try {
    const text = await res.text();
    detail = text.replace(/\s+/g, " ").slice(0, 200);
  } catch {
    detail = "";
  }
  return new OfficeDbError(`${label} failed with status ${res.status}`, res.status, detail);
};

export const readOfficeSettings = async (userEmail: string): Promise<OfficeSettingsRow | null> => {
  const url = `${officeDbBaseUrl()}/rest/v1/office_settings?select=settings,version&user_email=eq.${encodeURIComponent(userEmail)}`;
  const res = await fetch(url, { headers: dbHeaders(), cache: "no-store" });
  if (!res.ok) {
    throw await readFailure("read", res);
  }
  const rows = (await res.json()) as Array<{ settings?: unknown; version?: unknown }>;
  if (!Array.isArray(rows) || rows.length === 0) return null;
  const settings = rows[0]?.settings;
  return {
    settings: settings && typeof settings === "object" ? (settings as Record<string, unknown>) : {},
    version: Number(rows[0]?.version ?? 0),
  };
};

export type OfficeWriteResult =
  | { ok: true; version: number }
  | { ok: false; conflict: true; currentVersion: number | null };

/**
 * Optimistic write: the update only lands when the stored version is still the
 * one the caller read. Zero matching rows means someone else wrote first.
 */
export const writeOfficeSettings = async (params: {
  userEmail: string;
  settings: Record<string, unknown>;
  expectedVersion: number;
}): Promise<OfficeWriteResult> => {
  const { userEmail, settings, expectedVersion } = params;
  const nowIso = new Date().toISOString();

  if (expectedVersion <= 0) {
    const url = `${officeDbBaseUrl()}/rest/v1/office_settings`;
    const res = await fetch(url, {
      method: "POST",
      headers: dbHeaders({ Prefer: "return=representation,resolution=ignore-duplicates" }),
      body: JSON.stringify([{ user_email: userEmail, settings, version: 1, updated_at: nowIso }]),
      cache: "no-store",
    });
    if (res.status === 409) {
      const current = await readOfficeSettings(userEmail).catch(() => null);
      return { ok: false, conflict: true, currentVersion: current?.version ?? null };
    }
    if (!res.ok) throw await readFailure("insert", res);
    const rows = (await res.json()) as Array<{ version?: unknown }>;
    if (!Array.isArray(rows) || rows.length === 0) {
      const current = await readOfficeSettings(userEmail).catch(() => null);
      return { ok: false, conflict: true, currentVersion: current?.version ?? null };
    }
    return { ok: true, version: Number(rows[0]?.version ?? 1) };
  }

  const url = `${officeDbBaseUrl()}/rest/v1/office_settings?user_email=eq.${encodeURIComponent(userEmail)}&version=eq.${expectedVersion}`;
  const res = await fetch(url, {
    method: "PATCH",
    headers: dbHeaders({ Prefer: "return=representation" }),
    body: JSON.stringify({ settings, version: expectedVersion + 1, updated_at: nowIso }),
    cache: "no-store",
  });
  if (!res.ok) throw await readFailure("update", res);
  const rows = (await res.json()) as Array<{ version?: unknown }>;
  if (!Array.isArray(rows) || rows.length === 0) {
    const current = await readOfficeSettings(userEmail).catch(() => null);
    return { ok: false, conflict: true, currentVersion: current?.version ?? null };
  }
  return { ok: true, version: Number(rows[0]?.version ?? expectedVersion + 1) };
};

/** Every successful settings write leaves one audit row. Failure here never blocks the write. */
export const logOfficeWrite = async (params: {
  agentCode: string;
  step: string;
  message: string;
  meta?: Record<string, unknown>;
}): Promise<boolean> => {
  if (!isOfficeDbConfigured()) return false;
  try {
    const res = await fetch(`${officeDbBaseUrl()}/rest/v1/agent_logs`, {
      method: "POST",
      headers: dbHeaders({ Prefer: "return=minimal" }),
      body: JSON.stringify([
        {
          agent_code: params.agentCode,
          step: params.step,
          message: params.message,
          level: "info",
          meta: params.meta ?? {},
        },
      ]),
      cache: "no-store",
    });
    return res.ok;
  } catch {
    return false;
  }
};

export type OfficeApprovalRow = {
  id: string;
  task_id: string | null;
  agent_code: string | null;
  action_type: string | null;
  status: string;
  created_at: string;
  summary: string | null;
  meta?: Record<string, unknown> | null;
};

/**
 * Pending owner decisions. Reads the table rather than the v_needs_you view because the
 * view carries no grant for the API role, and applies the view's own filter here:
 * status Pending and meta.is_test not true.
 */
export const readPendingApprovals = async (limit = 100): Promise<OfficeApprovalRow[]> => {
  const url = `${officeDbBaseUrl()}/rest/v1/approval_requests?select=id,task_id,agent_code,action_type,status,created_at,summary,meta&status=eq.Pending&order=created_at.desc&limit=${limit}`;
  const res = await fetch(url, { headers: dbHeaders(), cache: "no-store" });
  if (!res.ok) throw await readFailure("read pending approvals", res);
  const rows = (await res.json()) as (OfficeApprovalRow & { meta?: Record<string, unknown> | null })[];
  if (!Array.isArray(rows)) return [];
  return rows.filter((row) => (row.meta ?? {}).is_test !== true);
};

/** Recently decided requests, newest first: what was decided, when, and by whom. */
export const readDecidedApprovals = async (limit = 5) => {
  const url = `${officeDbBaseUrl()}/rest/v1/approval_requests?select=id,task_id,agent_code,action_type,status,created_at,summary,decided_at,meta&status=in.(Approved,Rejected)&order=decided_at.desc&limit=${limit}`;
  const res = await fetch(url, { headers: dbHeaders(), cache: "no-store" });
  if (!res.ok) throw await readFailure("read decided approvals", res);
  const rows = (await res.json()) as Array<{
    id: string;
    status: string;
    summary: string | null;
    decided_at: string | null;
    meta?: Record<string, unknown> | null;
  }>;
  if (!Array.isArray(rows)) return [];
  return rows
    .filter((row) => (row.meta ?? {}).is_test !== true)
    .map((row) => ({
      id: row.id,
      status: row.status,
      summary: row.summary,
      decided_at: row.decided_at,
      decided_by: typeof row.meta?.decided_by === "string" ? row.meta.decided_by : null,
    }));
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Records the owner's decision on one pending request. Only a Pending row can be decided. */
export const decideApproval = async (params: {
  id: string;
  decision: "approve" | "reject";
}): Promise<{ id: string; status: string }> => {
  if (!UUID.test(params.id)) throw new OfficeDbError("bad approval id", 400, "invalid_id");
  const status = params.decision === "approve" ? "Approved" : "Rejected";
  const currentUrl = `${officeDbBaseUrl()}/rest/v1/approval_requests?id=eq.${params.id}&status=eq.Pending&select=id,meta`;
  const currentRes = await fetch(currentUrl, { headers: dbHeaders(), cache: "no-store" });
  if (!currentRes.ok) throw await readFailure("read approval meta", currentRes);
  const currentRows = (await currentRes.json()) as { id: string; meta?: unknown }[];
  if (!Array.isArray(currentRows) || currentRows.length === 0) {
    throw new OfficeDbError("approval already decided or missing", 409, "not_pending");
  }
  const currentMeta =
    currentRows[0].meta && typeof currentRows[0].meta === "object" && !Array.isArray(currentRows[0].meta)
      ? (currentRows[0].meta as Record<string, unknown>)
      : {};
  const decidedBy = officeOwnerEmail();
  const nextMeta = decidedBy ? { ...currentMeta, decided_by: decidedBy } : currentMeta;
  const url = `${officeDbBaseUrl()}/rest/v1/approval_requests?id=eq.${params.id}&status=eq.Pending&select=id,status`;
  const res = await fetch(url, {
    method: "PATCH",
    headers: dbHeaders({ Prefer: "return=representation" }),
    body: JSON.stringify({ status, decided_at: new Date().toISOString(), meta: nextMeta }),
  });
  if (!res.ok) throw await readFailure("decide approval", res);
  const rows = (await res.json()) as { id: string; status: string }[];
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new OfficeDbError("approval already decided or missing", 409, "not_pending");
  }
  return rows[0];
};

export type OfficeBusMessage = {
  id: number;
  from_agent: string;
  to_agent: string;
  message_type: string;
  payload: Record<string, unknown> | null;
  status: string | null;
  created_at: string;
  in_reply_to: number | null;
};

/** The owner's command thread on the office message bus, oldest first. */
export const readOwnerThread = async (limit = 50): Promise<OfficeBusMessage[]> => {
  const url = `${officeDbBaseUrl()}/rest/v1/agent_messages?select=id,from_agent,to_agent,message_type,payload,status,created_at,in_reply_to&or=(from_agent.eq.OWNER,to_agent.eq.OWNER)&order=id.desc&limit=${limit}`;
  const res = await fetch(url, { headers: dbHeaders(), cache: "no-store" });
  if (!res.ok) throw await readFailure("read owner thread", res);
  const rows = (await res.json()) as OfficeBusMessage[];
  return Array.isArray(rows) ? rows.reverse() : [];
};

/**
 * Writes one owner command onto the bus. This is the only write this app makes to
 * agent_messages: a single OWNER -> agent row of type owner_command.
 */
export const insertOwnerCommand = async (params: {
  toAgent: string;
  text: string;
}): Promise<OfficeBusMessage> => {
  const toAgent = params.toAgent.trim();
  const text = params.text.trim();
  if (!/^[A-Za-z0-9_-]{1,24}$/.test(toAgent)) throw new OfficeDbError("bad agent code", 400, "invalid_agent");
  if (!text || text.length > 2000) throw new OfficeDbError("bad command text", 400, "invalid_text");
  const res = await fetch(`${officeDbBaseUrl()}/rest/v1/agent_messages`, {
    method: "POST",
    headers: dbHeaders({ Prefer: "return=representation" }),
    body: JSON.stringify({
      from_agent: "OWNER",
      to_agent: toAgent,
      message_type: "owner_command",
      payload: { text, source: "office_chat" },
      status: "Unread",
    }),
  });
  if (!res.ok) throw await readFailure("insert owner command", res);
  const rows = (await res.json()) as OfficeBusMessage[];
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new OfficeDbError("owner command not stored", 502, "empty_insert");
  }
  return rows[0];
};

/**
 * Generic read of an office table. Returns rows as they are: the office schema
 * owns the columns, so callers map defensively instead of assuming names.
 */
const readOfficeTable = async (table: string, limit: number): Promise<Record<string, unknown>[]> => {
  const url = `${officeDbBaseUrl()}/rest/v1/${table}?select=*&limit=${limit}`;
  const res = await fetch(url, { headers: dbHeaders(), cache: "no-store" });
  if (!res.ok) throw await readFailure(`read ${table}`, res);
  const rows = (await res.json()) as unknown;
  return Array.isArray(rows) ? (rows as Record<string, unknown>[]) : [];
};

export const readAgentsState = (limit = 200) => readOfficeTable("agents_state", limit);

export const readOfficeTasks = (limit = 200) => readOfficeTable("office_tasks", limit);

/**
 * أسئلة المحرك للمنسق وردود المنسق عليها.
 *
 * مفيش جدول جديد: كل سؤال وكل رد بيتسجلوا صفوف في agent_logs بنفس الشكل اللي
 * السجل بيستخدمه، والربط بينهم بـ meta.question_id. الحالة محسوبة من وجود رد،
 * مش مخزّنة، فمفيش تعارض لو اتنين كتبوا في نفس الوقت.
 */
export type CoordQuestion = {
  id: string;
  question: string;
  session: string;
  asked_by: string;
  at: string;
  status: "open" | "answered";
  answer: string | null;
  answered_by: string | null;
  answered_at: string | null;
};

const coordRows = async (limit: number): Promise<Record<string, unknown>[]> => {
  if (!isOfficeDbConfigured()) return [];
  const url = `${officeDbBaseUrl()}/rest/v1/agent_logs?select=*&step=in.(coord_question,coord_answer)&order=created_at.desc&limit=${limit}`;
  const res = await fetch(url, { headers: dbHeaders(), cache: "no-store" });
  if (!res.ok) throw await readFailure("read coord thread", res);
  const rows = (await res.json()) as unknown;
  return Array.isArray(rows) ? (rows as Record<string, unknown>[]) : [];
};

export const readCoordThread = async (limit = 120): Promise<CoordQuestion[]> => {
  const rows = await coordRows(limit);
  const questions = new Map<string, CoordQuestion>();
  const answers = new Map<string, { text: string; by: string; at: string }>();
  for (const row of rows) {
    const meta = (row.meta ?? {}) as Record<string, unknown>;
    const id = String(meta.question_id ?? "").trim();
    if (!id) continue;
    const at = String(row.created_at ?? "");
    if (String(row.step ?? "") === "coord_answer") {
      if (!answers.has(id)) {
        answers.set(id, { text: String(row.message ?? ""), by: String(meta.answered_by ?? "coordinator"), at });
      }
      continue;
    }
    if (questions.has(id)) continue;
    questions.set(id, {
      id,
      question: String(row.message ?? ""),
      session: String(meta.session ?? ""),
      asked_by: String(meta.asked_by ?? "engine"),
      at,
      status: "open",
      answer: null,
      answered_by: null,
      answered_at: null,
    });
  }
  const out: CoordQuestion[] = [];
  for (const item of questions.values()) {
    const answer = answers.get(item.id);
    out.push(
      answer
        ? { ...item, status: "answered", answer: answer.text, answered_by: answer.by, answered_at: answer.at }
        : item,
    );
  }
  return out.sort((a, b) => (a.at < b.at ? 1 : -1));
};

const coordId = () => `q_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

export const writeCoordQuestion = async (params: {
  question: string;
  session: string;
  askedBy: string;
}): Promise<{ id: string; at: string }> => {
  if (!isOfficeDbConfigured()) throw new OfficeDbError("office_database_not_configured");
  const id = coordId();
  const at = new Date().toISOString();
  const res = await fetch(`${officeDbBaseUrl()}/rest/v1/agent_logs`, {
    method: "POST",
    headers: dbHeaders({ Prefer: "return=minimal" }),
    body: JSON.stringify([
      {
        agent_code: "COORD",
        step: "coord_question",
        message: params.question,
        level: "info",
        meta: { question_id: id, session: params.session, asked_by: params.askedBy, status: "open" },
      },
    ]),
    cache: "no-store",
  });
  if (!res.ok) throw await readFailure("write coord question", res);
  return { id, at };
};

export const writeCoordAnswer = async (params: {
  id: string;
  answer: string;
  answeredBy: string;
}): Promise<{ id: string; at: string }> => {
  if (!isOfficeDbConfigured()) throw new OfficeDbError("office_database_not_configured");
  const thread = await readCoordThread(400);
  const target = thread.find((item) => item.id === params.id);
  if (!target) throw new OfficeDbError("question_not_found", 404);
  const at = new Date().toISOString();
  const res = await fetch(`${officeDbBaseUrl()}/rest/v1/agent_logs`, {
    method: "POST",
    headers: dbHeaders({ Prefer: "return=minimal" }),
    body: JSON.stringify([
      {
        agent_code: "COORD",
        step: "coord_answer",
        message: params.answer,
        level: "info",
        meta: { question_id: params.id, answered_by: params.answeredBy },
      },
    ]),
    cache: "no-store",
  });
  if (!res.ok) throw await readFailure("write coord answer", res);
  return { id: params.id, at };
};

/**
 * قراءة عامة لأي جدول في قاعدة المكتب. الشكل ملك للمخطط، فالمستهلك يتحمّل
 * الأعمدة اللي مش متأكد منها بدل ما يفترض أسماء.
 */
export const readOfficeTableRows = (table: string, limit = 1000) => readOfficeTable(table, limit);

/**
 * تحديث حالة وكيل واحدة في agents_state.
 * بيعدّل الحالة والمهمة الحالية بس — مفيش حذف ومفيش صف جديد.
 */
export const updateAgentState = async (params: {
  code: string;
  status: string;
  currentTask: string | null;
}): Promise<boolean> => {
  const url = `${officeDbBaseUrl()}/rest/v1/agents_state?agent_code=eq.${encodeURIComponent(params.code)}&select=agent_code,status,current_task`;
  const res = await fetch(url, {
    method: "PATCH",
    headers: dbHeaders({ Prefer: "return=representation" }),
    body: JSON.stringify({
      status: params.status,
      current_task: params.currentTask,
      updated_at: new Date().toISOString(),
    }),
  });
  if (!res.ok) throw await readFailure("update agent state", res);
  const rows = (await res.json()) as unknown;
  return Array.isArray(rows) && rows.length > 0;
};
