/**
 * جسر المكتب مع المحرك.
 *
 * المكتب هو اللي بيسحب الأوامر من المحرك وينفذها بنفسه على قاعدته، وبعدين يكتب
 * النتيجة — فمفيش أي سر مشترك بين الاتنين. طلب واحد معلّق في المرة، والنتيجة
 * بتتبعت قبل ما يبدأ طلب جديد.
 */
const ENGINE = (process.env.ENGINE_URL || "https://technolobia-engine.2ldolar7.workers.dev").replace(/\/+$/, "");
const WAIT_SECONDS = 25;
// مفتاح المنسق: بيتحط في كل طلب للمحرك، وقيمته من البيئة بس.
const COORD_KEY = String(process.env.OFFICE_COORD_KEY || "").trim();
const engineHeaders = (extra) => ({ ...(extra || {}), ...(COORD_KEY ? { "x-coord-key": COORD_KEY } : {}) }));

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const start = ({ localBase, token }) => {
  if (!token) return () => undefined;
  let stopped = false;

  const run = async () => {
    while (!stopped) {
      let handled = false;
      try {
        const res = await fetch(`${ENGINE}/v1/office/commands?wait=${WAIT_SECONDS}`, {
          signal: AbortSignal.timeout((WAIT_SECONDS + 10) * 1000),
          cache: "no-store",
          headers: engineHeaders(),
        });
        if (res.ok) {
          const data = await res.json();
          const list = Array.isArray(data && data.commands)
            ? data.commands
            : data && data.command
              ? [data.command]
              : data && data.id
                ? [data]
                : [];
          for (const command of list) {
            if (!command || !command.id) continue;
            handled = true;
            let outcome = { ok: false, error: "exec_failed" };
            try {
              const exec = await fetch(`${localBase}/api/office/exec-command`, {
                method: "POST",
                headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
                body: JSON.stringify(command),
              });
              outcome = await exec.json();
            } catch (error) {
              outcome = { ok: false, error: String(error && error.message ? error.message : error).slice(0, 120) };
            }
            try {
              await fetch(`${ENGINE}/v1/office/command-result`, {
                method: "POST",
                headers: engineHeaders({ "content-type": "application/json" }),
                body: JSON.stringify({
                  id: command.id,
                  ok: Boolean(outcome.ok),
                  result: outcome.result || "",
                  error: outcome.error || "",
                }),
              });
            } catch (error) {
              console.warn(`[office-bridge] result post failed: ${String(error).slice(0, 80)}`);
            }
          }
        }
      } catch (error) {
        if (!stopped) console.warn(`[office-bridge] poll failed: ${String(error).slice(0, 80)}`);
      }
      if (!handled) await sleep(1500);
    }
  };

  void run();

  // دفع اللقطة كل ٦٠ ثانية من السيرفر نفسه، مش من الشاشة، عشان يشتغل حتى
  // لو محدش فاتح مركز التحكم.
  const push = async () => {
    try {
      await fetch(`${localBase}/api/office/engine-sync`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}` },
      });
    } catch (error) {
      console.warn(`[office-bridge] snapshot push failed: ${String(error).slice(0, 80)}`);
    }
  };
  void push();
  const pushTimer = setInterval(() => {
    if (!stopped) void push();
  }, 60000);

  return () => {
    stopped = true;
    clearInterval(pushTimer);
  };
};

module.exports = { start };
