"use client";

/**
 * الشريط الصوتي اللايف لمركز التحكم.
 *
 * نفس طريق المستشار: المتصفح بياخد توكن مؤقت من بوابة الصوت بتاعتنا، وبيتصل
 * بجيميناي مباشرة، فمفتاح جيميناي ما بيخرجش من السيرفر.
 *
 * الفرق إن الجلسة دي معاها أدوات: الموديل ما بيردش كلام بس، هو بينادي أدوات على
 * سيرفرنا (قراءة المعلّق، الموافقة/الرفض، توزيع مهمة، قراءة الوكلاء، فتح صفحة)،
 * وكل أداة بترجع نتيجة حقيقية من القاعدة، والشاشة بتتحدّث بعدها.
 *
 * المقاطعة: لما المستخدم يتكلم، جيميناي بيبعت interrupted فبنقطع الصوت فورًا.
 */

import { useCallback, useEffect, useRef, useState } from "react";

const VOICE_GATEWAY = "https://technolobia-voice.2ldolar7.workers.dev";
const ENGINE = "https://technolobia-engine.2ldolar7.workers.dev";
const INPUT_RATE = 16000;
const OUTPUT_RATE = 24000;

type Status = "idle" | "preparing" | "listening" | "speaking" | "error";
type Line = { who: "owner" | "system"; text: string; at: number };

const TOOL_LABEL: Record<string, string> = {
  read_pending: "قراءة المعلّق",
  decide_first: "قرار موافقة",
  assign_task: "توزيع مهمة",
  read_agents: "قراءة الوكلاء",
  open_page: "فتح صفحة",
  ask_engine: "نداء المحرك",
  ask_coordinator: "سؤال المنسق",
};

const MEMORY_KEY = "office-voice-memory";
type MemoryTurn = { q: string; a: string; at: number };

const readMemory = (): MemoryTurn[] => {
  try {
    const raw = window.localStorage.getItem(MEMORY_KEY);
    const parsed = raw ? (JSON.parse(raw) as MemoryTurn[]) : [];
    return Array.isArray(parsed) ? parsed.slice(-6) : [];
  } catch {
    return [];
  }
};

const writeMemory = (turn: MemoryTurn) => {
  try {
    const next = [...readMemory(), turn].slice(-6);
    window.localStorage.setItem(MEMORY_KEY, JSON.stringify(next));
  } catch {
    /* التخزين المحلي مش متاح */
  }
};

const STATUS_TEXT: Record<Status, string> = {
  idle: "اضغط واتكلم",
  preparing: "بيتصل…",
  listening: "بيسمعك",
  speaking: "بيرد عليك",
  error: "حصلت مشكلة",
};

const CAPTURE_WORKLET = `
class ControlCapture extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const target = (options && options.processorOptions && options.processorOptions.targetRate) || 16000;
    this.ratio = sampleRate / target;
    this.pos = 0;
    this.out = new Int16Array(1600);
    this.count = 0;
  }
  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (!channel) return true;
    while (this.pos < channel.length) {
      const i0 = Math.floor(this.pos);
      const i1 = Math.min(i0 + 1, channel.length - 1);
      const frac = this.pos - i0;
      const value = channel[i0] * (1 - frac) + channel[i1] * frac;
      const clamped = Math.max(-1, Math.min(1, value));
      this.out[this.count] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
      this.count += 1;
      if (this.count === this.out.length) {
        const copy = this.out.slice();
        this.port.postMessage(copy, [copy.buffer]);
        this.count = 0;
      }
      this.pos += this.ratio;
    }
    this.pos -= channel.length;
    return true;
  }
}
registerProcessor("control-capture", ControlCapture);
`;

const bytesToBase64 = (bytes: Uint8Array): string => {
  let out = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) out += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(out);
};

const base64ToInt16 = (base64: string): Int16Array => {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 2));
};

const resampleInt16 = (input: Int16Array, from: number, to: number): Int16Array => {
  if (from === to) return input;
  const ratio = from / to;
  const length = Math.floor(input.length / ratio);
  const out = new Int16Array(length);
  for (let i = 0; i < length; i += 1) {
    const pos = i * ratio;
    const i0 = Math.floor(pos);
    const i1 = Math.min(i0 + 1, input.length - 1);
    const frac = pos - i0;
    out[i] = Math.round(input[i0] * (1 - frac) + input[i1] * frac);
  }
  return out;
};

const AR_DIGITS = ["٠", "١", "٢", "٣", "٤", "٥", "٦", "٧", "٨", "٩"];
const arNum = (value: number | string): string => String(value).replace(/[0-9]/g, (d) => AR_DIGITS[Number(d)]);

const LATIN = /[A-Za-z][A-Za-z0-9_.\-]*/g;
const clean = (value: unknown): string => String(value ?? "").replace(LATIN, " ").replace(/\s+/g, " ").trim();

const TOOLS = [
  {
    name: "read_pending",
    description: "يقرأ طلبات الموافقة المعلّقة دلوقتي من قاعدة المكتب. استخدمها لما المالك يسأل إيه اللي واقف أو إيه المستني.",
  },
  {
    name: "decide_first",
    description: "يوافق أو يرفض على أول طلب موافقة معلّق، وبيكتب القرار في القاعدة.",
    parameters: {
      type: "OBJECT",
      properties: { decision: { type: "STRING", description: "موافقة أو رفض" } },
      required: ["decision"],
    },
  },
  {
    name: "assign_task",
    description: "يوزّع مهمة على وكيل بالاسم، وبيكتبها في قاعدة المكتب.",
    parameters: {
      type: "OBJECT",
      properties: {
        agent_name: { type: "STRING", description: "اسم الوكيل زي ما المالك قاله" },
        title: { type: "STRING", description: "نص المهمة" },
      },
      required: ["agent_name", "title"],
    },
  },
  {
    name: "read_agents",
    description: "يقرأ مين شغال دلوقتي وحالته ومهمته من قاعدة المكتب، محسوبة من المهام الحقيقية.",
  },
  {
    name: "read_brief",
    description:
      "البريف المقيس: أعداد وأسماء وصفوف من قاعدة المكتب في نفس اللحظة (وكلاء بحالاتهم ومهامهم الحالية، مهام مفتوحة بعناوينها، موافقات معلّقة). لازم تناديها قبل أي رقم تقوله للمالك.",
  },
  {
    name: "ask_engine",
    description:
      "تسأل وكيل المكتب الذكي (المحرك) عن أي حاجة مش موجودة في بيانات المكتب، أو تكلّفه بمهمة. بيرجع بإجابة أو نتيجة تنفيذ حقيقية.",
    parameters: {
      type: "OBJECT",
      properties: { question: { type: "STRING", description: "السؤال أو المهمة بالعربي" } },
      required: ["question"],
    },
  },
  {
    name: "ask_coordinator",
    description:
      "يسجّل سؤال للمنسق (المدير العام) لما المالك يسأل حاجة القرار فيها للمنسق أو محتاجة معلومة مش في المكتب، ويرجّع تأكيد إن السؤال اتسجل.",
    parameters: {
      type: "OBJECT",
      properties: { question: { type: "STRING", description: "السؤال للمنسق" } },
      required: ["question"],
    },
  },
  {
    name: "open_page",
    description: "يفتح صفحة داخل المكتب: المستشار أو واتساب المكتب.",
    parameters: {
      type: "OBJECT",
      properties: { page: { type: "STRING", description: "المستشار أو واتساب المكتب" } },
      required: ["page"],
    },
  },
];

const buildSystem = (snapshot: string, memory: MemoryTurn[] = []): string =>
  [
    "أنت وكيل مركز تحكم شركة تكنولوبيا، مربوط بقاعدة المكتب الحقيقية. المالك بيكلمك بصوته وأنت بتنفّذ.",
    "اتكلم بالعربية المصرية في جملة أو جملتين قصيرتين.",
    "أي طلب فيه قراءة أو تنفيذ لازم يتنفّذ بأداة، مش كلام. لو المالك قال وافق أو ارفض أو وزّع مهمة أو مين شغال أو إيه اللي واقف أو افتح صفحة، نادي الأداة المناسبة.",
    "أي سؤال عن حاجة مش في بيانات المكتب تحت، أو طلب تكلّف بيه وكيل أو مساعد، نادي أداة ask_engine.",
    "بعد نتيجة الأداة رد بجواب الأداة نفسه في جملة واحدة قصيرة، من غير أي زيادة أو شرح أو حروف جر مضافة. مثال: «اتوزعت مهمة مراجعة تقرير اليوم على انستنكت.»",
    "لو الأداة رجّعت خطأ، قول سطر الخطأ زي ما هو في جملة واحدة.",
    "ممنوع تقول إنك مش عندك معلومات أو مش قادر توصل. عندك بيانات وأدوات، استخدمها.",
    "أي رقم تقوله للمالك لازم يكون جاي من نتيجة read_brief في نفس الدور. لو الرقم مش مقيس فيها، قول «مش متاح» واذكر السبب اللي فيها — ممنوع تخمّن رقم.",
    "«مين شغال؟» و«إيه اللي واقف؟» إجابتهم من read_brief: الشغال هو اللي له مهمة In_Progress، والمستني هو اللي له Waiting_Approval، والطابور Ready مش «واقف».",
    "أي رسالة خارجية لازم يكون ليها صف Pending في approval_requests بالنص والمستلم قبل أي ظهور على الشاشة. ممنوع تقول إن فيه رسالة مستنية موافقة من غير الصف ده.",
    "نفّذ الأمر فورًا من غير ما تطلب موافقة على أي خطوة داخلية. الحالات الوحيدة اللي تستأذن فيها المالك: فلوس، حذف أصل شغّال في الإنتاج، أو التزام قانوني.",
    snapshot ? "بيانات المكتب دلوقتي:\n" + snapshot : "بيانات المكتب لسه ما وصلتش، استخدم الأدوات.",
    memory.length
      ? "آخر جلسة مع المالك (قراراته وتعليماته):\n" +
        memory
          .slice(-4)
          .map((turn) => `س: ${turn.q} — ج: ${turn.a}`)
          .join("\n")
      : "",
  ]
    .filter((line) => line.length > 0)
    .join("\n");

const buildSnapshot = (state: unknown, needs: unknown, inbox: unknown = {}): string => {
  const agents = ((state as { agents?: Record<string, unknown>[] }).agents ?? []) as Record<string, unknown>[];
  const tasks = ((state as { tasks?: Record<string, unknown>[] }).tasks ?? []) as Record<string, unknown>[];
  const rows = ((needs as { rows?: Record<string, unknown>[] }).rows ?? []) as Record<string, unknown>[];
  const openTasks = tasks.filter((row) => !["Done", "Failed", "Canceled"].includes(String(row.status ?? "")));
  // الحالة الحقيقية محسوبة من المهام: الشغال له In_Progress، والمستني له Waiting_Approval.
  const liveByAgent = new Map<string, { working: string[]; waiting: number }>();
  for (const task of tasks) {
    const code = String(task.agent_code ?? "").trim();
    if (!code) continue;
    const bucket = liveByAgent.get(code) ?? { working: [], waiting: 0 };
    const status = String(task.status ?? "");
    if (status === "In_Progress") bucket.working.push(clean(task.title));
    if (status === "Waiting_Approval") bucket.waiting += 1;
    liveByAgent.set(code, bucket);
  }
  const running = agents.filter((row) => {
    const code = String(row.agent_code ?? row.agent_key ?? "").trim();
    return (liveByAgent.get(code)?.working.length ?? 0) > 0;
  });
  const waitingOnApproval = agents.filter((row) => {
    const code = String(row.agent_code ?? row.agent_key ?? "").trim();
    const bucket = liveByAgent.get(code);
    return (bucket?.working.length ?? 0) === 0 && (bucket?.waiting ?? 0) > 0;
  });
  const parts: string[] = [];
  parts.push(`الوكلاء: ${arNum(agents.length)} · المهام المفتوحة: ${arNum(openTasks.length)} · طلبات موافقة معلّقة: ${arNum(rows.length)}`);
  const runningList = running
    .slice(0, 8)
    .map((row) => `${clean(row.name_ar ?? row.name)}${clean(row.current_task) ? " — " + clean(row.current_task) : ""}`)
    .filter((item) => item.trim().length > 0);
  if (runningList.length) parts.push("شغالين دلوقتي: " + runningList.join("، "));
  const waitingList = waitingOnApproval
    .slice(0, 4)
    .map((row) => clean(row.name_ar ?? row.name))
    .filter((item) => item.length > 0);
  if (waitingList.length) parts.push("مستنيين موافقة: " + waitingList.join("، "));
  const openTitles = openTasks
    .filter((row) => String(row.status ?? "") !== "Ready")
    .slice(0, 8)
    .map((row) => clean(row.title))
    .filter((item) => item.length > 0);
  if (openTitles.length) parts.push("مهام شغالة أو مستنية: " + openTitles.join(" | "));
  const queueCount = openTasks.filter((row) => String(row.status ?? "") === "Ready").length;
  if (queueCount > 0) parts.push(`في الطابور (Ready): ${arNum(queueCount)} مهمة`);
  const agentNames = agents
    .map((row) => clean(row.name_ar ?? row.name))
    .filter((item) => item.length > 0)
    .slice(0, 12);
  if (agentNames.length) parts.push("من الوكلاء: " + agentNames.join("، "));
  const pending = rows
    .slice(0, 4)
    .map((row) => clean(row.summary) || "طلب بدون وصف")
    .filter((item) => item.length > 0);
  if (pending.length) parts.push("المعلّق: " + pending.join(" | "));
  const coord = ((inbox as { answered?: Record<string, unknown>[] }).answered ?? []) as Record<string, unknown>[];
  const answers = coord
    .slice(0, 3)
    .map((row) => `${clean(row.question)} ← ${clean(row.answer)}`)
    .filter((item) => item.includes("←"));
  if (answers.length) parts.push("ردود المنسق: " + answers.join(" | "));
  return parts.join("\n");
};

export function VoiceBar({ onAction, onGo }: { onAction: () => void; onGo: (page: "advisor" | "whatsapp") => void }) {
  const [status, setStatus] = useState<Status>("idle");
  const [probeLines, setProbeLines] = useState<string[]>([]);
  const [steps, setSteps] = useState<Array<{ label: string; result: string; at: number }>>([]);
  const [lines, setLines] = useState<Line[]>([]);
  const [errorText, setErrorText] = useState("");

  const socketRef = useRef<WebSocket | null>(null);
  const micContextRef = useRef<AudioContext | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const micNodeRef = useRef<AudioWorkletNode | null>(null);
  const outContextRef = useRef<AudioContext | null>(null);
  const playHeadRef = useRef(0);
  const sourcesRef = useRef<AudioBufferSourceNode[]>([]);
  const heardRef = useRef("");
  const probeRef = useRef<string[]>([]);
  const probeModeRef = useRef(false);
  const toolAnswerRef = useRef("");
  const replyRef = useRef("");
  const snapshotRef = useRef("");

  const push = useCallback((who: Line["who"], text: string) => {
    const value = clean(text);
    if (!value) return;
    setLines((prev) => {
      // نفس الجملة مرتين ورا بعض مش بتتكرر على الشاشة.
      if (prev.length > 0 && prev[prev.length - 1].text === value) return prev;
      return [...prev.slice(-20), { who, text: value, at: Date.now() }];
    });
  }, []);

  const stopPlayback = useCallback(() => {
    for (const source of sourcesRef.current) {
      try {
        source.stop();
      } catch {
        /* already stopped */
      }
    }
    sourcesRef.current = [];
    playHeadRef.current = 0;
  }, []);

  const playChunk = useCallback((base64: string) => {
    const context = outContextRef.current;
    if (!context) return;
    const pcm = base64ToInt16(base64);
    if (pcm.length === 0) return;
    const samples = resampleInt16(pcm, OUTPUT_RATE, context.sampleRate);
    const floats = new Float32Array(samples.length);
    for (let i = 0; i < samples.length; i += 1) floats[i] = samples[i] / 32768;
    const buffer = context.createBuffer(1, floats.length, context.sampleRate);
    buffer.copyToChannel(floats, 0);
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(context.destination);
    const now = context.currentTime;
    const start = Math.max(now + 0.04, playHeadRef.current || now + 0.04);
    source.start(start);
    playHeadRef.current = start + buffer.duration;
    sourcesRef.current.push(source);
    source.onended = () => {
      sourcesRef.current = sourcesRef.current.filter((item) => item !== source);
    };
  }, []);

  const sendAudio = useCallback((samples: Int16Array) => {
    const socket = socketRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    const bytes = new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength);
    socket.send(
      JSON.stringify({
        realtimeInput: { audio: { data: bytesToBase64(bytes), mimeType: `audio/pcm;rate=${INPUT_RATE}` } },
      }),
    );
  }, []);

  const teardown = useCallback(
    (next: Status, message = "") => {
      const socket = socketRef.current;
      socketRef.current = null;
      if (socket && socket.readyState <= 1) {
        try {
          socket.close();
        } catch {
          /* ignore */
        }
      }
      const node = micNodeRef.current;
      micNodeRef.current = null;
      if (node) {
        node.port.onmessage = null;
        node.disconnect();
      }
      const micContext = micContextRef.current;
      micContextRef.current = null;
      if (micContext) void micContext.close().catch(() => undefined);
      const stream = micStreamRef.current;
      micStreamRef.current = null;
      stream?.getTracks().forEach((track) => track.stop());
      stopPlayback();
      const outContext = outContextRef.current;
      outContextRef.current = null;
      if (outContext) void outContext.close().catch(() => undefined);
      setStatus(next);
      if (message) setErrorText(message);
    },
    [stopPlayback],
  );

  const resolveAgent = useCallback(async (name: string): Promise<string> => {
    try {
      const res = await fetch("/api/office/state", { cache: "no-store" });
      if (!res.ok) return "";
      const data = (await res.json()) as { agents?: Record<string, unknown>[] };
      const wanted = clean(name).replace(/\s+/g, "");
      const upper = wanted.toUpperCase();
      // كود الكرسي أو كود الوكيل زي ما المالك قاله: A1 أو A01 أو W3.
      const asCode = (value: string) =>
        value.toUpperCase().replace(/^([A-Z])([0-9])$/, "$10$2").replace(/^([A-Z])([0-9]{3,})$/, "$1$2");
      if (/^[A-Z][0-9]{1,2}$/.test(upper)) {
        const wantedCode = asCode(upper);
        for (const row of data.agents ?? []) {
          const rowCode = asCode(String(row.agent_code ?? "").replace(/\s+/g, ""));
          if (rowCode && rowCode === wantedCode) return String(row.agent_code ?? "").trim();
        }
      }
      let best = "";
      for (const row of data.agents ?? []) {
        const code = String(row.agent_code ?? "").replace(/\s+/g, "").toUpperCase();
        const agentName = clean(row.name_ar ?? row.name).replace(/\s+/g, "");
        if (!code || !agentName) continue;
        if (agentName === wanted) return code;
        if (!best && (agentName.includes(wanted) || wanted.includes(agentName))) best = code;
      }
      return best;
    } catch {
      return "";
    }
  }, []);

  const runTool = useCallback(
    async (name: string, args: Record<string, unknown>): Promise<string> => {
      if (name === "read_pending") {
        const res = await fetch("/api/office/needs-you", { cache: "no-store" });
        if (!res.ok) return "قراءة الطلبات فشلت.";
        const data = (await res.json()) as { rows?: Array<{ summary?: string; agent_code?: string }> };
        const rows = data.rows ?? [];
        if (rows.length === 0) return "مفيش طلبات معلّقة.";
        const first = clean(rows[0].summary) || "طلب بدون وصف";
        return `فيه ${arNum(rows.length)} طلب معلّق، أولهم ${first}.`;
      }
      if (name === "decide_first") {
        const decision = String(args.decision ?? "").includes("رفض") ? "reject" : "approve";
        const listRes = await fetch("/api/office/needs-you", { cache: "no-store" });
        if (!listRes.ok) return "قراءة الطلبات فشلت.";
        const list = (await listRes.json()) as { rows?: Array<{ id: string }> };
        const first = (list.rows ?? [])[0];
        if (!first) return "مفيش طلب معلّق يتقرر عليه.";
        const res = await fetch("/api/office/needs-you", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: first.id, decision }),
        });
        if (!res.ok) return "القرار مااتكتبش في القاعدة.";
        onAction();
        return decision === "approve" ? "اتوافق على الطلب الأول واتكتب في القاعدة." : "اترفض الطلب الأول واتكتب في القاعدة.";
      }
      if (name === "assign_task") {
        const raw = args as Record<string, unknown>;
        // كود الوكيل لاتيني (A1/W01) فمينفعش يمشي على clean اللي بيشيل اللاتيني.
        let agentName = String(
          raw.agent_name ??
            raw.agentName ??
            raw.agent ??
            raw.name ??
            raw.code ??
            raw.agent_code ??
            raw.agentCode ??
            "",
        ).trim();
        const title = clean(args.title);
        if (!agentName) {
          const hit = `${heardRef.current} ${title}`.match(/\b([A-Za-z][0-9]{1,2})\b/);
          if (hit) agentName = hit[1].toUpperCase();
        }
        if (!agentName) {
          // المالك قال اسم الوكيل بالعربي: نلاقيه في كلامه هو.
          try {
            const stateRes = await fetch("/api/office/state", { cache: "no-store" });
            if (stateRes.ok) {
              const stateData = (await stateRes.json()) as { agents?: Record<string, unknown>[] };
              const spoken = heardRef.current;
              for (const item of stateData.agents ?? []) {
                const label = clean(item.name_ar ?? item.name);
                if (label && spoken.includes(label)) {
                  agentName = label;
                  break;
                }
              }
            }
          } catch {
            agentName = "";
          }
        }
        if (!title) return "المهمة فاضية، محتاج نص المهمة.";
        if (!agentName) return "محتاج اسم الوكيل اللي هوزّع عليه المهمة.";
        const code = await resolveAgent(agentName);
        if (!code) return `مالقيتش وكيل اسمه ${agentName}.`;
        const res = await fetch("/api/office/tasks", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ agent_code: code, title }),
        });
        const data = (await res.json().catch(() => ({}))) as { task?: { title?: string } };
        if (!res.ok || !data.task) return "المهمة مااتكتبتش في القاعدة.";
        onAction();
        let shown = agentName;
        try {
          const stateRes = await fetch("/api/office/state", { cache: "no-store" });
          if (stateRes.ok) {
            const stateData = (await stateRes.json()) as { agents?: Record<string, unknown>[] };
            const row = (stateData.agents ?? []).find(
              (item) => String(item.agent_code ?? "").replace(/\s+/g, "").toUpperCase() === code,
            );
            shown = clean(row?.name_ar ?? row?.name) || shown;
          }
        } catch {
          shown = agentName;
        }
        const tidy = (value: string) =>
          value
            .replace(/[()[\]{}<>«»]/g, " ")
            .replace(/\s+/g, " ")
            .trim();
        return `اتوزعت مهمة ${title} على ${tidy(shown)}.`;
      }
      if (name === "read_agents" || name === "read_brief") {
        // البريف المقيس: الأرقام والحالات محسوبة من المهام الحقيقية في نفس اللحظة.
        const res = await fetch("/api/office/brief", { cache: "no-store" });
        if (!res.ok) return `قراءة البريف فشلت (${res.status}).`;
        const brief = (await res.json()) as {
          agents?: Array<{ code?: string; name?: string; status?: string; current_task?: string | null }>;
          open_task_rows?: Array<{ title?: string; status?: string; agent_code?: string }>;
          pending_approval_rows?: Array<{ summary?: string; agent_code?: string }>;
          orders_today?: { value: number | null; measured: boolean; reason: string | null };
        };
        const agents = brief.agents ?? [];
        const working = agents.filter((row) => String(row.status ?? "").toLowerCase() === "working");
        const waitingAgents = agents.filter((row) => String(row.status ?? "").toLowerCase() === "waiting");
        const workingNames = working.map((row) => clean(row.name ?? row.code)).filter(Boolean).slice(0, 6);
        const waitingNames = waitingAgents.map((row) => clean(row.name ?? row.code)).filter(Boolean).slice(0, 4);
        const openRows = brief.open_task_rows ?? [];
        const inProgress = openRows.filter((row) => String(row.status ?? "") === "In_Progress");
        const waitingRows = openRows.filter((row) => String(row.status ?? "") === "Waiting_Approval");
        const queue = openRows.filter((row) => String(row.status ?? "") === "Ready");
        const tasksLine = `شغال على ${arNum(inProgress.length)} مهمة${workingNames.length ? ` (${workingNames.join("، ")})` : ""}، ومستني موافقة على ${arNum(waitingRows.length)}، وفي الطابور ${arNum(queue.length)}.`;
        if (name === "read_agents") {
          const idle = agents.length - working.length - waitingAgents.length;
          return `${arNum(working.length)} شغال دلوقتي${workingNames.length ? `: ${workingNames.join("، ")}` : ""}، و${arNum(waitingAgents.length)} مستني موافقة${waitingNames.length ? ` (${waitingNames.join("، ")})` : ""}، و${arNum(idle)} خامل.`;
        }
        const topTitles = inProgress
          .concat(waitingRows)
          .slice(0, 6)
          .map((row) => clean(row.title))
          .filter(Boolean);
        const orders = brief.orders_today;
        const ordersLine = orders?.measured
          ? `طلبات النهاردة: ${arNum(orders.value ?? 0)}.`
          : `طلبات النهاردة مش متاحة (${orders?.reason ?? "مش مقيس"}).`;
        return `${arNum(agents.length)} وكيل. ${tasksLine}${topTitles.length ? ` أول المهام: ${topTitles.join(" | ")}.` : ""} ${ordersLine}`;
      }
      if (name === "ask_coordinator") {
        const question = clean(args.question);
        if (!question) return "مفيش سؤال يتسجل.";
        try {
          const viaEngine = await fetch(`${ENGINE}/v1/coord/question`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ question, session: "office-control-voice", asked_by: "engine" }),
          });
          if (viaEngine.ok) return "اتسجل سؤال للمنسق وهيرد.";
        } catch {
          /* المحرك مش متاح: بنسجل محليًا */
        }
        try {
          const res = await fetch("/api/office/agent-question", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ question, session: "office-control-voice", asked_by: "engine" }),
          });
          if (!res.ok) return "السؤال مااتسجلش للمنسق.";
          return "اتسجل سؤال للمنسق وهيرد.";
        } catch {
          return "السؤال مااتسجلش للمنسق.";
        }
      }
      if (name === "ask_engine") {
        const question = clean(args.question);
        if (!question) return "مفيش سؤال أوصل للمحرك.";
        try {
          const res = await fetch(`${ENGINE}/v1/run`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              input: snapshotRef.current ? `${snapshotRef.current}\n\nسؤال المالك: ${question}` : question,
              sid: "office-control-voice",
            }),
          });
          if (!res.ok) return "المحرك ما ردّش.";
          const data = (await res.json()) as { text?: string; toolCalls?: number };
          const text = clean(data.text);
          if (!text) return "المحرك ردّ من غير كلام.";
          return text.slice(0, 600);
        } catch {
          return "المحرك ماوصلناش.";
        }
      }
      if (name === "open_page") {
        const page = String(args.page ?? "");
        if (page.includes("واتساب")) {
          onGo("whatsapp");
          return "فاتح واتساب المكتب.";
        }
        onGo("advisor");
        return "فاتح المستشار.";
      }
      return "الأداة دي مش معروفة.";
    },
    [onAction, onGo, resolveAgent],
  );

  const start = useCallback(async () => {
    setErrorText("");
    setLines([]);
    setStatus("preparing");
    const probeParam = new URLSearchParams(window.location.search).get("probe");
    probeModeRef.current = probeParam === "1";
    probeRef.current = probeModeRef.current
      ? ["إيه اللي واقف؟", "وزّع مهمة على A1 إنه يراجع تقرير اليوم"]
      : [];
    heardRef.current = "";
    replyRef.current = "";
    snapshotRef.current = "";
    setSteps([]);
    try {
      try {
        const [stateRes, needsRes, inboxRes] = await Promise.all([
          fetch("/api/office/state", { cache: "no-store" }),
          fetch("/api/office/needs-you", { cache: "no-store" }),
          fetch("/api/office/agent-inbox", { cache: "no-store" }),
        ]);
        const state = stateRes.ok ? await stateRes.json() : {};
        const needs = needsRes.ok ? await needsRes.json() : {};
        const inbox = inboxRes.ok ? await inboxRes.json() : {};
        try {
          const engineCoord = await fetch(`${ENGINE}/v1/coord/questions?wait=0`, { cache: "no-store" });
          if (engineCoord.ok) {
            const data = (await engineCoord.json()) as { questions?: unknown[] };
            const list = Array.isArray(data.questions) ? data.questions : [];
            const answered = list
              .map((row) => row as Record<string, unknown>)
              .filter((row) => clean(row.answer).length > 0)
              .map((row) => ({ question: clean(row.question), answer: clean(row.answer) }));
            if (answered.length > 0) {
              (inbox as { answered?: unknown[] }).answered = answered;
            }
          }
        } catch {
          /* المحرك مش متاح */
        }
        snapshotRef.current = buildSnapshot(state, needs, inbox);
      } catch {
        snapshotRef.current = "";
      }
      const sessionRes = await fetch(`${VOICE_GATEWAY}/session`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ purpose: "office-control" }),
      });
      if (!sessionRes.ok) throw new Error("session_failed");
      const session = (await sessionRes.json()) as { token: string; model: string; voice?: string; endpoint: string };

      const outContext = new AudioContext();
      outContextRef.current = outContext;
      playHeadRef.current = 0;

      const socket = new WebSocket(`${session.endpoint}?access_token=${encodeURIComponent(session.token)}`);
      socketRef.current = socket;

      socket.onopen = () => {
        socket.send(
          JSON.stringify({
            setup: {
              model: `models/${session.model}`,
              generationConfig: {
                responseModalities: ["AUDIO"],
                speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: session.voice || "Aoede" } } },
              },
              systemInstruction: { parts: [{ text: buildSystem(snapshotRef.current, readMemory()) }] },
              tools: [{ functionDeclarations: TOOLS }],
              inputAudioTranscription: {},
              outputAudioTranscription: {},
            },
          }),
        );
      };

      socket.onmessage = async (event: MessageEvent) => {
        let payload: unknown;
        try {
          const text =
            typeof event.data === "string"
              ? event.data
              : new TextDecoder().decode(await (event.data as Blob).arrayBuffer());
          payload = JSON.parse(text);
        } catch {
          return;
        }
        const message = payload as {
          error?: { message?: string; status?: string };
          setupComplete?: boolean;
          toolCall?: { functionCalls?: Array<{ id?: string; name?: string; args?: Record<string, unknown> }> };
          serverContent?: {
            interrupted?: boolean;
            inputTranscription?: { text?: string };
            outputTranscription?: { text?: string };
            modelTurn?: { parts?: Array<{ inlineData?: { data?: string } }> };
            turnComplete?: boolean;
          };
        };

        if (message.error) {
          teardown("error", `رفض الجلسة: ${message.error.status ?? ""} ${message.error.message ?? ""}`.slice(0, 160));
          return;
        }

        if (message.setupComplete) {
          setStatus("listening");
          const next = probeRef.current.shift();
          if (next) {
            const live = socketRef.current;
            if (live && live.readyState === WebSocket.OPEN) {
              live.send(
                JSON.stringify({
                  clientContent: { turns: [{ role: "user", parts: [{ text: next }] }], turnComplete: true },
                }),
              );
              setProbeLines((prev) => [...prev, "س: " + next]);
            }
          }
          return;
        }

        if (message.toolCall?.functionCalls?.length) {
          const responses = [];
          for (const call of message.toolCall.functionCalls) {
            const toolName = String(call.name ?? "");
            const result = await runTool(toolName, call.args ?? {});
            toolAnswerRef.current = result;
            setSteps((prev) => [...prev.slice(-5), { label: TOOL_LABEL[toolName] ?? "خطوة", result, at: Date.now() }]);
            setProbeLines((prev) => [...prev, "أداة " + (TOOL_LABEL[toolName] ?? "خطوة") + ": " + result]);
            responses.push({ id: call.id, name: call.name, response: { result } });
          }
          const live = socketRef.current;
          if (live && live.readyState === WebSocket.OPEN) {
            live.send(JSON.stringify({ toolResponse: { functionResponses: responses } }));
          }
          return;
        }

        const content = message.serverContent;
        if (!content) return;
        if (content.interrupted) {
          stopPlayback();
          replyRef.current = "";
          setStatus("listening");
        }
        if (content.inputTranscription?.text) heardRef.current += content.inputTranscription.text;
        if (content.outputTranscription?.text) replyRef.current += content.outputTranscription.text;
        if (content.turnComplete) {
          const heard = clean(heardRef.current);
          const reply = clean(replyRef.current);
          if (heard && reply) writeMemory({ q: heard.slice(0, 200), a: reply.slice(0, 300), at: Date.now() });
          setStatus("listening");
        }
        if (content.modelTurn?.parts) {
          for (const part of content.modelTurn.parts) {
            if (part.inlineData?.data) {
              setStatus("speaking");
              playChunk(part.inlineData.data);
            }
          }
        }
        if (content.turnComplete) {
          if (heardRef.current.trim()) push("owner", heardRef.current);
          const canonical = toolAnswerRef.current;
          toolAnswerRef.current = "";
          if (canonical) push("system", canonical);
          else if (replyRef.current.trim()) push("owner", replyRef.current);
          heardRef.current = "";
          replyRef.current = "";
          setStatus("listening");
          const next = probeRef.current.shift();
          if (next) {
            const live = socketRef.current;
            if (live && live.readyState === WebSocket.OPEN) {
              live.send(
                JSON.stringify({
                  clientContent: { turns: [{ role: "user", parts: [{ text: next }] }], turnComplete: true },
                }),
              );
              setProbeLines((prev) => [...prev, "س: " + next]);
            }
          }
        }
      };

      socket.onerror = () => teardown("error", "الاتصال بجلسة الصوت اتقطع");
      socket.onclose = (event: CloseEvent) => {
        if (socketRef.current === socket) {
          teardown("error", `اتقفلت الجلسة برمز ${event.code}${event.reason ? ` — ${event.reason}` : ""}`);
        }
      };

      if (probeRef.current.length > 0) return;

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      micStreamRef.current = stream;
      const micContext = new AudioContext();
      micContextRef.current = micContext;
      const moduleUrl = URL.createObjectURL(new Blob([CAPTURE_WORKLET], { type: "application/javascript" }));
      await micContext.audioWorklet.addModule(moduleUrl);
      URL.revokeObjectURL(moduleUrl);
      const source = micContext.createMediaStreamSource(stream);
      const node = new AudioWorkletNode(micContext, "control-capture", { processorOptions: { targetRate: INPUT_RATE } });
      micNodeRef.current = node;
      node.port.onmessage = (message: MessageEvent<ArrayBuffer>) => sendAudio(new Int16Array(message.data));
      source.connect(node);
      const silent = micContext.createGain();
      silent.gain.value = 0;
      node.connect(silent);
      silent.connect(micContext.destination);
    } catch (error) {
      const reason = error instanceof Error ? error.message : "unknown";
      const friendly = reason.includes("Permission")
        ? "المتصفح رفض إذن الميكروفون — اسمح به وجرّب تاني"
        : reason === "session_failed"
          ? "بوابة الصوت مش راضية تفتح جلسة دلوقتي"
          : "تعذر بدء الجلسة الصوتية";
      teardown("error", friendly);
    }
  }, [playChunk, push, runTool, sendAudio, stopPlayback, teardown]);

  useEffect(() => () => teardown("idle"), [teardown]);

  const active = status === "listening" || status === "speaking" || status === "preparing";

  return (
    <section className="relative z-10 mt-4 flex flex-col items-center">
      <button
        type="button"
        onClick={() => (active ? teardown("idle") : void start())}
        disabled={status === "preparing"}
        className="orb-wrap"
        aria-label={STATUS_TEXT[status]}
      >
        <span className={`orb-ring orb-ring-1 ${active ? "orb-live" : ""}`} aria-hidden="true" />
        <span className={`orb-ring orb-ring-2 ${active ? "orb-live" : ""}`} aria-hidden="true" />
        <span className={`orb-core ${active ? "orb-core-live" : ""}`} aria-hidden="true" />
        <span className={`orb-glow ${active ? "orb-glow-live" : ""}`} aria-hidden="true" />
      </button>
      <p className="mt-2 text-[12px] font-bold text-[#9fd4ff]">{STATUS_TEXT[status]}</p>
      {errorText ? <p className="mt-1 text-[10px] text-[#ff9b9b]">{errorText}</p> : null}

      {steps.length > 0 ? (
        <ul className="hud-panel mt-2 w-full px-2 py-1 text-[10px] leading-5">
          <li className="text-[10px] font-bold text-[#7fb6e6]">خطوات التنفيذ</li>
          {steps.map((step, index) => (
            <li key={`${step.at}-${index}`} className="flex gap-1 py-[2px]">
              <span className="text-[#4f7fa8]">{arNum(index + 1)}.</span>
              <span className="text-[#9fd4ff]">{step.label}</span>
              <span className="text-[#7fe0a3]">— {step.result}</span>
            </li>
          ))}
        </ul>
      ) : null}

      {probeLines.length > 0 ? (
        <ul className="hud-panel mt-2 w-full px-2 py-1 text-[10px] leading-5 text-[#9fd4ff]">
          {probeLines.map((line, index) => (
            <li key={index}>{line}</li>
          ))}
        </ul>
      ) : null}

      {lines.length > 0 ? (
        <ul className="hud-panel mt-2 max-h-[150px] w-full overflow-y-auto px-2 py-1">
          {lines.map((line) => (
            <li key={`${line.at}-${line.text.slice(0, 12)}`} className="py-[3px] text-[11px] leading-5">
              <span className={line.who === "owner" ? "text-[#8fd0ff]" : "text-[#7fe0a3]"}>{line.text}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
