/**
 * Minimal Supabase Realtime client for the office screen.
 *
 * Written by hand against the Realtime protocol (vsn 1.0.0) so the app does not
 * take the supabase-js dependency: one WebSocket, one channel join, and the
 * Postgres change feed for the tables we care about.
 *
 * NOTE: this speaks the wire protocol directly, so it is pinned to vsn 1.0.0.
 * If Supabase changes the Realtime protocol version, this file needs updating —
 * the symptom is a channel that never reaches "subscribed" or a feed that stays
 * silent while the table is changing.
 *
 * The screen must never claim to be live while it is not receiving anything, so
 * the client publishes a state: connecting -> subscribed -> stale (nothing
 * arrived for STALE_AFTER_MS) -> error, and reconnects on its own.
 */
import { OFFICE_SUPABASE_PUBLISHABLE_KEY, OFFICE_SUPABASE_URL } from "./supabase-public";

export type RealtimeState = "connecting" | "subscribed" | "stale" | "error";

export type OfficeChange = {
  type: "INSERT" | "UPDATE" | "DELETE";
  record: Record<string, unknown>;
  oldRecord: Record<string, unknown> | null;
};

type Handler = {
  onState?: (state: RealtimeState, detail?: string) => void;
  onChange?: (change: OfficeChange) => void;
};

const STALE_AFTER_MS = 30_000;
const HEARTBEAT_MS = 25_000;

const realtimeUrl = () => {
  const url = new URL(OFFICE_SUPABASE_URL);
  const scheme = url.protocol === "https:" ? "wss" : "ws";
  return `${scheme}://${url.host}/realtime/v1/websocket?apikey=${encodeURIComponent(
    OFFICE_SUPABASE_PUBLISHABLE_KEY,
  )}&vsn=1.0.0`;
};

export type OfficeRealtimeHandle = { close: () => void };

export const subscribeOfficeChanges = (
  tables: string[],
  handler: Handler,
): OfficeRealtimeHandle => {
  let socket: WebSocket | null = null;
  let closed = false;
  let ref = 0;
  let heartbeat: ReturnType<typeof setInterval> | null = null;
  let staleTimer: ReturnType<typeof setInterval> | null = null;
  let lastMessageAt = 0;
  let retry = 0;
  let state: RealtimeState = "connecting";

  const setState = (next: RealtimeState, detail?: string) => {
    state = next;
    handler.onState?.(next, detail);
  };

  const clearTimers = () => {
    if (heartbeat) clearInterval(heartbeat);
    if (staleTimer) clearInterval(staleTimer);
    heartbeat = null;
    staleTimer = null;
  };

  const nextRef = () => String(++ref);

  const open = () => {
    if (closed) return;
    setState("connecting");
    let ws: WebSocket;
    try {
      ws = new WebSocket(realtimeUrl());
    } catch (error) {
      setState("error", String(error));
      return;
    }
    socket = ws;

    ws.onopen = () => {
      retry = 0;
      ws.send(
        JSON.stringify({
          topic: "realtime:office",
          event: "phx_join",
          ref: nextRef(),
          payload: {
            config: {
              broadcast: {},
              presence: {},
              postgres_changes: tables.map((table) => ({ event: "*", schema: "public", table })),
            },
            access_token: OFFICE_SUPABASE_PUBLISHABLE_KEY,
          },
        }),
      );
      heartbeat = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ topic: "phoenix", event: "heartbeat", payload: {}, ref: nextRef() }));
        }
      }, HEARTBEAT_MS);
      lastMessageAt = Date.now();
      staleTimer = setInterval(() => {
        if (state === "subscribed" && Date.now() - lastMessageAt > STALE_AFTER_MS) {
          setState("stale");
        }
      }, 5_000);
    };

    ws.onmessage = (event) => {
      lastMessageAt = Date.now();
      if (state === "stale") setState("subscribed");
      let message: {
        event?: string;
        payload?: {
          status?: string;
          response?: unknown;
          data?: { type?: string; record?: Record<string, unknown>; old_record?: Record<string, unknown> };
        };
      };
      try {
        message = JSON.parse(String(event.data));
      } catch {
        return;
      }
      if (message.event === "phx_reply") {
        if (message.payload?.status === "ok") setState("subscribed");
        else setState("error", JSON.stringify(message.payload?.response ?? {}));
        return;
      }
      if (message.event === "postgres_changes") {
        const data = message.payload?.data;
        const type = data?.type;
        if (type !== "INSERT" && type !== "UPDATE" && type !== "DELETE") return;
        handler.onChange?.({
          type,
          record: data?.record ?? {},
          oldRecord: data?.old_record ?? null,
        });
      }
    };

    ws.onerror = () => setState("error", "websocket error");

    ws.onclose = () => {
      clearTimers();
      if (closed) return;
      setState("error", "closed");
      retry += 1;
      const wait = Math.min(30_000, 1_000 * 2 ** Math.min(retry, 5));
      setTimeout(open, wait);
    };
  };

  open();

  return {
    close: () => {
      closed = true;
      clearTimers();
      try {
        socket?.close();
      } catch {
        /* ignore */
      }
    },
  };
};
