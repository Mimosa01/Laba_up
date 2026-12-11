const TEACHER = (process.env.TEACHER_URL || "http://nick2zip.ydns.eu:8888").replace(/\/$/, "");

// Поля, в которых может лежать текст замечания (подберём точно, когда увидим настоящий ответ)
function parseFeedback(data) {
  const src = data && data.zamechanie;
  if (!src || typeof src !== "object") return [];
  return Object.values(src)
    .map((v) => {
      const t = Date.parse(v && v.date_prov);
      return {
        n: Number(v && v.numberlabs) || null,
        name: String((v && v.name) || ""),
        text: String((v && v.context) || "").trim(),
        date: isNaN(t) ? null : new Date(t).toISOString(),
      };
    })
    .filter((x) => x.text);
}

module.exports = async (req, res) => {
  if (req.method !== "GET") return res.status(405).json({ error: "method_not_allowed" });

  const shifr = String(req.query.shifr || "").trim();
  if (!shifr || shifr.length > 40) return res.status(400).json({ error: "bad_shifr" });

  const enc = encodeURIComponent(shifr);
  const get = (p) => fetch(`${TEACHER}${p}/${enc}`, { signal: AbortSignal.timeout(10000) });

  // Обе ручки опрашиваются одновременно
  const [dRes, bRes] = await Promise.allSettled([get("/api/dolgi"), get("/api/brack")]);

  // Без списка долгов страница бессмысленна, поэтому его ошибки считаются ошибками
  if (dRes.status === "rejected") {
    const timeout = dRes.reason && dRes.reason.name === "TimeoutError";
    return res.status(timeout ? 504 : 502).json({ error: timeout ? "timeout" : "unreachable" });
  }
  const r = dRes.value;
  if (r.status === 404) return res.status(404).json({ error: "not_found" });
  if (!r.ok) return res.status(502).json({ error: "teacher_error", status: r.status });

  let data;
  try {
    data = await r.json();
  } catch (e) {
    return res.status(502).json({ error: "bad_response" });
  }

  // А вот сбой обратной связи не должен ломать список долгов
  let remarks = [];
  let feedbackOk = false;
  if (bRes.status === "fulfilled" && bRes.value.ok) {
    try {
      remarks = parseFeedback(await bRes.value.json());
      feedbackOk = true;
    } catch (e) {}
  }

  const byLab = {};
  remarks.forEach(({ text, date, name }) => {
    (byLab[name] = byLab[name] || []).push({ text, date });
  });

  const debts = Object.values(data.dolgi || {})
    .map((d) => ({ n: Number(d.numberlabs), name: d.name, remarks: byLab[d.name] || [] }))
    .sort((a, b) => a.n - b.n);

  // Замечания к лабам, которых нет в долгах. Пока на странице не показываются, но видны в ответе
  const known = new Set(debts.map((d) => d.n));
  const extra = remarks.filter((x) => !known.has(x.n));

  res.setHeader("Cache-Control", "no-store");
  return res.status(200).json({ shifr: data.shifr || shifr, debts, feedbackOk, extra });
};