"use client";

import type { ReactNode } from "react";

export type HQSidebarTab =
  | "orders"
  | "decisions"
  | "inbox"
  | "history"
  | "kanban"
  | "playbooks"
  | "analytics";

type HQSidebarProps = {
  open: boolean;
  activeTab: HQSidebarTab;
  inboxCount: number;
  onToggle: () => void;
  onTabChange: (tab: HQSidebarTab) => void;
  onOpenMarketplace: () => void;
  onAddAgent?: () => void;
  onOpenCompanyBuilder?: () => void;
  needsYouPanel: ReactNode;
  ownerCommandPanel: ReactNode;
  inboxPanel: ReactNode;
  historyPanel: ReactNode;
  kanbanPanel: ReactNode;
  playbooksPanel: ReactNode;
  analyticsPanel: ReactNode;
};

const TAB_LABELS: Record<HQSidebarTab, string> = {
  orders: "أوامر",
  decisions: "قرارات",
  inbox: "الوارد",
  history: "السجل",
  kanban: "المهام",
  playbooks: "الأدلة",
  analytics: "التحليلات",
};

const PRIMARY_TABS: HQSidebarTab[] = ["orders", "decisions", "inbox", "history", "kanban", "playbooks"];

export function HQSidebar({
  open,
  activeTab,
  inboxCount,
  onToggle,
  onTabChange,
  onOpenMarketplace,
  onAddAgent,
  onOpenCompanyBuilder,
  needsYouPanel,
  ownerCommandPanel,
  inboxPanel,
  historyPanel,
  kanbanPanel,
  playbooksPanel,
  analyticsPanel,
}: HQSidebarProps) {
  const analyticsOnly = activeTab === "analytics";
  const railOnly = analyticsOnly;
  const activePanel =
    activeTab === "orders"
      ? ownerCommandPanel
      : activeTab === "decisions"
      ? needsYouPanel
      : activeTab === "inbox"
      ? inboxPanel
      : activeTab === "history"
        ? historyPanel
        : activeTab === "kanban"
          ? kanbanPanel
        : activeTab === "playbooks"
          ? playbooksPanel
          : analyticsPanel;
  const boardLikeWidth = activeTab === "kanban";

  const activeLabel = analyticsOnly ? TAB_LABELS.analytics : TAB_LABELS[activeTab];

  return (
    <>
    {/* Phones: one drawer at the bottom, opened by a single 44px handle. */}
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-30 md:hidden">
      {open ? (
        <div className="pointer-events-auto flex max-h-[72vh] flex-col rounded-t-2xl border-t border-cyan-500/25 bg-[#05080b]/97 shadow-2xl backdrop-blur">
          <div className="flex min-h-[44px] items-center gap-2 border-b border-cyan-500/15 px-2">
            <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-cyan-100">
              المقر · {activeLabel}
            </span>
            <button
              type="button"
              onClick={onToggle}
              aria-label="قفل الدرج"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-white/15 text-[16px] text-white/80"
            >
              ✕
            </button>
          </div>
          <div className="flex min-h-0 flex-col overflow-hidden">
            <div role="tablist" aria-label="لوحة المقر" className="flex overflow-x-auto border-b border-cyan-500/15">
              {[...PRIMARY_TABS, "analytics" as HQSidebarTab].map((tab) => {
                const isActive = tab === activeTab;
                const showBadge = tab === "inbox" && inboxCount > 0;
                return (
                  <button
                    key={tab}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => onTabChange(tab)}
                    className={`flex min-h-[44px] shrink-0 items-center justify-center gap-1 px-4 text-[13px] ${
                      isActive ? "bg-cyan-500/10 text-cyan-100" : "text-white/60"
                    }`}
                  >
                    <span>{TAB_LABELS[tab]}</span>
                    {showBadge ? <span className="rounded bg-cyan-500/20 px-1.5 text-[11px] text-cyan-200">{inboxCount}</span> : null}
                  </button>
                );
              })}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">{activePanel}</div>
          </div>
        </div>
      ) : (
        <div className="pointer-events-auto flex items-stretch gap-2 border-t border-white/10 bg-black/85 px-2 py-1 backdrop-blur">
          <button
            type="button"
            onClick={onToggle}
            aria-expanded={open}
            className="flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-lg border border-cyan-500/30 bg-cyan-500/10 text-[13px] font-semibold text-cyan-100"
          >
            <span>فتح المقر</span>
            {inboxCount > 0 ? <span className="rounded bg-cyan-500/25 px-1.5 text-[11px]">{inboxCount}</span> : null}
          </button>
          <button
            type="button"
            onClick={() => {
              onTabChange("analytics");
              if (!open) onToggle();
            }}
            className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 text-[13px] text-amber-200"
          >
            التحليلات
          </button>
          <button
            type="button"
            onClick={onOpenMarketplace}
            className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-fuchsia-500/30 bg-fuchsia-500/10 px-3 text-[13px] text-fuchsia-200"
          >
            السوق
          </button>
        </div>
      )}
    </div>

    <aside className="pointer-events-none fixed inset-y-0 right-0 z-20 hidden justify-end pr-1.5 md:flex">
      <div className="pointer-events-auto mt-14 flex shrink-0 flex-col items-end gap-1.5">
        <button
          type="button"
          onClick={onToggle}
          className="rounded-l-md border border-r-0 border-cyan-500/30 bg-[#06090d]/90 px-1.5 py-2.5 font-mono text-[10px] font-semibold tracking-[0.2em] text-cyan-300 shadow-xl backdrop-blur transition-colors hover:border-cyan-400/50 hover:text-cyan-100"
          aria-expanded={open}
          aria-label={open ? "طي لوحة المقر" : "فتح لوحة المقر"}
        >
          <span className="block leading-none [writing-mode:vertical-rl]">
            {open ? "طي المقر" : "المقر"}
          </span>
        </button>

        <button
          type="button"
          onClick={() => {
            onOpenMarketplace();
          }}
          className="rounded-l-md border border-r-0 border-fuchsia-500/25 bg-[#100611]/90 px-1.5 py-2.5 font-mono text-[10px] font-semibold tracking-[0.2em] text-fuchsia-300/80 shadow-xl backdrop-blur transition-colors hover:border-fuchsia-400/45 hover:text-fuchsia-100"
          aria-label="فتح السوق"
        >
          <span className="block leading-none [writing-mode:vertical-rl]">
            السوق
          </span>
        </button>

        <button
          type="button"
          onClick={() => {
            onTabChange("analytics");
            if (!open) {
              onToggle();
            }
          }}
          className={`rounded-l-md border border-r-0 px-1.5 py-2.5 font-mono text-[10px] font-semibold tracking-[0.2em] shadow-xl backdrop-blur transition-colors ${
            analyticsOnly
              ? "border-amber-400/50 bg-[#1a1206]/95 text-amber-200"
              : "border-amber-500/25 bg-[#120d06]/90 text-amber-300/80 hover:border-amber-400/45 hover:text-amber-100"
          }`}
          aria-pressed={analyticsOnly}
          aria-label="فتح التحليلات"
        >
          <span className="block leading-none [writing-mode:vertical-rl]">
            التحليلات
          </span>
        </button>
      </div>

      {open ? (
        <div
          className={`pointer-events-auto flex h-full flex-col border-l border-cyan-500/20 bg-black/85 shadow-2xl backdrop-blur ${
            boardLikeWidth ? "w-[min(94vw,1180px)]" : "w-56"
          }`}
        >
          <div className="border-b border-cyan-500/15 px-4 py-3">
            <div className="font-mono text-[10px] font-semibold tracking-[0.32em] text-cyan-300/80">
              {analyticsOnly ? "التحليلات" : "المقر"}
            </div>
            <div className="mt-1 font-mono text-[11px] text-white/45">
              {analyticsOnly
                ? "التكلفة والميزانيات وأداء الوكلاء."
                : "متابعة المخرجات والتشغيل والجداول."}
            </div>
            {!railOnly && onAddAgent ? (
              <button
                type="button"
                onClick={onAddAgent}
                className="mt-3 rounded border border-cyan-500/20 bg-cyan-500/10 px-2 py-1 font-mono text-[10px] uppercase tracking-[0.16em] text-cyan-200 transition-colors hover:border-cyan-400/40 hover:text-cyan-100"
              >
                إضافة وكيل
              </button>
            ) : null}
            {!railOnly && onOpenCompanyBuilder ? (
              <button
                type="button"
                onClick={onOpenCompanyBuilder}
                className="mt-2 rounded border border-emerald-500/20 bg-emerald-500/10 px-2 py-1 font-mono text-[10px] uppercase tracking-[0.16em] text-emerald-200 transition-colors hover:border-emerald-400/40 hover:text-emerald-100"
              >
                بناء شركة
              </button>
            ) : null}
            {railOnly ? (
              <button
                type="button"
                onClick={() => onTabChange("inbox")}
                className="mt-3 rounded border border-cyan-500/20 bg-cyan-500/10 px-2 py-1 font-mono text-[10px] uppercase tracking-[0.16em] text-cyan-200 transition-colors hover:border-cyan-400/40 hover:text-cyan-100"
              >
                رجوع للمقر
              </button>
            ) : null}
          </div>

          {!railOnly ? (
            <div
              role="tablist"
              aria-label="لوحة المقر"
              className="grid grid-cols-3 border-b border-cyan-500/15"
            >
              {PRIMARY_TABS.map((tab) => {
                const isActive = tab === activeTab;
                const showBadge = tab === "inbox" && inboxCount > 0;
                return (
                  <button
                    key={tab}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    aria-controls={`hq-panel-${tab}`}
                    id={`hq-tab-${tab}`}
                    onClick={() => onTabChange(tab)}
                    className={`flex items-center justify-center gap-1 border-r border-cyan-500/10 px-2 py-2.5 font-mono text-[11px] uppercase tracking-[0.18em] transition-colors last:border-r-0 ${
                      isActive
                        ? "bg-cyan-500/10 text-cyan-100"
                        : "text-white/45 hover:bg-white/5 hover:text-white/80"
                    }`}
                  >
                    <span>{TAB_LABELS[tab]}</span>
                    {showBadge ? (
                      <span className="rounded bg-cyan-500/15 px-1.5 py-0.5 text-[10px] text-cyan-300" aria-label={`${inboxCount} unread`}>
                        {inboxCount}
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          ) : null}

          <div
            role="tabpanel"
            id={`hq-panel-${activeTab}`}
            aria-labelledby={`hq-tab-${activeTab}`}
            className="min-h-0 flex-1 overflow-hidden"
          >
            {activePanel}
          </div>
        </div>
      ) : null}
    </aside>
    </>
  );
}
