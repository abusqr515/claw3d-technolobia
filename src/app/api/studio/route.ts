import { requireStudioAuth } from "@/lib/server/studio-guard";
import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import {
  isOfficeDbConfigured,
  officeOwnerEmail,
  readOfficeSettings,
} from "@/lib/server/office-db";
import { normalizeStudioSettings } from "@/lib/studio/settings";

import {
  sanitizeStudioGatewaySettings,
  sanitizeStudioSettings,
  type StudioSettingsPatch,
} from "@/lib/studio/settings";
import {
  applyStudioSettingsPatch,
  loadLocalGatewayDefaults,
  loadStudioSettings,
} from "@/lib/studio/settings-store";

export const runtime = "nodejs";

const isPatch = (value: unknown): value is StudioSettingsPatch =>
  Boolean(value && typeof value === "object");

/** The owner's office preferences (presence source) live in the database; the file is only a fallback. */
const withOwnerOffice = async (base: ReturnType<typeof loadStudioSettings>) => {
  try {
    const jar = await cookies();
    const fromCookie = jar.get("office_owner")?.value?.trim() ?? "";
    const owner = fromCookie ? decodeURIComponent(fromCookie) : officeOwnerEmail();
    if (isOfficeDbConfigured() && owner) {
      const row = await readOfficeSettings(owner);
      if (row) {
        const stored = normalizeStudioSettings(row.settings);
        const office = { ...base.office, ...stored.office };
        // The browser looks the preference up under its own gateway key, which can differ from the stored one.
        const keys = [base.gateway?.url, loadLocalGatewayDefaults()?.url]
          .map((value) => (typeof value === "string" ? value.trim() : ""))
          .filter(Boolean);
        const first = Object.values(stored.office ?? {})[0];
        if (first) for (const key of keys) if (!office[key]) office[key] = first;
        return { ...base, office };
      }
    }
  } catch {
    // Keep the file settings.
  }
  return base;
};

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const settings = await withOwnerOffice(loadStudioSettings());
    const localGatewayDefaults = loadLocalGatewayDefaults();
    return NextResponse.json(
      {
        settings: sanitizeStudioSettings(settings),
        localGatewayDefaults: sanitizeStudioGatewaySettings(localGatewayDefaults),
        // gatewayPrivate and localGatewayDefaultsPrivate are intentionally omitted.
        // Upstream tokens must not cross the browser API boundary — the Studio proxy
        // (server/gateway-proxy.js) injects the server-side token into connect frames.
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to load studio settings.";
    console.error(message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function PUT(request: Request) {
  const __guard = requireStudioAuth(request);
  if (__guard) return __guard;
  try {
    const rawBody = await request.text();
    if (!rawBody.trim()) {
      return NextResponse.json({ error: "Invalid settings payload." }, { status: 400 });
    }
    const body = JSON.parse(rawBody) as unknown;
    if (!isPatch(body)) {
      return NextResponse.json({ error: "Invalid settings payload." }, { status: 400 });
    }
    const settings = applyStudioSettingsPatch(body);
    return NextResponse.json(
      {
        settings: sanitizeStudioSettings(settings),
        localGatewayDefaults: sanitizeStudioGatewaySettings(loadLocalGatewayDefaults()),
        // gatewayPrivate intentionally omitted — see GET handler comment.
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to save studio settings.";
    console.error(message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
