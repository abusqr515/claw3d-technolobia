/**
 * البريف المقيس اللي الصوت بيرد منه.
 *
 * كل رقم هنا مقروء من صفوف حقيقية في نفس اللحظة، ومعه `measured` و`reason`.
 * مفيش رقم من دماغ الموديل: الصوت بنداء الأداة دي قبل أي رقم، ولو الرقم مش
 * مقيس بترجع null وسبب صريح — الشاشة والصوت بيقولوا «مش متاح» بدل ما يخترعوا.
 */

import {
  OfficeDbError,
  isOfficeDbConfigured,
  readOfficeTableRows,
  readPendingApprovals,
} from "./office-db";

export type BriefMetric = {
  value: number | null;
  measured: boolean;
  reason: string | null;
  basis: string;
};

export type BriefAgent = {
  code: string;
  name: string;
  status: string;
  current_task: string | null;
};

export type BriefTask = {
  id: string;
  title: string;
  status: string;
  agent_code: string;
  priority: number | null;
};

export type BriefApproval = {
  id: string;
  summary: string;
  agent_code: string;
  action_type: string;
};

export type OfficeBrief = {
  at: string;
  timezone: string;
  agents: BriefAgent[];
  open_task_rows: BriefTask[];
  pending_approval_rows: BriefApproval[];
  orders_today: BriefMetric;
  orders_pending: BriefMetric;
  orders_month: BriefMetric;
  agents_working: BriefMetric;
  /** أصحاب الكراسي (W/E) — دول اللي المشهد بيرسم لهم كرسي، وده الرقم الكبير. */
  agents_seats: BriefMetric;
  /** كل صفوف agents_state، ومنها وكلاء المهام الداخلية: سطر تاني صغير. */
  agents_total: BriefMetric;
  open_tasks: BriefMetric;
  /** صفوف القاعدة المفتوحة قبل دمج التكرار: الرقم الصغير التاني على الشاشة. */
  open_task_rows_total: BriefMetric;
  /** تفكيك المهام المفتوحة المتميزة بالحالة (مجموعه = open_tasks.value). */
  open_tasks_by_status: Record<string, number>;
  pending_approvals: BriefMetric;
};

const DATE_KEYS = ["created_at", "createdAt", "order_date", "placed_at", "created", "date", "timestamp"];
const STATUS_KEYS = ["status", "state", "order_status"];
const OPEN_TASK_STATUS = new Set(["Ready", "In_Progress", "Waiting_Approval"]);
const PENDING_ORDER_STATUS = new Set(["new", "pending", "unpaid", "awaiting_payment", "open"]);
const WORKING_AGENT_STATUS = new Set(["working", "busy", "running", "in_progress"]);

const metric = (value: number | null, basis: string, reason: string | null = null): BriefMetric => ({
  value,
  measured: value !== null,
  reason: value === null ? reason ?? "not_measured" : null,
  basis,
});

const failureReason = (error: unknown, table: string): string => {
  if (error instanceof OfficeDbError) {
    if (error.status === 404) return `table_missing:${table}`;
    if (error.status === 401 || error.status === 403) return "db_unauthorized";
    return `read_failed:${table}:${error.status}`;
  }
  return `read_failed:${table}`;
};

const asText = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

const rowDate = (row: Record<string, unknown>): Date | null => {
  for (const key of DATE_KEYS) {
    const raw = row[key];
    if (typeof raw === "string" && raw.trim()) {
      const parsed = Date.parse(raw);
      if (Number.isFinite(parsed)) return new Date(parsed);
    }
    if (typeof raw === "number" && Number.isFinite(raw)) {
      // ثواني أو مللي ثانية
      const ms = raw > 1e12 ? raw : raw * 1000;
      return new Date(ms);
    }
  }
  return null;
};

const rowStatus = (row: Record<string, unknown>): string => {
  for (const key of STATUS_KEYS) {
    const value = asText(row[key]);
    if (value) return value.toLowerCase();
  }
  return "";
};

/** بداية يوم القاهرة كوقت UTC — عشان «النهاردة» يعني نهاردة في القاهرة مش UTC. */
export const cairoDayStart = (now: Date): Date => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Cairo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const pick = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? "0");
  const guess = Date.UTC(pick("year"), pick("month") - 1, pick("day"), 0, 0, 0);
  const offsetParts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Africa/Cairo",
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(guess));
  const get = (type: string) => Number(offsetParts.find((part) => part.type === type)?.value ?? "0");
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour") % 24, get("minute"), get("second"));
  const offsetMs = asUtc - guess;
  return new Date(guess - offsetMs);
};

/** بداية شهر القاهرة (٠٠:٠٠ يوم ١) كوقت UTC. */
export const cairoMonthStart = (now: Date): Date => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Cairo",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(now);
  const year = Number(parts.find((part) => part.type === "year")?.value ?? "0");
  const month = Number(parts.find((part) => part.type === "month")?.value ?? "1");
  const guess = Date.UTC(year, month - 1, 1, 0, 0, 0);
  const local = new Intl.DateTimeFormat("en-US", {
    timeZone: "Africa/Cairo",
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(guess));
  const get = (type: string) => Number(local.find((part) => part.type === type)?.value ?? "0");
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour") % 24, get("minute"), get("second"));
  return new Date(guess - (asUtc - guess));
};

export const readOfficeBrief = async (): Promise<OfficeBrief> => {
  const now = new Date();
  const brief: OfficeBrief = {
    at: now.toISOString(),
    timezone: "Africa/Cairo",
    agents: [],
    open_task_rows: [],
    pending_approval_rows: [],
    orders_today: metric(null, "orders where the order date falls in today's Cairo window", "not_read"),
    orders_pending: metric(null, "orders whose current status is still open", "not_read"),
    orders_month: metric(null, "orders from the first of the month to now", "not_read"),
    agents_working: metric(null, "agents_state rows whose status is working", "not_read"),
    agents_seats: metric(null, "agents_state rows that own a desk (codes W01-W06, H01, E01-E08)", "not_read"),
    agents_total: metric(null, "every agents_state row, seats and internal task agents together", "not_read"),
    open_tasks: metric(null, "office_tasks open rows deduped by title+agent+status", "not_read"),
    open_task_rows_total: metric(null, "office_tasks rows with an open status, before dedupe", "not_read"),
    open_tasks_by_status: {},
    pending_approvals: metric(null, "approval_requests rows still waiting for a decision", "not_read"),
  };

  if (!isOfficeDbConfigured()) {
    const reason = "db_not_configured";
    brief.orders_today = metric(null, brief.orders_today.basis, reason);
    brief.orders_pending = metric(null, brief.orders_pending.basis, reason);
    brief.orders_month = metric(null, brief.orders_month.basis, reason);
    brief.agents_working = metric(null, brief.agents_working.basis, reason);
    brief.agents_seats = metric(null, brief.agents_seats.basis, reason);
    brief.agents_total = metric(null, brief.agents_total.basis, reason);
    brief.open_tasks = metric(null, brief.open_tasks.basis, reason);
    brief.open_task_rows_total = metric(null, brief.open_task_rows_total.basis, reason);
    brief.pending_approvals = metric(null, brief.pending_approvals.basis, reason);
    return brief;
  }

  // الطلبات: الجدول مش مضمون وجوده في قاعدة المكتب، فالغياب سبب صريح مش صفر.
  try {
    const orders = await readOfficeTableRows("orders", 1000);
    const dayStart = cairoDayStart(now);
    const monthStart = cairoMonthStart(now);

    let today = 0;
    let month = 0;
    let dated = 0;
    for (const row of orders) {
      const when = rowDate(row);
      if (!when) continue;
      dated += 1;
      if (when >= dayStart) today += 1;
      if (when >= monthStart) month += 1;
    }
    const undated = orders.length - dated;
    if (orders.length > 0 && dated === 0) {
      const reason = "orders_have_no_date_column";
      brief.orders_today = metric(null, brief.orders_today.basis, reason);
      brief.orders_month = metric(null, brief.orders_month.basis, reason);
    } else {
      brief.orders_today = metric(today, `${brief.orders_today.basis} (${dated} dated rows read${undated ? `, ${undated} without a date ignored` : ""})`);
      brief.orders_month = metric(month, brief.orders_month.basis);
    }
    const pending = orders.filter((row) => PENDING_ORDER_STATUS.has(rowStatus(row))).length;
    brief.orders_pending = metric(
      pending,
      `${brief.orders_pending.basis} (${orders.length} rows read)`,
    );
  } catch (error) {
    const reason = failureReason(error, "orders");
    brief.orders_today = metric(null, brief.orders_today.basis, reason);
    brief.orders_pending = metric(null, brief.orders_pending.basis, reason);
    brief.orders_month = metric(null, brief.orders_month.basis, reason);
  }

  try {
    const agents = await readOfficeTableRows("agents_state", 300);
    const working = agents.filter((row) => WORKING_AGENT_STATUS.has(rowStatus(row))).length;
    brief.agents_working = metric(working, `${brief.agents_working.basis} (${agents.length} rows read)`);
    // الرقمين اللي كانوا بيتضاربوا: أصحاب الكراسي (المشهد بيرسم لهم كرسي،
    // والمحرك بيستقبلهم في agents) مقابل كل صفوف الجدول (فيهم وكلاء المهام).
    const seatRows = agents.filter((row) => /^[WE][0-9]{2}$/.test(asText(row.agent_code).toUpperCase()));
    brief.agents_seats = metric(seatRows.length, `${brief.agents_seats.basis} (${agents.length} rows read)`);
    brief.agents_total = metric(agents.length, `${brief.agents_total.basis} (${agents.length} rows read)`);
    // الصفوف نفسها، مش الأعداد بس: الاسم والحالة والمهمة الحالية لكل وكيل.
    brief.agents = agents
      .map((row) => ({
        code: asText(row.agent_code) || asText(row.agent_key),
        name: asText(row.name_ar) || asText(row.name),
        status: asText(row.status) || "unknown",
        current_task: asText(row.current_task) || null,
      }))
      .filter((row) => row.code || row.name)
      .sort((a, b) => a.code.localeCompare(b.code))
      .slice(0, 60);
  } catch (error) {
    brief.agents_working = metric(null, brief.agents_working.basis, failureReason(error, "agents_state"));
    brief.agents_seats = metric(null, brief.agents_seats.basis, failureReason(error, "agents_state"));
    brief.agents_total = metric(null, brief.agents_total.basis, failureReason(error, "agents_state"));
  }

  try {
    const tasks = await readOfficeTableRows("office_tasks", 500);
    const isTestRow = (row: Record<string, unknown>) => {
      const payload = (row.payload ?? {}) as Record<string, unknown>;
      return payload.test === true;
    };
    // الصفوف المفتوحة: صفوف الاختبار (payload.test=true) برّه العدّ من الأول.
    const openRows = tasks.filter((row) => OPEN_TASK_STATUS.has(asText(row.status)) && !isTestRow(row));
    // المهام المفتوحة المتميزة: نفس مفتاح الدمج اللي الجسر بيستخدمه
    // (عنوان + وكيل + حالة). الرقم الكبير على الشاشة هو ده.
    const dedupeKey = (row: Record<string, unknown>) =>
      [asText(row.title), asText(row.agent_code).toUpperCase(), asText(row.status)].join("::");
    const distinctOpen = openRows.filter((row, index, all) => all.findIndex((other) => dedupeKey(other) === dedupeKey(row)) === index);
    const openByStatus: Record<string, number> = {};
    for (const row of distinctOpen) {
      const status = asText(row.status) || "unknown";
      openByStatus[status] = (openByStatus[status] ?? 0) + 1;
    }
    brief.open_tasks = metric(
      distinctOpen.length,
      `${brief.open_tasks.basis} (${tasks.length} rows read, ${openRows.length} open rows, ${distinctOpen.length} distinct)`,
    );
    brief.open_task_rows_total = metric(openRows.length, `${brief.open_task_rows_total.basis} (${tasks.length} rows read)`);
    brief.open_tasks_by_status = openByStatus;
    // المهام المفتوحة بعناوينها: ده اللي بيخلي «إيه اللي واقف؟» له إجابة.
    brief.open_task_rows = openRows
      .map((row) => ({
        id: asText(row.id),
        title: asText(row.title) || "(بدون عنوان)",
        status: asText(row.status),
        agent_code: asText(row.agent_code),
        priority: typeof row.priority === "number" ? row.priority : null,
      }))
      .sort((a, b) => (a.priority ?? 9) - (b.priority ?? 9))
      .slice(0, 40);
  } catch (error) {
    brief.open_tasks = metric(null, brief.open_tasks.basis, failureReason(error, "office_tasks"));
    brief.open_task_rows_total = metric(null, brief.open_task_rows_total.basis, failureReason(error, "office_tasks"));
  }

  try {
    const approvals = await readPendingApprovals(100);
    brief.pending_approvals = metric(approvals.length, `${brief.pending_approvals.basis} (${approvals.length} rows read)`);
    brief.pending_approval_rows = approvals.slice(0, 20).map((row) => ({
      id: String(row.id ?? ""),
      summary: asText(row.summary) || "(طلب بدون وصف)",
      agent_code: asText(row.agent_code),
      action_type: asText(row.action_type),
    }));
  } catch (error) {
    brief.pending_approvals = metric(null, brief.pending_approvals.basis, failureReason(error, "approval_requests"));
  }

  return brief;
};
