/**
 * دفع بيانات المكتب للمحرك.
 *
 * المحرك مش شايف قاعدة المكتب، فالمكتب هو اللي يبعتله لقطة (وكلاء · مهام مفتوحة
 * · موافقات معلّقة) كل دقيقة وعند أي تغيير. الدفع ماشي في اتجاه واحد: قراءة من
 * القاعدة وبوست للمحرك، ومفيش أي سر بيطلع للمتصفح.
 */
import {
  OfficeDbError,
  isOfficeDbConfigured,
  readAgentsState,
  readOfficeTasks,
  readPendingApprovals,
} from "@/lib/server/office-db";
import { readSalesSummary } from "./sales-source";

export const engineBase = () =>
  String(process.env.ENGINE_URL ?? "https://technolobia-engine.2ldolar7.workers.dev").replace(/\/+$/, "");

export type SyncResult = {
  ok: boolean;
  status: number;
  at: string;
  counts: { agents: number; tasks: number; approvals: number; task_agents?: number };
  tasks_open?: number;
  tasks_distinct?: number;
  tasks_excluded?: Array<{ id: string; external_id?: string | null; created_at?: string | null; title: string; status: string; agent_code: string }>;
  tasks_by_status?: Record<string, number>;
  error?: string;
  engine_reply?: string;
};

const LAST: { value: SyncResult | null } = { value: null };

export const lastSync = (): SyncResult | null => LAST.value;

const openStatuses = new Set(["Ready", "In_Progress", "Waiting_Approval"]);

export const pushOfficeSnapshot = async (): Promise<SyncResult> => {
  const at = new Date().toISOString();
  const empty: SyncResult = { ok: false, status: 0, at, counts: { agents: 0, tasks: 0, approvals: 0 } };
  if (!isOfficeDbConfigured()) {
    LAST.value = { ...empty, error: "database_not_configured" };
    return LAST.value;
  }
  try {
    const [agents, tasks, approvals] = await Promise.all([
      readAgentsState(200),
      readOfficeTasks(300),
      readPendingApprovals(100),
    ]);
    const SEAT = /^[WE][0-9]{2}$/;
    const isSeat = (row: Record<string, unknown>) => SEAT.test(String(row.agent_code ?? "").toUpperCase());
    const openTasks = tasks.filter((row) => {
      const status = String(row.status ?? "");
      const payload = (row.payload ?? {}) as Record<string, unknown>;
      return openStatuses.has(status) && payload.test !== true;
    });
    // المبيعات: من الملف الساكن اللي وكيل المتجر بينشره — نفس مصدر بلوك الشاشة.
    // أسماء الحقول هنا هي أسماء الملف نفسه، مش أسماء خط أنابيب الـCRM القديم.
    // مفيش عنوان ولا مفتاح من البيئة: مصدر واحد للسؤال الواحد.
    const summary = await readSalesSummary();
    // القيمة null لما الرقم مش مقيس، ومعاها علامة القياس — مفيش صفر مخترع.
    const sales = {
      orders_today: summary.orders_today.value,
      collected_egp_today: summary.collected_egp_today.value,
      pending_orders: summary.pending_orders.value,
      orders_month: summary.orders_month.value,
      measured: {
        orders_today: summary.orders_today.measured,
        collected_egp_today: summary.collected_egp_today.measured,
        pending_orders: summary.pending_orders.measured,
        orders_month: summary.orders_month.measured,
      },
      as_of: summary.as_of,
      period: at.slice(0, 10),
      source: "sales-summary.json",
      ...(summary.reason ? { reason: summary.reason } : {}),
    };

    // التقسيم مقصود ومكتوب، مش فلتر صامت:
    // - `agents` = أصحاب الكراسي (W/E) لأن المشهد بيرسم كرسي لكل واحد فيهم.
    // - `task_agents` = وكلاء المهام الداخليين (أكواد agent-…) في حقل منفصل.
    // - `tasks` = المهام المفتوحة بعد دمج تكرار (نفس العنوان + نفس الوكيل + نفس الحالة).
    // والأرقام الحقيقية الكاملة بتتبعت معاها في `agents_total` و`tasks_open`
    // و`tasks_distinct` عشان مفيش رقمين لنفس الحقيقة.
    // مفتاح الدمج: العنوان + الوكيل + الحالة.
    // الحالة جزء من المفتاح مقصودة: من غيرها صف Waiting_Approval بيتلمّ في صف
    // Ready بنفس العنوان ويختفي من `tasks`، والمالك بيشوف الحالة ناقصة.
    const dedupeKey = (row: Record<string, unknown>) =>
      [
        String(row.title ?? "").trim(),
        String(row.agent_code ?? "").toUpperCase(),
        String(row.status ?? ""),
      ].join("::");
    const distinctOpenTasks = openTasks.filter((row, index, all) => {
      const key = dedupeKey(row);
      return all.findIndex((other) => dedupeKey(other) === key) === index;
    });

    // الصفوف اللي مش بتتبعت في `tasks` (تكرار نفس العنوان+الوكيل): بتتبعت
    // بالاسم في `tasks_excluded` عشان محدش يشوف رقم ناقص من غير تفسير.
    const distinctIds = new Set(distinctOpenTasks.map((row) => String(row.id ?? "")));
    const excludedTasks = openTasks.filter((row) => !distinctIds.has(String(row.id ?? "")));
    // التقسيم بيتحسب على المهام المتميزة (`tasks`)، مش على صفوف القاعدة،
    // عشان مجموعه يساوي الرقم اللي بيتعرض للمالك.
    const byStatus: Record<string, number> = {};
    for (const row of distinctOpenTasks) {
      const status = String(row.status ?? "") || "unknown";
      byStatus[status] = (byStatus[status] ?? 0) + 1;
    }

    const body = {
      source: "technolobia-office",
      at,
      agents_total: agents.length,
      // tasks_open = صفوف القاعدة المفتوحة (الرقم التاني الصغير على الشاشة).
      // tasks_distinct = المهام المفتوحة المتميزة (الرقم الكبير اللي المالك بيشوفه).
      tasks_open: openTasks.length,
      tasks_distinct: distinctOpenTasks.length,
      tasks_by_status: byStatus,
      tasks_excluded: excludedTasks.map((row) => ({
        id: String(row.id ?? ""),
        external_id: row.external_id == null ? null : String(row.external_id),
        created_at: row.created_at == null ? null : String(row.created_at),
        title: String(row.title ?? ""),
        status: String(row.status ?? ""),
        agent_code: String(row.agent_code ?? ""),
      })),
      selection: {
        agents_field: "أصحاب الكراسي فقط (W01–W06, H01, E01–E08) لأن المشهد بيرسم كرسي لكل صف",
        task_agents_field: "وكلاء المهام الداخلية (agent-…) في حقل منفصل",
        tasks_field: "المهام المفتوحة بعد دمج تكرار العنوان+الوكيل+الحالة (tasks_distinct سابقًا)",
        tasks_excluded: "الصفوف المفتوحة اللي اتشالت من tasks لأن ليها نفس العنوان ونفس الوكيل ونفس الحالة — بتتبعت بالاسم والوقت هنا",
        note: "الرقم الكبير المعروض للمالك هو tasks_distinct، وتفكيكه tasks_by_status مجموعه بيساويه. صفوف القاعدة المفتوحة هي tasks_open وتتعرض سطر تاني صغير، مش مخفية.",
      },
      agents: agents.filter(isSeat).map((row) => ({
        code: String(row.agent_code ?? ""),
        name: String(row.name_ar ?? row.name ?? ""),
        role: String(row.role_ar ?? row.role ?? ""),
        status: String(row.status ?? ""),
        current_task: String(row.current_task ?? ""),
      })),
      // وكلاء المهام الداخليين (أكواد مش كراسي) في حقل منفصل مش في الوكلاء.
      task_agents: agents.filter((row) => !isSeat(row)).map((row) => ({
        code: String(row.agent_code ?? ""),
        name: String(row.name_ar ?? row.name ?? ""),
        status: String(row.status ?? ""),
      })),
      tasks: distinctOpenTasks
        .map((row) => ({
        id: String(row.id ?? ""),
        // الهوية الحقيقية للمهمة من عند اللي أنشأها (دورة/أسطول). العنوان مش هوية:
        // مهمتين بنفس العنوان ممكن يكونوا دورتين مختلفتين.
        external_id: row.external_id == null ? null : String(row.external_id),
        created_at: row.created_at == null ? null : String(row.created_at),
        title: String(row.title ?? ""),
        status: String(row.status ?? ""),
        agent_code: String(row.agent_code ?? ""),
        priority: row.priority == null ? null : Number(row.priority),
      })),
      // المبيعات: بتتقري من الـWorker بتاع technolobia-orders. لو الـWorker مش رادّ
      // بنسيبها null مش صفر، عشان يبان الفرق بين «صفر» و«مش مقيس».
      sales,
      approvals: approvals.map((row) => ({
        id: row.id,
        summary: row.summary ?? "",
        agent_code: row.agent_code ?? "",
        action_type: row.action_type ?? "",
        created_at: row.created_at,
      })),
    };
    const counts = {
      agents: body.agents.length,
      tasks: body.tasks.length,
      approvals: body.approvals.length,
      task_agents: body.task_agents.length,
    };
    const coordKey = String(process.env.OFFICE_COORD_KEY ?? "").trim();
    const res = await fetch(`${engineBase()}/v1/office/ingest`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(coordKey ? { "x-coord-key": coordKey } : {}),
      },
      body: JSON.stringify(body),
      cache: "no-store",
    });
    let reply = "";
    try {
      reply = (await res.text()).slice(0, 200);
    } catch {
      reply = "";
    }
    LAST.value = {
      ok: res.ok,
      status: res.status,
      at,
      counts,
      tasks_open: body.tasks_open,
      tasks_distinct: body.tasks_distinct,
      tasks_excluded: body.tasks_excluded,
      tasks_by_status: body.tasks_by_status,
      engine_reply: reply,
      ...(res.ok ? {} : { error: "engine_rejected" }),
    };
    return LAST.value;
  } catch (error) {
    const detail = error instanceof OfficeDbError ? error.detail : "";
    LAST.value = { ...empty, error: detail || "push_failed" };
    return LAST.value;
  }
};

/** الدفع بعد أي كتابة: مش بنستنى النتيجة ومش بنفشّل الكتابة لو المحرك وقع. */
export const pushOfficeSnapshotSoon = (): void => {
  void pushOfficeSnapshot().catch(() => undefined);
};
