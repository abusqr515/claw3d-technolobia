import { useEffect, useMemo, useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import type { GatewayStatus } from "@/lib/gateway/GatewayClient";
import type { StudioGatewayAdapterType, StudioGatewaySettings } from "@/lib/studio/settings";
import { RunningAvatarLoader } from "@/features/agents/components/RunningAvatarLoader";
import { arNum } from "@/lib/office/ar-num";

type GatewayConnectScreenProps = {
  gatewayUrl: string;
  token: string;
  selectedAdapterType: StudioGatewayAdapterType;
  activeAdapterType: StudioGatewayAdapterType;
  localGatewayDefaults: StudioGatewaySettings | null;
  status: GatewayStatus;
  error: string | null;
  showApprovalHint: boolean;
  onGatewayUrlChange: (value: string) => void;
  onTokenChange: (value: string) => void;
  onAdapterTypeChange: (value: StudioGatewayAdapterType) => void;
  onUseLocalDefaults: () => void;
  onConnect: () => void;
  onDismiss?: () => void;
};

// أسماء عربية للمسارات الداخلية. القيم نفسها ما اتغيرتش، اللي اتغير هو اللي بيتعرض للمالك.
const ADAPTER_LABELS: Record<StudioGatewayAdapterType, string> = {
  demo: "المزوّد الافتراضي",
  openclaw: "المزوّد المتقدّم",
  hermes: "المزوّد البديل",
  local: "المزوّد المحلي",
  claw3d: "وضع التوافق",
  custom: "مزوّد مخصص",
};

const ADAPTER_HINTS: Record<StudioGatewayAdapterType, string> = {
  demo: "الاتصال الافتراضي للمكتب. بيشتغل من غير أي إعداد إضافي.",
  openclaw: "مسار متقدّم بيدير توجيه المزوّدين بنفسه.",
  hermes: "مسار بديل لبيئة تشغيل الوكلاء بعيد عن المسار الافتراضي.",
  local: "بيتصل ببيئة تشغيل محلية على نفس الجهاز اللي شغّال عليه المكتب.",
  claw3d: "بيحافظ على طريقة المحادثات القديمة أثناء الانتقال للمسار الجديد.",
  custom: "لمزوّد متوافق من عندك. بيتطلب عنوان وصول صحيح.",
};

const ADAPTER_ORDER: StudioGatewayAdapterType[] = [
  "demo",
  "openclaw",
  "hermes",
  "local",
  "claw3d",
  "custom",
];

// الشريط الأعلى: حالة قصيرة بس. الجملة الكاملة تتحكي مرة واحدة في نص المودال.
const STATUS_SHORT: Record<GatewayStatus, string> = {
  connected: "متصل",
  connecting: "جارٍ التوصيل…",
  disconnected: "غير متصل",
};

const STATUS_FULL: Record<GatewayStatus, string> = {
  connected: "المكتب متصل وجاهز. الوكلاء شغالين على الأرض.",
  connecting: "جارٍ توصيل المكتب… استنى لحظة.",
  disconnected:
    "المكتب غير متصل دلوقتي. توصيل المكتب بيشغّل الوكلاء على الأرض ويخلي الشات والمهام يشتغلوا.",
};

const AR_ERROR: Record<string, string> = {
  "Gateway URL is required.": "عنوان التوصيل مطلوب.",
  "Gateway is already connected or connecting.": "المكتب متصل بالفعل أو بيجرى توصيله.",
  "Gateway method is required.": "نوع الطلب مطلوب.",
  "Gateway is not connected.": "المكتب مش متصل.",
};

const toArabicError = (raw: string | null): string | null => {
  if (!raw) return null;
  const trimmed = raw.trim();
  const mapped = AR_ERROR[trimmed];
  if (mapped) return mapped;
  const closed = /^Gateway closed \((\d+)\)/.exec(trimmed);
  if (closed) return `انقطع الاتصال بالمكتب (كود ${closed[1]}). جرّب «توصيل المكتب» تاني.`;
  const gatewayError = /^Gateway error \(([^)]+)\)/.exec(trimmed);
  if (gatewayError) return `رفض المكتب الطلب (كود ${gatewayError[1]}). جرّب تاني بعد شوية.`;
  if (/timed out|timeout/i.test(trimmed)) return "التوصيل خد وقت أطول من المسموح. جرّب تاني.";
  return "حصل خطأ أثناء توصيل المكتب. جرّب «توصيل المكتب» تاني، ولو المشكلة كملت قولّي.";
};

export const GatewayConnectScreen = ({
  gatewayUrl,
  token,
  selectedAdapterType,
  activeAdapterType,
  localGatewayDefaults,
  status,
  error,
  onGatewayUrlChange,
  onTokenChange,
  onAdapterTypeChange,
  onUseLocalDefaults,
  onConnect,
  onDismiss,
}: GatewayConnectScreenProps) => {
  const [showToken, setShowToken] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  // The owner never has to press "connect": the office retries on its own three
  // times with a quiet Arabic line, and only then offers the button.
  const [autoAttempts, setAutoAttempts] = useState(0);
  const autoRetryActive = status !== "connected" && status !== "connecting";
  useEffect(() => {
    if (!autoRetryActive) {
      setAutoAttempts(0);
      return;
    }
    if (autoAttempts >= 3) return;
    const timer = setTimeout(() => {
      setAutoAttempts((count) => count + 1);
      onConnect();
    }, 5000);
    return () => clearTimeout(timer);
  }, [autoRetryActive, autoAttempts, onConnect]);
  const tokenOptional =
    selectedAdapterType === "hermes" ||
    selectedAdapterType === "demo" ||
    selectedAdapterType === "local" ||
    selectedAdapterType === "claw3d" ||
    selectedAdapterType === "custom";
  const connectDisabled = status === "connecting";
  const connectLabel = connectDisabled ? "جارٍ التوصيل…" : "توصيل المكتب";
  const arabicError = toArabicError(error);
  const statusDotClass =
    status === "connected"
      ? "ui-dot-status-connected"
      : status === "connecting"
        ? "ui-dot-status-connecting"
        : "ui-dot-status-disconnected";
  const activeLabel = ADAPTER_LABELS[activeAdapterType] ?? "غير معروف";
  const selectedHint = ADAPTER_HINTS[selectedAdapterType] ?? "";
  const advancedNote = useMemo(() => {
    if (localGatewayDefaults) return "في إعدادات محفوظة على السيرفر يمكن استخدامها بدل الكتابة اليدوية.";
    return "";
  }, [localGatewayDefaults]);

  return (
    <div className="mx-auto flex min-h-0 w-full max-w-[720px] flex-1 flex-col gap-4" dir="rtl">
      <div className="ui-card px-4 py-3">
        <div className="flex items-center gap-2">
          {status === "connecting" ? (
            <RunningAvatarLoader size={18} trackWidth={36} inline />
          ) : (
            <span className={`h-2.5 w-2.5 ${statusDotClass}`} />
          )}
          <p className="text-sm font-semibold text-foreground">{STATUS_SHORT[status]}</p>
          {onDismiss ? (
            <button
              type="button"
              onClick={onDismiss}
              data-testid="office-connect-dismiss"
              className="ms-auto rounded border border-border px-2.5 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:text-foreground"
            >
              إغلاق
            </button>
          ) : null}
        </div>
      </div>

      <div className="ui-card px-4 py-5 sm:px-6">
        <p className="text-sm leading-relaxed text-foreground/90">{STATUS_FULL[status]}</p>
        <p className="mt-2 text-xs text-muted-foreground">
          المسار الحالي: <span className="text-foreground">{activeLabel}</span>
        </p>

        {autoRetryActive && autoAttempts < 3 ? (
          <div className="mt-4 inline-flex items-center gap-1.5 text-xs text-muted-foreground">
            <RunningAvatarLoader size={16} trackWidth={32} inline />
            بصحّي المكتب… محاولة {arNum(Math.min(autoAttempts + 1, 3))} من {arNum(3)}
          </div>
        ) : null}

        <button
          type="button"
          data-testid="office-connect-button"
          hidden={autoRetryActive && autoAttempts < 3}
          className="ui-btn-primary mt-4 h-11 w-full px-4 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-60"
          onClick={onConnect}
          disabled={connectDisabled}
        >
          {connectLabel}
        </button>

        {/* The owner looks for a button with this name, so it is always here while
            the office is disconnected, next to the quiet auto-retry counter. */}
        {status === "disconnected" ? (
          <button
            type="button"
            data-testid="office-connect-retry"
            className="ui-btn-secondary mt-2 h-10 w-full px-4 text-sm font-semibold"
            onClick={() => {
              setAutoAttempts(0);
              onConnect();
            }}
          >
            إعادة المحاولة
          </button>
        ) : null}

        {status === "connecting" ? (
          <div className="mt-3 inline-flex items-center gap-1.5 text-xs text-muted-foreground">
            <RunningAvatarLoader size={16} trackWidth={32} inline />
            جارٍ التوصيل…
          </div>
        ) : null}

        {arabicError ? <p className="ui-text-danger mt-3 text-xs leading-snug">{arabicError}</p> : null}

        <button
          type="button"
          className="mt-4 text-xs font-medium text-muted-foreground underline-offset-4 hover:underline"
          onClick={() => setAdvancedOpen((prev) => !prev)}
          aria-expanded={advancedOpen}
        >
          {advancedOpen ? "إخفاء الإعدادات المتقدمة" : "إعدادات متقدمة"}
        </button>

        {advancedOpen ? (
          <div className="mt-3 flex flex-col gap-3 border-t border-border pt-3">
            <label className="flex flex-col gap-1 text-[11px] font-medium text-foreground/90">
              عنوان التوصيل
              <input
                className="ui-input h-10 rounded-md px-4 font-sans text-sm text-foreground outline-none"
                type="text"
                dir="ltr"
                value={gatewayUrl}
                onChange={(event) => onGatewayUrlChange(event.target.value)}
                placeholder="wss://…"
                spellCheck={false}
              />
            </label>

            <label className="flex flex-col gap-1 text-[11px] font-medium text-foreground/90">
              {tokenOptional ? "مفتاح التوصيل (اختياري)" : "مفتاح التوصيل"}
              <div className="relative">
                <input
                  className="ui-input h-10 w-full rounded-md px-4 pl-10 font-sans text-sm text-foreground outline-none"
                  type={showToken ? "text" : "password"}
                  dir="ltr"
                  value={token}
                  onChange={(event) => onTokenChange(event.target.value)}
                  placeholder={tokenOptional ? "اختياري" : "المفتاح"}
                  spellCheck={false}
                />
                <button
                  type="button"
                  className="ui-btn-icon absolute inset-y-0 left-1 my-auto h-8 w-8 border-transparent bg-transparent text-muted-foreground hover:bg-transparent hover:text-foreground"
                  aria-label={showToken ? "إخفاء المفتاح" : "إظهار المفتاح"}
                  onClick={() => setShowToken((prev) => !prev)}
                >
                  {showToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </label>

            <div>
              <p className="text-[11px] font-medium text-foreground/90">المزوّد</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {ADAPTER_ORDER.map((adapter) => (
                  <button
                    key={adapter}
                    type="button"
                    aria-pressed={selectedAdapterType === adapter}
                    className={`ui-btn-secondary px-3 py-1.5 text-[11px] font-semibold ${
                      selectedAdapterType === adapter ? "ring-1 ring-foreground/40" : ""
                    }`}
                    onClick={() => onAdapterTypeChange(adapter)}
                  >
                    {ADAPTER_LABELS[adapter]}
                  </button>
                ))}
              </div>
              <p className="mt-2 text-xs leading-snug text-muted-foreground">{selectedHint}</p>
            </div>

            {localGatewayDefaults ? (
              <div className="ui-input rounded-md px-3 py-3">
                <p className="text-xs text-muted-foreground">في إعدادات محفوظة على السيرفر يمكن استخدامها.</p>
                <button
                  type="button"
                  className="ui-btn-secondary mt-2 h-9 w-full px-3 text-xs font-semibold"
                  onClick={onUseLocalDefaults}
                >
                  استخدام الإعدادات المحفوظة
                </button>
              </div>
            ) : advancedNote ? (
              <p className="text-xs text-muted-foreground">{advancedNote}</p>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
};
