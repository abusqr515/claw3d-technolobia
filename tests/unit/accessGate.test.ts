// @vitest-environment node

import { describe, expect, it } from "vitest";

describe("createAccessGate", () => {
  it("allows when token is unset", async () => {
    const { createAccessGate } = await import("../../server/access-gate");
    const gate = createAccessGate({ token: "" });
    expect(gate.allowUpgrade({ headers: {} })).toBe(true);
  });

  it("rejects /api requests without cookie when enabled", async () => {
    const { createAccessGate } = await import("../../server/access-gate");
    const gate = createAccessGate({ token: "abc" });

    let statusCode = 0;
    let ended = false;
    const res = {
      setHeader: () => {},
      end: () => {
        ended = true;
      },
      get statusCode() {
        return statusCode;
      },
      set statusCode(value: number) {
        statusCode = value;
      },
    };

    const handled = gate.handleHttp(
      { url: "/api/studio", headers: { host: "example.test" } },
      res
    );

    expect(handled).toBe(true);
    expect(statusCode).toBe(401);
    expect(ended).toBe(true);
  });

  it("allows upgrades when cookie matches", async () => {
    const { createAccessGate } = await import("../../server/access-gate");
    const gate = createAccessGate({ token: "abc" });
    expect(
      gate.allowUpgrade({ headers: { cookie: "studio_access=abc" } })
    ).toBe(true);
  });

  it("returns 429 after repeated failed attempts", async () => {
    const { createAccessGate } = await import("../../server/access-gate");
    const gate = createAccessGate({ token: "abc" });

    const createResponse = () => {
      let statusCode = 0;
      let body = "";
      return {
        setHeader: () => {},
        end: (value?: string) => {
          body = value ?? "";
        },
        get statusCode() {
          return statusCode;
        },
        set statusCode(value: number) {
          statusCode = value;
        },
        get body() {
          return body;
        },
      };
    };

    for (let index = 0; index < 9; index++) {
      const res = createResponse();
      gate.handleHttp(
        { url: "/api/studio", headers: {}, socket: { remoteAddress: "127.0.0.1" } },
        res
      );
      expect(res.statusCode).toBe(401);
    }

    const limited = createResponse();
    gate.handleHttp(
      { url: "/api/studio", headers: {}, socket: { remoteAddress: "127.0.0.1" } },
      limited
    );

    expect(limited.statusCode).toBe(429);
    expect(limited.body).toContain("Too many failed studio access attempts");
  });

  it("recovers immediately when a valid cookie is sent after throttling", async () => {
    const { createAccessGate } = await import("../../server/access-gate");
    const gate = createAccessGate({ token: "abc" });

    const createResponse = () => {
      let statusCode = 0;
      let body = "";
      return {
        setHeader: () => {},
        end: (value?: string) => {
          body = value ?? "";
        },
        get statusCode() {
          return statusCode;
        },
        set statusCode(value: number) {
          statusCode = value;
        },
        get body() {
          return body;
        },
      };
    };

    for (let index = 0; index < 10; index++) {
      const res = createResponse();
      gate.handleHttp(
        { url: "/api/studio", headers: {}, socket: { remoteAddress: "127.0.0.1" } },
        res
      );
    }

    expect(
      gate.allowUpgrade({
        headers: { cookie: "studio_access=abc" },
        socket: { remoteAddress: "127.0.0.1" },
      })
    ).toBe(true);

    const recovered = createResponse();
    gate.handleHttp(
      {
        url: "/api/studio",
        headers: { cookie: "studio_access=abc" },
        socket: { remoteAddress: "127.0.0.1" },
      },
      recovered
    );

    expect(recovered.statusCode).toBe(0);

    const afterReset = createResponse();
    gate.handleHttp(
      { url: "/api/studio", headers: {}, socket: { remoteAddress: "127.0.0.1" } },
      afterReset
    );

    expect(afterReset.statusCode).toBe(401);
    expect(afterReset.body).toContain("Studio access token required");
  });
});

describe("owner sign-in by link", () => {
  const makeRes = () => {
    let statusCode = 0;
    const headers: Record<string, unknown> = {};
    let body: string | null = null;
    const res = {
      setHeader: (name: string, value: unknown) => {
        headers[String(name).toLowerCase()] = value;
      },
      end: (chunk?: string) => {
        if (typeof chunk === "string") body = chunk;
      },
      get statusCode() {
        return statusCode;
      },
      set statusCode(value: number) {
        statusCode = value;
      },
    };
    return {
      res,
      headers,
      get statusCode() {
        return statusCode;
      },
      get body() {
        return body;
      },
    };
  };

  const mint = async (gate: any) => {
    const out = makeRes();
    await gate.handleHttp(
      { url: "/api/owner-link", method: "POST", headers: { host: "example.test", cookie: "studio_access=abc" } },
      out.res
    );
    return JSON.parse(String(out.body)).url as string;
  };

  it("mints a link only for an owner session", async () => {
    const { createAccessGate } = await import("../../server/access-gate");
    const gate = createAccessGate({ token: "abc" });
    const out = makeRes();
    const handled = await gate.handleHttp(
      { url: "/api/owner-link", method: "POST", headers: { host: "example.test" } },
      out.res
    );
    expect(handled).toBe(true);
    expect(out.statusCode).toBe(401);
  });

  it("allows a few preview fetches before the link stops working", async () => {
    const { createAccessGate } = await import("../../server/access-gate");
    const gate = createAccessGate({ token: "abc" });
    const url = await mint(gate);
    const path = url.replace("https://example.test", "");
    const codes: number[] = [];
    const locations: unknown[] = [];
    for (let i = 0; i < 6; i++) {
      const out = makeRes();
      await gate.handleHttp({ url: path, method: "GET", headers: { host: "example.test" } }, out.res);
      codes.push(out.statusCode);
      locations.push(out.headers["location"]);
    }
    expect(locations.slice(0, 5)).toEqual(["/office", "/office", "/office", "/office", "/office"]);
    expect(locations[5]).toBe("/login");
  });

  it("signs the owner in once and sends the second visit to the login page", async () => {
    const { createAccessGate } = await import("../../server/access-gate");
    const gate = createAccessGate({ token: "abc" });
    const url = await mint(gate);
    const path = url.replace("https://example.test", "");

    const first = makeRes();
    await gate.handleHttp({ url: path, method: "GET", headers: { host: "example.test" } }, first.res);
    expect(first.statusCode).toBe(302);
    expect(first.headers["location"]).toBe("/office");
    const cookies = String(first.headers["set-cookie"]);
    expect(cookies).toContain("studio_access=abc");

    const second = makeRes();
    await gate.handleHttp({ url: path, method: "GET", headers: { host: "example.test" } }, second.res);
    expect(second.statusCode).toBe(302);
  });

  it("rejects a tampered or expired link with the login page", async () => {
    const { createAccessGate } = await import("../../server/access-gate");
    const gate = createAccessGate({ token: "abc" });
    const url = await mint(gate);
    const path = url.replace("https://example.test", "");
    const tampered = path.slice(0, -1) + (path.endsWith("A") ? "B" : "A");

    const bad = makeRes();
    gate.handleHttp({ url: tampered, method: "GET", headers: { host: "example.test" } }, bad.res);
    expect(bad.statusCode).toBe(302);
    expect(bad.headers["location"]).toBe("/login");

    const expiredExp = Math.floor(Date.now() / 1000) - 10;
    const crypto = await import("node:crypto");
    const key = crypto.createHmac("sha256", "abc").update("owner-link:v1").digest();
    const sig = crypto.createHmac("sha256", key).update(String(expiredExp)).digest("base64url");
    const old = makeRes();
    await gate.handleHttp(
      { url: `/api/owner-link?t=${expiredExp}.${sig}`, method: "GET", headers: { host: "example.test" } },
      old.res
    );
    expect(old.statusCode).toBe(302);
    expect(old.headers["location"]).toBe("/login");
  });
});
