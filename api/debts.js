const TEACHER = (process.env.TEACHER_URL || "http://nick2zip.ydns.eu:8888").replace(/\/$/, "");

// Поля, в которых может лежать текст замечания (подберём точно, когда увидим настоящий ответ)
const TEXT_KEYS = ["text", "comment", "remark", "zamechanie", "message", "opisanie", "description", "name"];

// Превращает одну запись обратной связи в список { n: номер лабы, text: текст }
function parseEntry(key, v) {
  if (v == null) return [];
  if (Array.isArray(v)) return v.flatMap((x) => parseEntry(key, x));
  if (typeof v === "string") return v.trim() ? [{ n: Number(key) || null, text: v.trim() }] : [];
  if (typeof v === "object") {
    const n = Number(v.numberlabs ?? v.lab ?? v.n ?? key) || null;
    let text = TEXT_KEYS.map((k) => v[k]).find((x) => typeof x === "string" && x.trim());
    if (!text) {
      text = Object.entries(v)
        .filter(([k, x]) => k !== "numberlabs" && typeof x === "string")
        .map(([, x]) => x)
        .join(" ");
    }
    text = (text || "").trim();
    return text ? [{ n, text }] : [];
  }
  return [];
}

function parseFeedback(data) {
  const src = data && data.zamechanie;
  if (!src || typeof src !== "object") return [];
  return Object.entries(src).flatMap(([k, v]) => parseEntry(k, v));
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
  remarks.forEach(({ n, text }) => {
    (byLab[n] = byLab[n] || []).push(text);
  });

  const debts = Object.values(data.dolgi || {})
    .map((d) => ({ n: d.numberlabs, name: d.name, remarks: byLab[d.numberlabs] || [] }))
    .sort((a, b) => a.n - b.n);

  // Замечания к лабам, которых нет в долгах. Пока на странице не показываются, но видны в ответе
  const known = new Set(debts.map((d) => d.n));
  const extra = remarks.filter((x) => !known.has(x.n));

  res.setHeader("Cache-Control", "no-store");
  return res.status(200).json({ shifr: data.shifr || shifr, debts, feedbackOk, extra });
};