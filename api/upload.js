const TEACHER = (process.env.TEACHER_URL || "http://nick2zip.ydns.eu:8888").replace(/\/$/, "");
const MAX = (Number(process.env.MAX_UPLOAD_MB) || 20) * 1024 * 1024;
const EXT = [".pdf", ".circ"];
const PREFIX = ["osnarch", "ustrfunc", "tsi", "araps", "seti", "arch", "test", "ib", "trpo", "uabd", "opbd"];

/* Единственное место, где формируется имя файла для сервера препода.
   Когда узнаем формат имени, меняем только эту функцию. */
function makeName({ name /*, shifr, lab */ }) {
  return name;
}

function checkName(name) {
  if (!name || name.length > 150 || /[\\/\x00-\x1f]/.test(name)) return "Недопустимое имя файла.";
  const n = name.toLowerCase();
  if (!EXT.some((e) => n.endsWith(e))) return "Нужен файл .pdf или .circ.";
  if (!PREFIX.some((p) => n.startsWith(p))) return "Имя файла должно начинаться с одного из префиксов: " + PREFIX.join(", ") + ".";
  return null;
}

async function readBody(req, max) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > max) throw new Error("TOO_LARGE");
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}

const fail = (res, code, message) => res.status(code).json({ ok: false, message });

module.exports = async (req, res) => {
  if (req.method !== "POST") return fail(res, 405, "Метод не поддерживается.");

  const name = String(req.query.name || "");
  const shifr = String(req.query.shifr || "").trim();
  const lab = String(req.query.lab || "");

  const bad = checkName(name);
  if (bad) return fail(res, 400, bad);

  if (Number(req.headers["content-length"] || 0) > MAX) return fail(res, 413, "Файл слишком большой.");

  let buf;
  try {
    buf = await readBody(req, MAX);
  } catch (e) {
    return fail(res, 413, "Файл слишком большой.");
  }
  if (!buf.length) return fail(res, 400, "Файл пустой.");

  const sentAs = makeName({ name, shifr, lab });
  const ext = sentAs.toLowerCase().endsWith(".pdf") ? "application/pdf" : "application/octet-stream";

  const fd = new FormData();
  fd.append("fileToUpload", new Blob([buf], { type: ext }), sentAs);
  fd.append("submit", "ОТПРАВИТЬ");

  try {
    const r = await fetch(`${TEACHER}/upload.php`, {
      method: "POST",
      body: fd,
      signal: AbortSignal.timeout(60000),
    });
    const text = await r.text();
    // Ответ препода попадает в логи Vercel. Шифр в логи не пишем.
    console.log("upload.php:", r.status, JSON.stringify(text.slice(0, 500)), "file:", sentAs);

    if (!r.ok) return fail(res, 502, "Сервер преподавателя отклонил файл.");
    return res.status(200).json({ ok: true, sentAs, teacherStatus: r.status, teacherReply: text.slice(0, 300) });
  } catch (e) {
    const timeout = e && e.name === "TimeoutError";
    return fail(res, timeout ? 504 : 502, timeout ? "Сервер преподавателя не ответил вовремя." : "Не удалось связаться с сервером преподавателя.");
  }
};