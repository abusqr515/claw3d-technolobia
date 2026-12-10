import { NextResponse } from "next/server";

import { isOfficeDbConfigured } from "@/lib/server/office-db";
import { appendWaMessage } from "@/lib/server/wa-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * مستقبل رسايل واتساب الحقيقية.
 *
 * نفس شكل WhatsApp Cloud API، وبيستقبل كمان أي مصدر واتساب تاني (OpenClaw مثلًا)
 * لو بعت نفس الحقول. الوجهة واحدة: agent_messages نوع wa_message، فالنافذة بتعرض
 * الرسايل دي من غير أي تغيير في الواجهة.
 *
 * الإعداد بالـenv فقط: WA_VERIFY_TOKEN (تحقق hub.challenge) و WA_CLOUD_API_TOKEN
 * (الإرسال). مفيش توكن؟ المسار بيقول unconfigured صراحةً ومش بيدّعي إنه موصول.
 */
const NO_STORE = { "Cache-Control": "no-store" } as const;

type CloudApiPayload = {
  entry?: {
    changes?: {
      value?: {
        messages?: { id?: string; from?: string; timestamp?: string; text?: { body?: string } }[];
        contacts?: { profile?: { name?: string }; wa_id?: string }[];
      };
    }[];
  }[];
};

export async function GET(request: Request) {
  const url = new URL(request.url);
  const verify = String(process.env.WA_VERIFY_TOKEN ?? "").trim();
  if (!verify) {
    return NextResponse.json({ error: "webhook_unconfigured" }, { status: 503, headers: NO_STORE });
  }
  const mode = url.searchParams.get("hub.mode");
  const token = url.searchParams.get("hub.verify_token");
  const challenge = url.searchParams.get("hub.challenge") ?? "";
  if (mode === "subscribe" && token === verify) {
    return new NextResponse(challenge, { status: 200, headers: { "Content-Type": "text/plain" } });
  }
  return NextResponse.json({ error: "verification_failed" }, { status: 403, headers: NO_STORE });
}

export async function POST(request: Request) {
  if (!isOfficeDbConfigured()) {
    return NextResponse.json({ error: "office_db_unconfigured" }, { status: 503, headers: NO_STORE });
  }
  let payload: CloudApiPayload = {};
  try {
    payload = (await request.json()) as CloudApiPayload;
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400, headers: NO_STORE });
  }

  const stored: number[] = [];
  for (const entry of payload.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const value = change.value ?? {};
      const name = value.contacts?.[0]?.profile?.name ?? "";
      for (const message of value.messages ?? []) {
        const text = message.text?.body?.trim() ?? "";
        if (!text) continue;
        const row = await appendWaMessage({
          direction: "in",
          text,
          brain: "external",
          brainName: name,
          fromAgent: `WA:${message.from ?? "unknown"}`,
          toAgent: "OWNER",
          source: "whatsapp_webhook",
          clientId: message.id ?? null,
          replyTo: null,
        });
        stored.push(row.id);
      }
    }
  }
  return NextResponse.json({ ok: true, stored }, { headers: NO_STORE });
}
