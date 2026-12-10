/**
 * نافذة واتساب المكتب: مخزن الرسايل.
 *
 * نفس القاعدة اللي المكتب بيقرا منها (schema office). الرسايل بتتخزن في جدول
 * agent_messages الموجود أصلاً بنوع wa_message، فمفيش جدول جديد ومفيش صفوف تجريبية.
 * نفس المخزن ده هو اللي الـwebhook بتاع WhatsApp Cloud API بيكتب فيه لما التوكن
 * يتحط، فالنافذة بتعرض المحادثة الحقيقية من غير أي تغيير في الواجهة.
 *
 * Server-only: مفتاح القاعدة ما بيطلعش من الملف ده (شوف office-db.ts).
 */
import {
  OfficeDbError,
  insertOwnerCommand,
  isOfficeDbConfigured,
  officeDbBaseUrl,
  officeDbKey,
  readAgentsState,
} from "@/lib/server/office-db";

const WA_TYPE = "wa_message";
/** علامة بداية محادثة جديدة: الرسايل اللي قبلها بتختفي من النافذة (مش بتتمسح من القاعدة). */
const WA_RESET = "wa_reset";

const headers = () => ({
  apikey: officeDbKey(),
  Authorization: `Bearer ${officeDbKey()}`,
  "Accept-Profile": "office",
  "Content-Profile": "office",
  "Content-Type": "application/json",
});

/** كود آمن على باص المكتب: الجدول بيرفض أي كود مش من وكلاء المكتب. */
const BUS_AGENT = "W01";
const safeBusAgent = (code: string): string => (/^[A-Z][0-9]{2}$/.test(code) ? code : BUS_AGENT);

export type WaMessage = {
  id: number;
  direction: "in" | "out";
  text: string;
  brain: string;
  brainName: string;
  at: string;
  status: string;
  source: string;
  clientId: string | null;
  replyTo: string | null;
};

type BusRow = {
  id: number;
  from_agent: string;
  to_agent: string;
  message_type: string;
  payload: Record<string, unknown> | null;
  status: string | null;
  created_at: string;
};

const str = (value: unknown, fallback = ""): string =>
  typeof value === "string" ? value : typeof value === "number" ? String(value) : fallback;

const toMessage = (row: BusRow): WaMessage => {
  const payload = (row.payload ?? {}) as Record<string, unknown>;
  const direction = str(payload.direction) === "in" ? "in" : "out";
  return {
    id: row.id,
    direction,
    text: str(payload.text),
    brain: str(payload.brain, "munasseq"),
    brainName: str(payload.brain_name, ""),
    at: str(payload.at, row.created_at),
    status: row.status ?? (direction === "out" ? "Stored" : "Received"),
    source: str(payload.source, "office"),
    clientId: str(payload.client_id) || null,
    replyTo: str(payload.reply_to) || null,
  };
};

/** كل رسايل نافذة واتساب، الأقدم الأول. */
export const readWaThread = async (limit = 120): Promise<WaMessage[]> => {
  if (!isOfficeDbConfigured()) return [];
  const url = `${officeDbBaseUrl()}/rest/v1/agent_messages?select=id,from_agent,to_agent,message_type,payload,status,created_at&message_type=eq.owner_command&order=id.desc&limit=${limit}`;
  const res = await fetch(url, { headers: headers(), cache: "no-store" });
  if (!res.ok) {
    throw new OfficeDbError(`read wa thread failed with status ${res.status}`, res.status, "");
  }
  const rows = (await res.json()) as BusRow[];
  if (!Array.isArray(rows)) return [];
  const sorted = rows.slice().sort((a, b) => b.id - a.id);
  const reset = sorted.find((row) => {
    const payload = (row.payload ?? {}) as Record<string, unknown>;
    return payload.kind === WA_RESET;
  });
  const cutoff = reset ? reset.id : 0;
  return sorted
    .filter((row) => row.id > cutoff)
    .filter((row) => {
      const payload = (row.payload ?? {}) as Record<string, unknown>;
      return payload.kind === WA_TYPE;
    })
    .reverse()
    .map(toMessage);
};

/** «محادثة جديدة»: بنسجل علامة بداية، والنافذة بتعرض اللي بعدها بس. */
export const clearWaThread = async (): Promise<string> => {
  const at = new Date().toISOString();
  const res = await fetch(`${officeDbBaseUrl()}/rest/v1/agent_messages`, {
    method: "POST",
    headers: { ...headers(), Prefer: "return=minimal" },
    body: JSON.stringify({
      from_agent: BUS_AGENT,
      to_agent: BUS_AGENT,
      message_type: "owner_command",
      payload: { kind: WA_RESET, at },
      status: "Unread",
    }),
  });
  if (!res.ok) {
    const detail = (await res.text()).replace(/\s+/g, " ").slice(0, 200);
    throw new OfficeDbError(`clear wa thread failed with status ${res.status}`, res.status, detail);
  }
  return at;
};

/** رسالة المالك الخارجة. بتتسجل مرة واحدة، والرد بيرجع مربوط بيها بـclient_id. */
export const appendWaMessage = async (params: {
  direction: "in" | "out";
  text: string;
  brain: string;
  brainName: string;
  fromAgent: string;
  toAgent: string;
  source: string;
  clientId: string | null;
  replyTo: string | null;
}): Promise<WaMessage> => {
  const text = params.text.trim();
  if (!text) throw new OfficeDbError("text required", 400, "text_required");
  if (text.length > 2000) throw new OfficeDbError("text too long", 400, "text_too_long");
  const at = new Date().toISOString();
  const res = await fetch(`${officeDbBaseUrl()}/rest/v1/agent_messages`, {
    method: "POST",
    headers: { ...headers(), Prefer: "return=representation" },
    body: JSON.stringify({
      from_agent: safeBusAgent(params.fromAgent),
      to_agent: safeBusAgent(params.toAgent),
      message_type: "owner_command",
      payload: {
        kind: WA_TYPE,
        text,
        direction: params.direction,
        brain: params.brain,
        brain_name: params.brainName,
        source: params.source,
        client_id: params.clientId,
        reply_to: params.replyTo,
        at,
      },
      status: "Unread",
    }),
  });
  if (!res.ok) {
    const detail = (await res.text()).replace(/\s+/g, " ").slice(0, 200);
    throw new OfficeDbError(`insert wa message failed with status ${res.status}`, res.status, detail);
  }
  const rows = (await res.json()) as BusRow[];
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new OfficeDbError("wa message not stored", 502, "empty_insert");
  }
  return toMessage(rows[0]);
};

/** المساعدين اللي النافذة بتخاطبهم: من agents_state الحقيقي، مش قايمة ثابتة. */
export type WaBrain = {
  id: string;
  code: string;
  name: string;
  role: string;
  kind: "office" | "advisor";
};

const BRAIN_FALLBACK: WaBrain[] = [
  { id: "munasseq", code: "W01", name: "المنسق", role: "منسق المكتب والمنفذ", kind: "office" },
  { id: "advisor", code: "ADVISOR", name: "المستشار", role: "يخطط ويوسع التفكير", kind: "advisor" },
];

/** صفر لاتيني على الشاشة: بنشيل أي كلمة أجنبية وبنحوّل الأرقام لعربية. */
const AR_DIGITS = ["٠", "١", "٢", "٣", "٤", "٥", "٦", "٧", "٨", "٩"];
const toArabicDigits = (value: string): string => value.replace(/[0-9]/g, (d) => AR_DIGITS[Number(d)]);

export const arabicOnly = (value: string): string => {
  const cleaned = value
    .replace(/[A-Za-z][A-Za-z0-9_.\-]*/g, " ")
    .replace(/[()\[\]]/g, " ")
    .replace(/\s{2,}/g, " ")
    .replace(/\s*([،.:؛·])\s*/g, "$1 ")
    .replace(/^\s*[·،.:؛-]+\s*|\s*[·،.:؛-]+\s*$/g, "")
    .trim();
  return toArabicDigits(cleaned);
};

const ADVISOR_BRAIN: WaBrain = {
  id: "advisor",
  code: "ADVISOR",
  name: "المستشار",
  role: "يخطط ويوسع التفكير — بيرد من بوابة جيميناي",
  kind: "advisor",
};

export const readWaBrains = async (): Promise<WaBrain[]> => {
  const advisor = ADVISOR_BRAIN;
  try {
    const rows = await readAgentsState(200);
    const brains: WaBrain[] = [];
    for (const row of rows) {
      const code = str(row.agent_code ?? row.agentCode);
      const name = str(row.name_ar ?? row.name);
      const role = str(row.role_ar ?? row.role);
      if (!code || !name) continue;
      const haystack = `${name} ${role}`;
      if (!/منسق|مستشار|مراجع|مدرب|مساعد/.test(haystack)) continue;
      const cleanName = arabicOnly(name);
      const cleanRole = arabicOnly(role);
      if (!cleanName) continue;
      brains.push({
        id: code,
        code,
        name: cleanName,
        role: cleanRole,
        kind: /مستشار/.test(haystack) ? "advisor" : "office",
      });
    }
    if (brains.length > 0) {
      // المستشار مش من موظفي المكتب، فهو بيتحط الأول لأنه المساعد اللي بيرد فعلاً.
      return [advisor, ...brains.filter((brain) => brain.kind !== "advisor")].slice(0, 6);
    }
  } catch {
    // القاعدة مش موصولة: بندرج على الحد الأدنى الحقيقي بدل ما نخترع أسماء.
  }
  return [advisor, ...BRAIN_FALLBACK];
};

/** تسجيل أمر المالك على باص المكتب للمساعد المختار (مسار حقيقي، مش رد مزيف). */
export const handoffToOfficeBus = async (params: { code: string; text: string }) => {
  try {
    const row = await insertOwnerCommand({ toAgent: safeBusAgent(params.code), text: params.text });
    return { ok: true as const, id: row.id };
  } catch (error) {
    const detail = error instanceof OfficeDbError ? error.detail || error.message : "bus_unavailable";
    return { ok: false as const, detail };
  }
};
