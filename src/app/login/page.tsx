"use client";

import { useState } from "react";

export default function LoginPage() {
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const response = await fetch("/api/access", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code: code.trim() }),
      });
      if (response.ok) {
        window.location.replace("/office");
        return;
      }
      setError(response.status === 401 ? "الكود غير صحيح. جرّب تاني." : "حصلت مشكلة. جرّب تاني.");
    } catch {
      setError("النت قطع. جرّب تاني.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main dir="rtl" className="flex min-h-screen items-center justify-center bg-neutral-950 px-6">
      <form onSubmit={submit} className="w-full max-w-sm rounded-2xl border border-neutral-800 bg-neutral-900 p-8">
        <h1 className="text-xl font-semibold text-neutral-100">مقر تكنولوبيا</h1>
        <p className="mt-2 text-sm text-neutral-400">دخول المالك فقط. اكتب كود الدخول.</p>
        <input
          value={code}
          onChange={(event) => setCode(event.target.value)}
          placeholder="كود الدخول"
          autoComplete="one-time-code"
          className="mt-6 w-full rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 text-neutral-100 outline-none focus:border-neutral-500"
        />
        {error ? <p className="mt-3 text-sm text-red-400">{error}</p> : null}
        <button
          type="submit"
          disabled={busy || !code.trim()}
          className="mt-6 w-full rounded-lg bg-neutral-100 px-3 py-2 font-medium text-neutral-900 disabled:opacity-50"
        >
          {busy ? "بيتحقق..." : "دخول"}
        </button>
      </form>
    </main>
  );
}
