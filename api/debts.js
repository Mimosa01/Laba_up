const TEACHER = (process.env.TEACHER_URL || "http://nick2zip.ydns.eu:8888").replace(/\/$/, "");

module.exports = async (req, res) => {
  if (req.method !== "GET") return res.status(405).json({ error: "method_not_allowed" });

  const shifr = String(req.query.shifr || "").trim();
  if (!shifr || shifr.length > 40) return res.status(400).json({ error: "bad_shifr" });

  try {
    // encodeURIComponent кодирует кириллицу и символы вроде "/", так что шифр не может изменить путь запроса
    const r = await fetch(`${TEACHER}/api/dolgi/${encodeURIComponent(shifr)}`, {
      signal: AbortSignal.timeout(10000),
    });
    if (r.status === 404) return res.status(404).json({ error: "not_found" });
    if (!r.ok) return res.status(502).json({ error: "teacher_error", status: r.status });

    const data = await r.json();
    const debts = Object.values(data.dolgi || {})
      .map((d) => ({ n: d.numberlabs, name: d.name }))
      .sort((a, b) => a.n - b.n);

    res.setHeader("Cache-Control", "no-store");
    return res.status(200).json({ shifr: data.shifr || shifr, debts });
  } catch (e) {
    const timeout = e && e.name === "TimeoutError";
    return res.status(timeout ? 504 : 502).json({ error: timeout ? "timeout" : "unreachable" });
  }
};