import { BusinessMetricsPanel } from "@/features/office/components/BusinessMetricsPanel";

export default function MetricsPreviewPage() {
  return (
    <main dir="rtl" className="min-h-screen bg-neutral-950 p-4 text-white">
      <h1 className="mb-3 text-sm text-white/70">مؤشرات الشركة</h1>
      <BusinessMetricsPanel />
    </main>
  );
}
