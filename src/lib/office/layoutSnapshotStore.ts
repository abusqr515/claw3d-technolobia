import fs from "node:fs";
import path from "node:path";
import { resolveStateDir } from "@/lib/clawdbot/paths";
import {
  isOfficeDbConfigured,
  officeDbBaseUrl,
  officeDbKey,
  officeOwnerEmail,
} from "@/lib/server/office-db";
import { normalizeOfficeLayoutSnapshot } from "@/lib/office/layoutSnapshot";
import type { OfficeLayoutSnapshot } from "@/lib/office/layoutSnapshot";

type LayoutSnapshotStore = {
  schemaVersion: 1;
  snapshots: Record<string, OfficeLayoutSnapshot>;
};

const STORE_DIR = "claw3d";
const STORE_FILE = "retro-office-layouts.json";

const ensureDirectory = (dirPath: string) => {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
};

const resolveStorePath = () => {
  const stateDir = resolveStateDir();
  const dir = path.join(stateDir, STORE_DIR);
  ensureDirectory(dir);
  return path.join(dir, STORE_FILE);
};

const defaultStore = (): LayoutSnapshotStore => ({
  schemaVersion: 1,
  snapshots: {},
});

const readStore = (): LayoutSnapshotStore => {
  const storePath = resolveStorePath();
  if (!fs.existsSync(storePath)) {
    return defaultStore();
  }
  try {
    const raw = fs.readFileSync(storePath, "utf8");
    const parsed = JSON.parse(raw) as LayoutSnapshotStore;
    if (
      !parsed ||
      parsed.schemaVersion !== 1 ||
      !parsed.snapshots ||
      typeof parsed.snapshots !== "object"
    ) {
      return defaultStore();
    }
    return parsed;
  } catch {
    return defaultStore();
  }
};

const writeStore = (store: LayoutSnapshotStore) => {
  fs.writeFileSync(resolveStorePath(), JSON.stringify(store, null, 2), "utf8");
};

const normalizeGatewayKey = (gatewayUrl: string) => gatewayUrl.trim();

export const loadOfficeLayoutSnapshot = (gatewayUrl: string) => {
  const key = normalizeGatewayKey(gatewayUrl);
  if (!key) return null;
  const store = readStore();
  return store.snapshots[key] ?? null;
};

export const saveOfficeLayoutSnapshot = (snapshot: OfficeLayoutSnapshot) => {
  const key = normalizeGatewayKey(snapshot.gatewayUrl);
  if (!key) {
    throw new Error("Gateway URL is required to save office layout snapshot.");
  }
  const store = readStore();
  store.snapshots[key] = snapshot;
  writeStore(store);
  return snapshot;
};

// ---------------------------------------------------------------------------
// Database store: office.office_layouts, one row per (user_email, floor_id).
// The file store above stays as the fallback when the office database is not
// configured, so a local dev box keeps working.
// ---------------------------------------------------------------------------

const layoutHeaders = (extra: Record<string, string> = {}) => ({
  apikey: officeDbKey(),
  Authorization: `Bearer ${officeDbKey()}`,
  "Accept-Profile": "office",
  "Content-Profile": "office",
  "Content-Type": "application/json",
  ...extra,
});

const normalizeFloorKey = (floorId: string) => floorId.trim() || "default";

export const loadOfficeLayoutSnapshotForFloor = async (
  floorId: string,
): Promise<OfficeLayoutSnapshot | null> => {
  const floor = normalizeFloorKey(floorId);
  const email = officeOwnerEmail();
  if (!isOfficeDbConfigured() || !email) {
    return loadOfficeLayoutSnapshot(floor);
  }
  const url =
    `${officeDbBaseUrl()}/rest/v1/office_layouts` +
    `?select=layout,version&user_email=eq.${encodeURIComponent(email)}` +
    `&floor_id=eq.${encodeURIComponent(floor)}`;
  const res = await fetch(url, { headers: layoutHeaders(), cache: "no-store" });
  if (!res.ok) {
    throw new Error(`load office layout failed with status ${res.status}`);
  }
  const rows = (await res.json()) as { layout?: unknown }[];
  if (!Array.isArray(rows) || rows.length === 0) return null;
  return normalizeOfficeLayoutSnapshot(rows[0].layout, "");
};

export const saveOfficeLayoutSnapshotForFloor = async (
  floorId: string,
  snapshot: OfficeLayoutSnapshot,
): Promise<OfficeLayoutSnapshot> => {
  const floor = normalizeFloorKey(floorId);
  const email = officeOwnerEmail();
  if (!isOfficeDbConfigured() || !email) {
    return saveOfficeLayoutSnapshot(snapshot);
  }
  const existingUrl =
    `${officeDbBaseUrl()}/rest/v1/office_layouts` +
    `?select=version&user_email=eq.${encodeURIComponent(email)}` +
    `&floor_id=eq.${encodeURIComponent(floor)}`;
  const existingRes = await fetch(existingUrl, { headers: layoutHeaders(), cache: "no-store" });
  if (!existingRes.ok) {
    throw new Error(`read office layout version failed with status ${existingRes.status}`);
  }
  const existing = (await existingRes.json()) as { version?: number }[];
  const currentVersion =
    Array.isArray(existing) && existing.length > 0 && typeof existing[0].version === "number"
      ? existing[0].version
      : 0;
  const row = {
    user_email: email,
    floor_id: floor,
    layout: snapshot,
    version: currentVersion + 1,
    updated_at: new Date().toISOString(),
  };
  const writeUrl =
    `${officeDbBaseUrl()}/rest/v1/office_layouts` +
    (currentVersion > 0 ? `?user_email=eq.${encodeURIComponent(email)}&floor_id=eq.${encodeURIComponent(floor)}` : "");
  const res = await fetch(writeUrl, {
    method: currentVersion > 0 ? "PATCH" : "POST",
    headers: layoutHeaders({ Prefer: "return=representation" }),
    body: JSON.stringify(row),
  });
  if (!res.ok) {
    throw new Error(`save office layout failed with status ${res.status}`);
  }
  return snapshot;
};
