import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";

import { OfficeDbError, officeDbBaseUrl, officeDbKey } from "@/lib/server/office-db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/** الجداول المسموحة فقط. أي جدول تاني يترفض قبل أي اتصال بالقاعدة. */
const TABLES = new Set(["agents_state", "office_tasks", "agent_logs"]);
const OPS = new Set(["select", "insert", "update", "upsert"]);

const secretOk = (provided: string): boolean => {
  const expected = String(process.env.OFFICE_API_SECRET ?? "").trim();
  if (!expected || !provided) return false;
  const a = Buffer.from(provided.trim(), "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
};

const fail = (status: number, error: string, detail?: string) =>
  NextResponse.json({ ok: false, error, detail: detail ?? null }, { status, headers: NO_STORE });

const headers = (extra: Record<string, string> = {}) => ({
  apikey: officeDbKey(),
  Authorization: `Bearer ${officeDbKey()}`,
  "Accept-Profile": "office",
  "Content-Profile": "office",
  "Content-Type": "application/json",
  ...extra,
});

type Body = {
  table?: unknown;
  op?: unknown;
  values?: unknown;
  match?: unknown;
  limit?: unknown;
  order?: unknown;
};

const buildFilter = (match: unknown): { query: string; error?: string } => {
  if (match === undefined) return { query: "" };
  if (!match || typeof match !== "object" || Array.isArray(match)) return { query: "", error: "match_must_be_object" };
  const entries = Object.entries(match as Record<string, unknown>);
  if (entries.length === 0) return { query: "" };
  if (entries.length > 5) return { query: "", error: "match_too_wide" };
  const parts: string[] = [];
  for (const [key, value] of entries) {
    if (!/^[a-z_][a-z0-9_]{0,40}$/.test(key)) return { query: "", error: "bad_match_column" };
    if (value === null) {
      parts.push(`${key}=is.null`);
      continue;
    }
    if (typeof value !== "string" && typeof value !== "number" && typeof value !== "boolean") {
      return { query: "", error: "bad_match_value" };
    }
    parts.push(`${key}=eq.${encodeURIComponent(String(value))}`);
  }
  return { query: parts.join("&") };
};

/** يسجل كل كتابة في agent_logs. لو الجدول مش قابل للكتابة، الرد بيقول logged:false. */
const writeAuditLog = async (entry: Record<string, unknown>): Promise<boolean> => {
  try {
    const probe = await fetch(`${officeDbBaseUrl()}/rest/v1/agent_logs?select=*&limit=1`, {
      headers: headers(),
      cache: "no-store",
    });
    if (!probe.ok) return false;
    const rows = (await probe.json()) as Record<string, unknown>[];
    const columns = rows.length > 0 ? Object.keys(rows[0]) : [];
    if (columns.length === 0) return false;
    const candidates: Record<string, unknown> = {
      agent_code: entry.agent_code ?? null,
      action: entry.action ?? "db_write",
      event: entry.action ?? "db_write",
      type: entry.action ?? "db_write",
      message: entry.message ?? "",
      detail: entry.message ?? "",
      table_name: entry.table ?? null,
      payload: entry.payload ?? null,
      created_at: new Date().toISOString(),
    };
    const body: Record<string, unknown> = {};
    for (const column of columns) {
      if (column in candidates) body[column] = candidates[column];
    }
    if (Object.keys(body).length === 0) return false;
    const res = await fetch(`${officeDbBaseUrl()}/rest/v1/agent_logs`, {
      method: "POST",
      headers: headers({ Prefer: "return=minimal" }),
      body: JSON.stringify(body),
    });
    return res.ok;
  } catch {
    return false;
  }
};

/**
 * بوابة قاعدة البيانات للخدمات التانية (العقل الخارجي).
 * محمية بسر مشترك في هيدر x-office-secret، ومحدودة بثلاث جداول.
 */
export async function POST(request: Request) {
  if (!officeDbBaseUrl() || !officeDbKey()) return fail(503, "database_not_configured");
  if (!secretOk(String(request.headers.get("x-office-secret") ?? ""))) return fail(401, "bad_secret");

  let body: Body;
  try {
    body = (await request.json()) as Body;
  } catch {
    return fail(400, "invalid_json");
  }

  const table = typeof body.table === "string" ? body.table : "";
  const op = typeof body.op === "string" ? body.op : "";
  if (!TABLES.has(table)) return fail(403, "table_not_allowed");
  if (!OPS.has(op)) return fail(400, "bad_op");

  const limit = typeof body.limit === "number" && Number.isFinite(body.limit)
    ? Math.max(1, Math.min(200, Math.floor(body.limit)))
    : 50;

  const filter = buildFilter(body.match);
  if (filter.error) return fail(400, filter.error);

  const base = `${officeDbBaseUrl()}/rest/v1/${table}`;

  if (op === "select") {
    const order = body.order === "created_at.desc" ? "&order=created_at.desc" : "";
    const url = `${base}?select=*${filter.query ? `&${filter.query}` : ""}${order}&limit=${limit}`;
    const res = await fetch(url, { headers: headers(), cache: "no-store" });
    if (!res.ok) return fail(502, "read_failed", (await res.text()).slice(0, 200));
    const rows = (await res.json()) as unknown;
    return NextResponse.json({ ok: true, table, op, count: Array.isArray(rows) ? rows.length : 0, rows }, { headers: NO_STORE });
  }

  if (!body.values || typeof body.values !== "object" || Array.isArray(body.values)) {
    return fail(400, "values_required");
  }
  const values = body.values as Record<string, unknown>;

  if ((op === "update" || op === "upsert") && !filter.query) return fail(400, "match_required");

  const method = op === "insert" || op === "upsert" ? "POST" : "PATCH";
  const prefer = op === "upsert"
    ? "return=representation,resolution=merge-duplicates"
    : "return=representation";
  const url = op === "insert" ? base : `${base}?${filter.query}`;

  const res = await fetch(url, {
    method,
    headers: headers({ Prefer: prefer }),
    body: JSON.stringify(values),
  });
  if (!res.ok) {
    const detail = (await res.text()).slice(0, 200);
    const logged = await writeAuditLog({ table, action: "db_write_failed", message: `${op} failed`, payload: { detail }, agent_code: values.agent_code ?? null });
    return NextResponse.json({ ok: false, error: "write_failed", detail, logged }, { status: 502, headers: NO_STORE });
  }
  const rows = (await res.json()) as unknown;
  const logged = await writeAuditLog({
    table,
    action: "db_write",
    message: `${op} on ${table}`,
    payload: { values, match: body.match ?? null },
    agent_code: values.agent_code ?? null,
  });
  return NextResponse.json({ ok: true, table, op, logged, rows }, { headers: NO_STORE });
}
