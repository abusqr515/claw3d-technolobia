import { NextResponse } from "next/server";
import { cookies } from "next/headers";

import { requireStudioAuth } from "@/lib/server/studio-guard";
import { loadStudioSettings, saveStudioSettings } from "@/lib/studio/settings-store";
import { normalizeStudioSettings, sanitizeStudioSettings } from "@/lib/studio/settings";
import { validateSettingsShape } from "@/lib/server/settings-validation";
import {
  isOfficeDbConfigured,
  logOfficeWrite,
  officeOwnerEmail,
  readOfficeSettings,
  writeOfficeSettings,
} from "@/lib/server/office-db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/** The owner identity comes from the login cookie, never from a query string or a body field. */
const resolveSessionOwner = async (): Promise<string> => {
  const jar = await cookies();
  const fromCookie = jar.get("office_owner")?.value?.trim() ?? "";
  if (fromCookie) return decodeURIComponent(fromCookie);
  return "";
};

export async function GET(request: Request) {
  const guard = requireStudioAuth(request);
  if (guard) return guard;
  const owner = await resolveSessionOwner();
  const dbReady = isOfficeDbConfigured() && Boolean(owner);

  if (!dbReady) {
    const reason = !isOfficeDbConfigured()
      ? "office_database_not_configured"
      : "owner_identity_missing";
    return NextResponse.json(
      { source: "file", version: null, settings: sanitizeStudioSettings(loadStudioSettings()), warning: reason },
      { headers: NO_STORE },
    );
  }

  try {
    const row = await readOfficeSettings(owner);
    if (!row) {
      return NextResponse.json(
        { source: "database", version: 0, settings: sanitizeStudioSettings(loadStudioSettings()), saved: false },
        { headers: NO_STORE },
      );
    }
    return NextResponse.json(
      { source: "database", version: row.version, settings: sanitizeStudioSettings(normalizeStudioSettings(row.settings)), saved: true },
      { headers: NO_STORE },
    );
  } catch (error) {
    const status = typeof (error as { status?: unknown })?.status === "number" ? (error as { status: number }).status : 0;
    const detail = typeof (error as { detail?: unknown })?.detail === "string" ? (error as { detail: string }).detail : "";
    console.warn(`[office-settings] falling back to file: status=${status} detail=${detail}`);
    return NextResponse.json(
      {
        source: "file",
        version: null,
        settings: sanitizeStudioSettings(loadStudioSettings()),
        warning: `read_failed:${status}`,
        detail,
      },
      { headers: NO_STORE },
    );
  }
}

export async function PUT(request: Request) {
  const guard = requireStudioAuth(request);
  if (guard) return guard;

  const owner = await resolveSessionOwner();
  if (!owner) {
    return NextResponse.json(
      { error: "owner_identity_missing", source: "file" },
      { status: 401, headers: NO_STORE },
    );
  }
  if (!isOfficeDbConfigured()) {
    return NextResponse.json(
      { error: "office_database_not_configured", source: "file" },
      { status: 503, headers: NO_STORE },
    );
  }

  let body: { settings?: unknown; expected_version?: unknown };
  try {
    body = (await request.json()) as { settings?: unknown; expected_version?: unknown };
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400, headers: NO_STORE });
  }
  const expectedVersion = Number(body.expected_version);
  if (!Number.isInteger(expectedVersion) || expectedVersion < 0) {
    return NextResponse.json({ error: "expected_version_required" }, { status: 400, headers: NO_STORE });
  }
  if (!body.settings || typeof body.settings !== "object") {
    return NextResponse.json({ error: "settings_required" }, { status: 400, headers: NO_STORE });
  }

  // Reject anything normalization would drop, instead of saving and reporting success.
  const shape = validateSettingsShape(body.settings);
  if (!shape.ok) {
    return NextResponse.json(
      { error: "unknown_field", fields: shape.fields, expected: shape.expected },
      { status: 400, headers: NO_STORE },
    );
  }

  const settings = normalizeStudioSettings(body.settings as never) as unknown as Record<string, unknown>;

  const first = await writeOfficeSettings({ userEmail: owner, settings, expectedVersion });
  if (!first.ok) {
    return NextResponse.json(
      { error: "version_mismatch", current_version: first.currentVersion },
      { status: 409, headers: NO_STORE },
    );
  }

  saveStudioSettings(settings as never);
  const logged = await logOfficeWrite({
    agentCode: "office-web",
    step: "settings_write",
    message: "owner settings saved",
    meta: { user_email: owner, version: first.version },
  });

  return NextResponse.json(
    { source: "database", version: first.version, logged },
    { headers: NO_STORE },
  );
}
