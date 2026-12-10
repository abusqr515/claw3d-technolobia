/**
 * المساعدين اللي نافذة واتساب المكتب بتخاطبهم.
 *
 * بوابة واحدة معتمدة: technolobia-voice على Cloudflare (المفتاح جوه الـWorker
 * كـsecret، والصفحة مبتشوفش أي توكن دائم). البوابة بتطلع توكن جلسة مؤقت (٣٠ دقيقة،
 * جلسة واحدة)، والسيرفر بيفتح WebSocket على جيميناي لايف وياخد الرد نص من
 * outputTranscription.
 *
 * اللي مش موصول بيقول «الرد غير موصول» صراحةً، ومفيش رد مزيف.
 */
const readEnv = (name: string): string => String(process.env[name] ?? "").trim();

const GATEWAY = () => (readEnv("WA_VOICE_GATEWAY") || "https://technolobia-voice.2ldolar7.workers.dev").replace(/\/+$/, "");
const OFFICE_ORIGIN = "https://technolobia-office-staging.onrender.com";

export type BrainAnswer =
  | { ok: true; text: string; via: string }
  | { ok: false; reason: string; via: string };

const ADVISOR_SYSTEM = [
  "انت المستشار بتاع شركة تكنولوبيا.",
  "بتتكلم مصري بسيط ومباشر، من غير مقدمات ولا حشو.",
  "بتخطط وتوسع تفكير المالك، وبترد في حدود اللي اتسأل.",
  "لو الطلب محتاج تنفيذ، قول الخطوة اللي تتعمل ومين يعملها.",
  "عمرك ما تدّعي إنك نفذت حاجة.",
  "ممنوع أي كلمة أو حرف إنجليزي في ردك: كل الرد عربي، ولو فيه مصطلح أجنبي اشرحه بالعربي.",
].join(" ");

type Session = { token: string; endpoint: string; model: string };

/**
 * البوابة بتقبل المتصفح بأصل مسموح، والسيرفر بهيدر المشاركة.
 * السر جاي من متغير على السيرفر، ومش بيتحط في الكود ولا في الصفحة.
 */
const gatewayHeaders = (): Record<string, string> => {
  const shared = readEnv("GATEWAY_SHARED_SECRET");
  return {
    "content-type": "application/json",
    origin: OFFICE_ORIGIN,
    ...(shared ? { "x-office-gateway": shared } : {}),
  };
};

const mintSession = async (): Promise<Session> => {
  const res = await fetch(`${GATEWAY()}/session`, {
    method: "POST",
    headers: gatewayHeaders(),
    body: "{}",
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const reason = typeof body.error === "string" ? body.error : `session_${res.status}`;
    throw new Error(reason);
  }
  const token = typeof body.token === "string" ? body.token : "";
  const endpoint = typeof body.endpoint === "string" ? body.endpoint : "";
  const model = typeof body.model === "string" ? body.model : "";
  if (!token || !endpoint) throw new Error("session_incomplete");
  return { token, endpoint, model };
};

/** جلسة لايف واحدة لكل سؤال: نص داخلي، نص خارج، وبعدين نقفل. */
const askLive = async (params: { text: string; session: Session }): Promise<string> => {
  const url = `${params.session.endpoint}?access_token=${encodeURIComponent(params.session.token)}`;
  const socket = new WebSocket(url);
  socket.binaryType = "arraybuffer";
  const chunks: string[] = [];
  const done = new Promise<string>((resolve, reject) => {
    const finish = (value: string) => {
      try {
        socket.close();
      } catch {
        // الجلسة خلصت خلاص
      }
      resolve(value);
    };
    const timer = setTimeout(() => finish(chunks.join(" ").trim()), 25_000);
    socket.addEventListener("open", () => {
      socket.send(
        JSON.stringify({
          setup: {
            model: params.session.model ? `models/${params.session.model.replace(/^models\//, "")}` : undefined,
            generationConfig: { responseModalities: ["AUDIO"] },
            systemInstruction: { parts: [{ text: ADVISOR_SYSTEM }] },
            outputAudioTranscription: {},
          },
        }),
      );
    });
    socket.addEventListener("message", async (event) => {
      // في Node الويب سوكيت بيبعت Blob أو ArrayBuffer، مش نص.
      const raw =
        typeof event.data === "string"
          ? event.data
          : event.data instanceof ArrayBuffer
            ? new TextDecoder().decode(event.data)
            : await (event.data as Blob).text();
      let payload: Record<string, unknown> = {};
      try {
        payload = JSON.parse(raw) as Record<string, unknown>;
      } catch {
        return;
      }
      if (payload.setupComplete) {
        socket.send(
          JSON.stringify({
            clientContent: {
              turns: [{ role: "user", parts: [{ text: params.text }] }],
              turnComplete: true,
            },
          }),
        );
        return;
      }
      const serverContent = payload.serverContent as Record<string, unknown> | undefined;
      if (!serverContent) return;
      const out = serverContent.outputTranscription as { text?: unknown } | undefined;
      if (out && typeof out.text === "string") chunks.push(out.text);
      if (serverContent.turnComplete === true || serverContent.interrupted === true) {
        clearTimeout(timer);
        finish(chunks.join(" ").replace(/\s{2,}/g, " ").trim());
      }
    });
    socket.addEventListener("error", () => {
      clearTimeout(timer);
      reject(new Error("socket_error"));
    });
    socket.addEventListener("close", () => {
      clearTimeout(timer);
      resolve(chunks.join(" ").replace(/\s{2,}/g, " ").trim());
    });
  });
  return done;
};

/** رد المستشار: بوابة الصوت المعتمدة، نفس المفتاح، صفر نسخ تانية. */
export const askAdvisor = async (params: { text: string }): Promise<BrainAnswer> => {
  try {
    const session = await mintSession();
    const text = await askLive({ text: params.text, session });
    if (!text) return { ok: false, reason: "empty_reply", via: "voice_gateway" };
    return { ok: true, text, via: "voice_gateway" };
  } catch (error) {
    const reason = error instanceof Error ? error.message : "gateway_error";
    return { ok: false, reason, via: "voice_gateway" };
  }
};

export const waBrainStatus = async (): Promise<{ ok: boolean; model?: string; reason?: string }> => {
  try {
    const res = await fetch(`${GATEWAY()}/health`, {
      headers: gatewayHeaders(),
      cache: "no-store",
      signal: AbortSignal.timeout(8_000),
    });
    const body = (await res.json().catch(() => ({}))) as { ok?: unknown; model?: unknown; keyConfigured?: unknown };
    const ok = res.ok && body.ok === true && body.keyConfigured !== false;
    return { ok, model: typeof body.model === "string" ? body.model : undefined, reason: ok ? undefined : "key_missing" };
  } catch {
    return { ok: false, reason: "gateway_unreachable" };
  }
};
