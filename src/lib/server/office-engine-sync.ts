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

export const engineBase = () =>
  String(process.env.ENGINE_URL ?? "https://technolobia-engine.2ldolar7.workers.dev").replace(/\/+$/, "");

export type SyncResult = {
  ok: boolean;
  status: number;
  at: string;
  counts: { agents: number; tasks: number; approvals: number; task_agents?: number };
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
    // جامع المبيعات: مصدر واحد للخمسة أرقام. العنوان والمفتاح من البيئة،
    // والسبب بيتكتب بالكود الحقيقي (http_401 مثلًا) مش بكلمة عامة.
    const salesUrl = String(
      process.env.SALES_METRICS_URL ?? "https://sales-today.saqrmashaal515.workers.dev/sales/today",
    ).trim();
    const salesKey = String(process.env.SALES_METRICS_KEY ?? "").trim();
    let sales: {
      contacted: number | null;
      replies: number | null;
      offers: number | null;
      deals: number | null;
      value_egp: number | null;
      period: string;
      source?: string;
      reason?: string;
    } = {
      contacted: null,
      replies: null,
      offers: null,
      deals: null,
      value_egp: null,
      period: at.slice(0, 10),
      reason: salesUrl ? "not_fetched" : "not_configured",
    };
    if (salesUrl) {
      let res: Response | null = null;
      try {
        res = await fetch(salesUrl, {
          cache: "no-store",
          signal: AbortSignal.timeout(5000),
          headers: { accept: "application/json", ...(salesKey ? { "x-metrics-key": salesKey } : {}) },
        });
      } catch (error) {
        const name = String((error as { name?: unknown })?.name ?? "");
        sales.reason = name === "TimeoutError" || name === "AbortError" ? "timeout" : "network_error";
      }
      if (res) {
        if (!res.ok) {
          sales.reason = `http_${res.status}`;
        } else {
          let data: Record<string, unknown> | null = null;
          try {
            data = (await res.json()) as Record<string, unknown>;
          } catch {
            data = null;
          }
          if (!data) {
            sales.reason = "bad_json";
          } else if (data.ok === false) {
            sales.reason = "bad_payload";
          } else {
            const num = (value: unknown) =>
              typeof value === "number" && Number.isFinite(value) ? value : null;
            const picked = {
              contacted: num(data.contacted),
              replies: num(data.replies),
              offers: num(data.offers),
              deals: num(data.deals),
              value_egp: num(data.value_egp),
            };
            const missing = Object.entries(picked)
              .filter(([, value]) => value === null)
              .map(([key]) => key);
            sales = {
              ...picked,
              period: String(data.period ?? at.slice(0, 10)),
              source: String(data.source ?? "technolobia-orders"),
              ...(missing.length ? { reason: `missing_fields:${missing.join(",")}` } : {}),
            };
          }
        }
      }
    }

    const body = {
      source: "technolobia-office",
      at,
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
      tasks: openTasks
        .filter((row, index, all) => {
          const key = `${String(row.title ?? "").trim()}::${String(row.agent_code ?? "").toUpperCase()}`;
          return all.findIndex((other) => `${String(other.title ?? "").trim()}::${String(other.agent_code ?? "").toUpperCase()}` === key) === index;
        })
        .map((row) => ({
        id: String(row.id ?? ""),
        title: String(row.title ?? ""),
        agent_code: String(row.agent_code ?? ""),
        status: String(row.status ?? ""),
        priority: row.priority ?? null,
        created_at: row.created_at ?? null,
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
