/**
 * المساعدين اللي نافذة واتساب المكتب بتخاطبهم.
 *
 * كل المفاتيح على السيرفر: الردود بتيجي من Cloudflare Worker عندنا
 * (technolobia-wa) اللي شايل مفتاح جيميناي كـsecret. الصفحة بتعرف عنوان الـWorker
 * بس، ومفيش أي توكن بيظهر في الفرونت إند.
 *
 * المساعد اللي مالوش مسار رد موصول بيقول «الرد غير موصول» صراحةً، ومفيش رد مزيف.
 */
const readEnv = (name: string): string => String(process.env[name] ?? "").trim();

export const waBrainEndpoint = (): string =>
  readEnv("WA_BRAIN_URL") || "https://technolobia-wa.2ldolar7.workers.dev";

export type BrainAnswer =
  | { ok: true; text: string; via: string }
  | { ok: false; reason: string; via: string };

const ADVISOR_SYSTEM = [
  "انت المستشار بتاع شركة تكنولوبيا.",
  "بتتكلم مصري بسيط ومباشر، من غير مقدمات ولا حشو.",
  "بتخطط وتوسع تفكير المالك، وبترد في حدود اللي اتسأل.",
  "لو الطلب محتاج تنفيذ، قول الخطوة اللي تتعمل ومين يعملها.",
  "عمرك ما تدّعي إنك نفذت حاجة.",
].join(" ");

type HistoryTurn = { role: "user" | "model"; text: string };

/** نداء الـWorker بتاعنا: المفتاح جوه Cloudflare، مش هنا. */
export const askAdvisor = async (params: {
  text: string;
  history: HistoryTurn[];
}): Promise<BrainAnswer> => {
  const endpoint = `${waBrainEndpoint().replace(/\/+$/, "")}/reply`;
  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-office-app": "technolobia-office",
      },
      body: JSON.stringify({
        system: ADVISOR_SYSTEM,
        text: params.text,
        history: params.history.slice(-10),
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(30_000),
    });
    const body = (await res.json().catch(() => ({}))) as { text?: unknown; error?: unknown };
    if (!res.ok) {
      const reason = typeof body.error === "string" ? body.error : `worker_status_${res.status}`;
      return { ok: false, reason, via: "cloudflare" };
    }
    const text = typeof body.text === "string" ? body.text.trim() : "";
    if (!text) return { ok: false, reason: "empty_reply", via: "cloudflare" };
    return { ok: true, text, via: "cloudflare" };
  } catch (error) {
    const reason = error instanceof Error ? error.name : "network";
    return { ok: false, reason, via: "cloudflare" };
  }
};

export const waBrainStatus = async (): Promise<{ ok: boolean; model?: string; reason?: string }> => {
  try {
    const res = await fetch(`${waBrainEndpoint().replace(/\/+$/, "")}/health`, {
      cache: "no-store",
      signal: AbortSignal.timeout(8_000),
    });
    const body = (await res.json().catch(() => ({}))) as { ok?: unknown; model?: unknown; keyPresent?: unknown };
    const ok = res.ok && body.ok === true && body.keyPresent !== false;
    return { ok, model: typeof body.model === "string" ? body.model : undefined, reason: ok ? undefined : "key_missing" };
  } catch {
    return { ok: false, reason: "worker_unreachable" };
  }
};
