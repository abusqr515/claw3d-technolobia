"use client";

/**
 * معاينة واجهة المقر بشكل «هولوغرام» — عربي RTL بالكامل.
 *
 * منطق الكورة المتوهجة مستوحى من مشروع jarvis-hud (رخصة MIT،
 * حقوق (c) 2026 Mohammad Hadi Javidi)، وأعيدت كتابته من الصفر بـ canvas 2D
 * جوه تطبيقنا بدل تركيب مشروع خارجي. نص الترخيص في THIRD_PARTY_NOTICES.md.
 *
 * البيانات كلها حقيقية من /api/office/presence?source=remote:
 * ثمانية موظفين بأسمائهم وأدوارهم وحالتهم. أي حاجة مش موصولة مكتوب عليها
 * «غير موصول» ومفيش أي رقم أو حالة وهمية.
 */

import { useEffect, useMemo, useRef, useState } from "react";

type PresenceAgent = {
  agentId?: string;
  name?: string;
  role?: string;
  state?: string;
};

type Snapshot = {
  agents: PresenceAgent[];
  at: number | null;
  error: boolean;
};

const AR_DIGITS = ["٠", "١", "٢", "٣", "٤", "٥", "٦", "٧", "٨", "٩"];

const toArabicDigits = (input: string | number): string =>
  String(input).replace(/[0-9]/g, (d) => AR_DIGITS[Number(d)]);

const ARABIC = /[\u0600-\u06FF]/;
const LATIN = /[A-Za-z]/;

/** الدور في المصدر جاي «كود · موديل · وصف». بنسيب العربي بس. */
const arabicRole = (role: string): string =>
  role
    .split("·")
    .map((part) => part.trim())
    .filter((part) => part && ARABIC.test(part) && !LATIN.test(part))
    .join(" · ");

const codeOf = (agentId: string | undefined, index: number): string => {
  const digits = (agentId ?? "").replace(/[^0-9]/g, "");
  if (digits) return toArabicDigits(digits.padStart(2, "0"));
  return toArabicDigits(index + 1);
};

const stateLabel = (state: string | undefined): string => {
  const value = (state ?? "").toLowerCase();
  if (!value) return "غير معروف";
  if (["idle", "ready", "online", "available"].includes(value)) return "متاح";
  if (["working", "busy", "running", "active", "thinking"].includes(value)) return "شغال";
  if (["offline", "stopped", "error", "failed"].includes(value)) return "متوقف";
  return "غير معروف";
};

const stateTone = (state: string | undefined): string => {
  const value = (state ?? "").toLowerCase();
  if (["idle", "ready", "online", "available"].includes(value)) return "text-[#5eead4]";
  if (["working", "busy", "running", "active", "thinking"].includes(value)) return "text-[#f5b041]";
  if (["offline", "stopped", "error", "failed"].includes(value)) return "text-[#f87171]";
  return "text-[#93a9b8]";
};

function Sphere({ live }: { live: boolean }) {
  const ref = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let raf = 0;
    let width = 0;
    let height = 0;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      width = Math.max(1, rect.width);
      height = Math.max(1, rect.height);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);

    const dots = Array.from({ length: 72 }, (_, i) => ({
      angle: (i / 72) * Math.PI * 2,
      radius: 0.66 + Math.random() * 0.32,
      speed: 0.1 + Math.random() * 0.45,
      size: 0.6 + Math.random() * 1.6,
      drift: Math.random() * Math.PI * 2,
    }));

    const start = performance.now();

    const draw = (now: number) => {
      const t = reduce ? 0 : (now - start) / 1000;
      ctx.clearRect(0, 0, width, height);

      const cx = width / 2;
      const cy = height / 2;
      const base = Math.min(width, height) * 0.5;
      const breath = 1 + Math.sin(t * 0.9) * (live ? 0.045 : 0.03);
      const radius = base * 0.43 * breath;

      const halo = ctx.createRadialGradient(cx, cy, radius * 0.15, cx, cy, base);
      halo.addColorStop(0, live ? "rgba(94, 234, 212, 0.34)" : "rgba(56, 189, 200, 0.24)");
      halo.addColorStop(0.5, "rgba(24, 110, 145, 0.14)");
      halo.addColorStop(1, "rgba(3, 8, 14, 0)");
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(cx, cy, base, 0, Math.PI * 2);
      ctx.fill();

      const rings = [
        { scale: 1.12, speed: 0.24, span: 1.9, color: "rgba(245, 176, 65, 0.55)", width: 1.6 },
        { scale: 1.26, speed: -0.16, span: 1.25, color: "rgba(94, 234, 212, 0.5)", width: 1.2 },
        { scale: 1.42, speed: 0.1, span: 2.5, color: "rgba(148, 197, 255, 0.26)", width: 1 },
      ];
      for (const ring of rings) {
        ctx.beginPath();
        ctx.strokeStyle = ring.color;
        ctx.lineWidth = ring.width;
        ctx.arc(cx, cy, radius * ring.scale, t * ring.speed, t * ring.speed + ring.span);
        ctx.stroke();
      }

      for (const dot of dots) {
        const angle = dot.angle + t * dot.speed * 0.5;
        const orbit = radius * (dot.radius + Math.sin(t * 0.7 + dot.drift) * 0.05);
        const x = cx + Math.cos(angle) * orbit;
        const y = cy + Math.sin(angle) * orbit * 0.9;
        ctx.beginPath();
        ctx.fillStyle = "rgba(165, 243, 252, 0.5)";
        ctx.arc(x, y, dot.size, 0, Math.PI * 2);
        ctx.fill();
      }

      const core = ctx.createRadialGradient(cx, cy - radius * 0.12, radius * 0.04, cx, cy, radius);
      core.addColorStop(0, "rgba(255, 255, 255, 0.96)");
      core.addColorStop(0.3, live ? "rgba(126, 244, 236, 0.92)" : "rgba(120, 210, 222, 0.85)");
      core.addColorStop(0.7, "rgba(28, 122, 158, 0.5)");
      core.addColorStop(1, "rgba(6, 24, 38, 0.04)");
      ctx.fillStyle = core;
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.fill();

      ctx.beginPath();
      ctx.strokeStyle = "rgba(255, 236, 200, 0.45)";
      ctx.lineWidth = 1.2;
      ctx.arc(cx, cy, radius * 0.99, -0.7 + t * 0.22, 0.85 + t * 0.22);
      ctx.stroke();

      raf = requestAnimationFrame(draw);
    };

    raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
    };
  }, [live]);

  return <canvas ref={ref} className="h-full w-full" aria-hidden="true" />;
}

export default function OfficePreviewPage() {
  const [snapshot, setSnapshot] = useState<Snapshot>({ agents: [], at: null, error: false });
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let alive = true;

    const load = async () => {
      try {
        const res = await fetch("/api/office/presence?source=remote", {
          headers: { accept: "application/json" },
          cache: "no-store",
        });
        if (!res.ok) throw new Error(String(res.status));
        const body = (await res.json()) as { agents?: PresenceAgent[] };
        if (!alive) return;
        setSnapshot({ agents: Array.isArray(body.agents) ? body.agents : [], at: Date.now(), error: false });
      } catch {
        if (!alive) return;
        setSnapshot((prev) => ({ ...prev, error: true }));
      }
    };

    load();
    const poll = setInterval(load, 15000);
    const clock = setInterval(() => setTick((n) => n + 1), 5000);
    return () => {
      alive = false;
      clearInterval(poll);
      clearInterval(clock);
    };
  }, []);

  const agents = useMemo(
    () =>
      snapshot.agents.map((agent, index) => ({
        code: codeOf(agent.agentId, index),
        name: (agent.name ?? "").trim() || "بدون اسم",
        role: arabicRole(agent.role ?? ""),
        state: agent.state,
      })),
    [snapshot.agents],
  );

  const connected = !snapshot.error && agents.length > 0;
  const updatedLabel = useMemo(() => {
    if (!snapshot.at) return "لسه";
    const seconds = Math.max(0, Math.round((Date.now() - snapshot.at) / 1000));
    if (seconds < 10) return "دلوقتي";
    if (seconds < 60) return `من ${toArabicDigits(seconds)} ثانية`;
    return `من ${toArabicDigits(Math.round(seconds / 60))} دقيقة`;
  }, [snapshot.at, tick]);

  return (
    <main dir="rtl" className="relative h-dvh overflow-y-auto overflow-x-clip bg-[#04080d] text-[#e8f4fb]">
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0"
        style={{
          background:
            "radial-gradient(120% 90% at 50% 0%, rgba(18, 88, 118, 0.32) 0%, rgba(4, 8, 13, 0) 58%), radial-gradient(80% 60% at 50% 100%, rgba(245, 176, 65, 0.08) 0%, rgba(4, 8, 13, 0) 70%)",
        }}
      />

      <div className="relative mx-auto flex min-h-dvh w-full max-w-[1240px] flex-col gap-3 px-3 py-3 md:gap-5 md:px-8 md:py-6">
        <header className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="truncate text-base font-semibold md:text-2xl">مقر تكنولوبيا</h1>
            <p className="mt-0.5 text-[10px] text-[#7fa6bb] md:text-xs">
              غرفة القيادة · آخر تحديث {updatedLabel}
            </p>
          </div>
          <span
            className={`shrink-0 rounded-full border px-3 py-1 text-[11px] md:text-xs ${
              connected
                ? "border-[#1f6b62] bg-[#07231f] text-[#5eead4]"
                : "border-[#5c3a1e] bg-[#231507] text-[#f5b041]"
            }`}
          >
            {connected ? "متصل" : "غير موصول"}
          </span>
        </header>

        <div className="grid flex-1 grid-cols-1 gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)_minmax(0,1fr)] md:items-start md:gap-5">
          <section className="order-1 md:order-2 md:sticky md:top-6">
            <div className="relative overflow-hidden rounded-3xl border border-[#12303d] bg-[#061119]/60">
              <div className="h-[248px] w-full sm:h-[320px] md:h-[420px]">
                <Sphere live={connected} />
              </div>
              <div className="absolute inset-x-0 bottom-0 flex items-center justify-center pb-3">
                <span className="rounded-full border border-[#264a5a] bg-[#04101a]/85 px-3 py-1 text-[11px] text-[#a8c8d8] md:text-xs">
                  {connected
                    ? `${toArabicDigits(agents.length)} موظفين على الخريطة`
                    : "في انتظار حضور الموظفين"}
                </span>
              </div>
            </div>
          </section>

          <section className="order-2 md:order-3">
            <div className="rounded-3xl border border-[#12303d] bg-[#061119]/60 p-3 md:p-4">
              <div className="mb-2 flex items-center justify-between">
                <h2 className="text-sm font-semibold md:text-base">الموظفين</h2>
                <span className="text-[11px] text-[#6f97aa]">
                  {connected ? `${toArabicDigits(agents.length)} من ${toArabicDigits(agents.length)}` : "غير موصول"}
                </span>
              </div>

              {connected ? (
                <ul className="space-y-2">
                  {agents.map((agent) => (
                    <li
                      key={agent.code}
                      className="flex min-h-[44px] items-start gap-2 rounded-2xl border border-[#16333f] bg-[#08171f]/80 px-2.5 py-2"
                    >
                      <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-[#1f5c6b] bg-[#08222c] text-[11px] text-[#7ee7e0]">
                        {agent.code}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center justify-between gap-2">
                          <span className="truncate text-[13px] font-medium text-[#e2f1f8]">{agent.name}</span>
                          <span className={`shrink-0 text-[11px] ${stateTone(agent.state)}`}>
                            {stateLabel(agent.state)}
                          </span>
                        </span>
                        {agent.role ? (
                          <span className="mt-1 block text-[11px] leading-5 text-[#8fb0c1]">{agent.role}</span>
                        ) : null}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="rounded-2xl border border-[#16333f] bg-[#08171f]/80 px-3 py-3 text-[12px] leading-6 text-[#8fb0c1]">
                  حضور الموظفين غير موصول دلوقتي. أول ما يتوصل، الأسماء والأدوار والحالة تظهر هنا.
                </p>
              )}
            </div>
          </section>

          <section className="order-3 flex flex-col gap-3 md:order-1">
            <div className="flex flex-col rounded-3xl border border-[#12303d] bg-[#061119]/60 p-3 md:p-4">
              <div className="mb-2 flex items-center justify-between">
                <h2 className="text-sm font-semibold md:text-base">الشات</h2>
                <span className="text-[11px] text-[#6f97aa]">غير موصول</span>
              </div>
              <p className="rounded-2xl border border-[#16333f] bg-[#08171f]/80 px-3 py-3 text-[12px] leading-6 text-[#8fb0c1]">
                الشات الحي لسه مش موصول في النسخة دي. اللي فوق بيانات حقيقية من حضور المكتب، والباقي هيتوصل بعد كده.
              </p>
              <div className="mt-3 flex items-center gap-2">
                <input
                  disabled
                  placeholder="الشات غير موصول"
                  aria-label="نص الرسالة"
                  className="min-h-[44px] flex-1 rounded-2xl border border-[#1b3a48] bg-[#050f16] px-3 text-[13px] text-[#8fb0c1] placeholder:text-[#5d8093]"
                />
                <button
                  type="button"
                  disabled
                  className="min-h-[44px] min-w-[72px] rounded-2xl border border-[#1b3a48] bg-[#0c2130] px-3 text-[13px] text-[#7fa6bb]"
                >
                  إرسال
                </button>
              </div>
            </div>

            <div className="rounded-3xl border border-[#12303d] bg-[#061119]/60 p-3 md:p-4">
              <h2 className="mb-2 text-sm font-semibold md:text-base">حالة المقر</h2>
              <ul className="space-y-2">
                <li className="flex min-h-[44px] items-center justify-between rounded-2xl border border-[#16333f] bg-[#08171f]/80 px-3">
                  <span className="text-[12px] text-[#cfe4ef]">حضور الموظفين</span>
                  <span className={`text-[12px] ${connected ? "text-[#5eead4]" : "text-[#f5b041]"}`}>
                    {connected ? "موصول" : "غير موصول"}
                  </span>
                </li>
                <li className="flex min-h-[44px] items-center justify-between rounded-2xl border border-[#16333f] bg-[#08171f]/80 px-3">
                  <span className="text-[12px] text-[#cfe4ef]">الشات الحي</span>
                  <span className="text-[12px] text-[#f5b041]">غير موصول</span>
                </li>
                <li className="flex min-h-[44px] items-center justify-between rounded-2xl border border-[#16333f] bg-[#08171f]/80 px-3">
                  <span className="text-[12px] text-[#cfe4ef]">لوحة المهام</span>
                  <span className="text-[12px] text-[#f5b041]">غير موصول</span>
                </li>
                <li className="flex min-h-[44px] items-center justify-between rounded-2xl border border-[#16333f] bg-[#08171f]/80 px-3">
                  <span className="text-[12px] text-[#cfe4ef]">الصوت</span>
                  <span className="text-[12px] text-[#f5b041]">غير موصول</span>
                </li>
              </ul>
            </div>
          </section>
        </div>

        <footer className="pb-1 text-center text-[10px] text-[#5d8093] md:text-[11px]">
          نسخة معاينة · البيانات من حضور المكتب الحقيقي · مفيش أرقام تقديرية
        </footer>
      </div>
    </main>
  );
}
