import { scrypt, timingSafeEqual } from "node:crypto";
import { Pool } from "pg";

/**
 * PostgreSQL adapter for the isolated office work source.
 *
 * Two separate principals, never one: the reader can only select the
 * restricted snapshot view, the reviewer can only execute the scoped review
 * function. A missing or malformed URL fails closed instead of falling back to
 * a legacy shared source.
 */

type Slot = "read" | "review";

const pools = new Map<Slot, Pool | null>();

const envUrl = (slot: Slot): string | null => {
  const raw = (slot === "read" ? process.env.OFFICE_WORK_DB_URL : process.env.OFFICE_WORK_REVIEW_DB_URL)?.trim();
  return raw ? raw : null;
};

const validate = (raw: string): string | null => {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "postgres:" && url.protocol !== "postgresql:") return null;
  const host = url.hostname.toLowerCase();
  if (!host || host === "localhost" || host === "[::1]" || host.startsWith("127.")) return null;
  if (!url.username || !url.password) return null;
  if (url.hash) return null;
  return raw;
};

const getPool = (slot: Slot): Pool | null => {
  if (pools.has(slot)) return pools.get(slot) ?? null;
  let created: Pool | null = null;
  const raw = envUrl(slot);
  const url = raw ? validate(raw) : null;
  if (url) {
    created = new Pool({
      connectionString: url,
      max: 2,
      connectionTimeoutMillis: 4000,
      idleTimeoutMillis: 30000,
      statement_timeout: 5000,
      application_name: slot === "read" ? "hq-office-read" : "hq-office-review",
      ssl: { rejectUnauthorized: true },
    });
    // A pool that loses its backend must not take the page down silently.
    created.on("error", () => undefined);
  }
  pools.set(slot, created);
  return created;
};

export const isReadConfigured = (): boolean => !!envUrl("read");
export const isReviewConfigured = (): boolean => !!envUrl("review");

/** One consistent snapshot row from the restricted view, or null when unavailable. */
export const readWorkSnapshot = async (): Promise<unknown | null> => {
  const pool = getPool("read");
  if (!pool) return null;
  const result = await pool.query<{ snapshot: unknown }>("SELECT snapshot FROM office_work.read_snapshot");
  return result.rows[0]?.snapshot ?? null;
};

export type ReviewRequest = {
  id: string;
  task_id: string;
  attempt: number;
  result_id: string;
  decision: "approve" | "reject";
  idempotency_key: string;
};

export type ReviewOutcome =
  | { status: "ok"; result_id: string; decision: "approved" | "rejected" }
  | { status: "conflict" }
  | { status: "unavailable" };

/**
 * Records one review through the scoped function. `actor` is bound by the
 * caller from a verified session, never from the request body.
 */
export const submitReview = async (input: ReviewRequest, actor: string): Promise<ReviewOutcome> => {
  const pool = getPool("review");
  if (!pool || !actor) return { status: "unavailable" };
  const decision = input.decision === "approve" ? "approved" : "rejected";
  try {
    const result = await pool.query<{ outcome: { result_id?: string; decision?: string } | null }>(
      "SELECT office_work.review($1::text,$2::text,$3::integer,$4::text,$5::text,$6::text,$7::text) AS outcome",
      [input.id, input.task_id, input.attempt, input.result_id, decision, input.idempotency_key, actor],
    );
    const outcome = result.rows[0]?.outcome;
    if (!outcome || outcome.result_id !== input.result_id || outcome.decision !== decision) {
      return { status: "unavailable" };
    }
    return { status: "ok", result_id: input.result_id, decision };
  } catch (error) {
    const code = (error as { code?: string }).code;
    // The function raises P0001 for a stale target or a reused key.
    if (code === "P0001") return { status: "conflict" };
    return { status: "unavailable" };
  }
};

export type DirectoryReviewer = { id: string; email: string; display_name: string; role: string; password_hash: string };

/** Sign-in lookup. The reader role can only see the reviewer directory view. */
export const readReviewerByEmail = async (email: string): Promise<DirectoryReviewer | null> => {
  const pool = getPool("read");
  if (!pool) return null;
  const result = await pool.query<DirectoryReviewer>(
    "SELECT id, email, display_name, role, password_hash FROM office_work.reviewer_directory WHERE email = lower($1) AND active",
    [email],
  );
  return result.rows[0] ?? null;
};

/** scrypt$N$r$p$salt$hash — parameters travel with the hash. */
export const verifyPassword = async (password: string, stored: string): Promise<boolean> => {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [, nRaw, rRaw, pRaw, saltHex, hashHex] = parts;
  const N = Number(nRaw), r = Number(rRaw), p = Number(pRaw);
  if (![N, r, p].every((v) => Number.isSafeInteger(v) && v > 0) || N > 1 << 20 || r > 32 || p > 16) return false;
  const salt = Buffer.from(saltHex, "hex");
  const expected = Buffer.from(hashHex, "hex");
  if (!salt.length || expected.length < 16) return false;
  const derived = await new Promise<Buffer | null>((resolve) => {
    scrypt(password, salt, expected.length, { N, r, p, maxmem: 128 * N * r + 64 * 1024 * 1024 }, (error, key) => {
      resolve(error ? null : key);
    });
  });
  if (!derived || derived.length !== expected.length) return false;
  return timingSafeEqual(derived, expected);
};
