/**
 * WelcomeStep — First onboarding screen introducing Claw3D.
 */
import { Building2, Eye, MessageSquare, Users } from "lucide-react";

const features = [
  {
    icon: Eye,
    title: "شوف الوكلاء شغالين",
    description: "شوف وكلاءك لحظة بلحظة في مكتب ثلاثي الأبعاد مشترك",
  },
  {
    icon: Users,
    title: "دير فريقك",
    description: "أنشئ واضبط وتابع الوكلاء من مكان واحد",
  },
  {
    icon: MessageSquare,
    title: "اتكلم ووافق",
    description: "اتكلم مع الوكلاء، ووافق على الأوامر، وراجع شغلهم",
  },
  {
    icon: Building2,
    title: "ابنِ مكتبك",
    description: "خصص الغرف والمكاتب وتخطيط المكتب كله",
  },
] as const;

export const WelcomeStep = () => (
  <div className="space-y-5">
    <div className="space-y-2">
      <p className="text-sm leading-relaxed text-white/80">
        مقر تكنولوبيا بيحوّل الأتمتة بتاعتك إلى{" "}
        <span className="font-medium text-white">مكان شغل تشوفه بعينك</span> — مكتب
        الوكلاء فيه بيتعاونوا ويشتغلوا وينفذوا المهام في بيئة ثلاثية الأبعاد.
      </p>
      <p className="text-sm text-white/60">
        المعالج ده هيوصلك بمحرك التشغيل وتبدأ في حوالي دقيقتين.
      </p>
    </div>

    <div className="grid grid-cols-2 gap-3">
      {features.map(({ icon: Icon, title, description }) => (
        <div
          key={title}
          className="rounded-lg border border-white/8 bg-white/[0.03] px-3.5 py-3"
        >
          <div className="flex items-center gap-2">
            <Icon className="h-4 w-4 shrink-0 text-amber-300" />
            <span className="text-xs font-semibold text-white">{title}</span>
          </div>
          <p className="mt-1.5 text-[11px] leading-snug text-white/55">
            {description}
          </p>
        </div>
      ))}
    </div>
  </div>
);
