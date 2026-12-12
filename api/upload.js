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

const ENT = { "&nbsp;": " ", "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#039;": "'" };
const decode = (s) => s.replace(/&(?:nbsp|amp|lt|gt|quot|#039);/g, (m) => ENT[m]);

const SKIP = /\/tmp\/|sklad\d*files|Подключение к БАЗЕ|Получен временный файл/i;
const PROPS = { Title: "Название", Subject: "Тема", Author: "Автор", Pages: "Страниц", "Page size": "Формат страницы", "File size": "Размер файла" };

function parsePre(text) {
  if (/^Title:/m.test(text)) {
    const rows = [];
    text.split("\n").forEach((ln) => {
      const m = ln.match(/^([A-Za-z ]+?):\s*(.*)$/);
      if (m && PROPS[m[1]]) rows.push([PROPS[m[1]], m[2].trim() || "—"]);
    });
    return { t: "props", rows };
  }
  if (/^name\s+type/m.test(text)) {
    const rows = [];
    text.split("\n").forEach((ln) => {
      if (/^name\s|^-{3,}/.test(ln) || !ln.trim()) return;
      const name = ln.trim().split(/\s+/)[0].replace(/^[A-Z]{6}\+/, "");
      const e = ln.match(/\b(yes|no)\s+(yes|no)\s+(yes|no)\b/);
      rows.push([name, e ? e[1] === "yes" : null]);
    });
    return { t: "fonts", rows };
  }
  return { t: "line", s: "", x: text };
}

// Превращает HTML-ответ препода в список блоков для показа
function buildReport(html) {
  const out = [];
  const body = html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, "");
  body.split(/(<pre[\s\S]*?<\/pre>)/i).forEach((part) => {
    if (/^<pre/i.test(part)) {
      const text = decode(part.replace(/<[^>]+>/g, "")).trim();
      if (text) out.push(parsePre(text));
      return;
    }
    part.split(/(?=<(?:p|br|div)\b)/i).forEach((chunk) => {
      const text = decode(strip(chunk));
      if (!text || SKIP.test(text)) return;
      const red = /color\s*[=:]\s*["']?red/i.test(chunk);
      const green = /color\s*[=:]\s*["']?green/i.test(chunk);
      out.push({ t: "line", s: red ? "bad" : green ? "ok" : "", x: text });
    });
  });
  return out;
}

function strip(h) {
  return h.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
}

// Читает HTML-ответ препода и определяет, принят ли файл. Красные строки становятся причинами отказа
function judge(html) {
  const plain = strip(html);
  const reasons = html
    .split(/(?=<(?:p|br|pre|div)\b)/i)
    .filter((c) => /color\s*[=:]\s*["']?red/i.test(c))
    .map((c) => strip(c).replace(/Извините,?\s*Ваш файл не загружен\.?/i, "").trim())
    .filter((t) => t && !/уже забракован/i.test(t));
  if (/не\s+загружен/i.test(plain)) return { state: "rejected", reasons, plain };
  if (/загружен/i.test(plain)) return { state: "accepted", reasons, plain };
  return { state: "unknown", reasons, plain };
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
    const html = await r.text();
    if (!r.ok) return fail(res, 502, "Сервер преподавателя вернул ошибку (" + r.status + ").");

    const v = judge(html);
    const report = buildReport(html);
    if (v.state === "rejected") {
      return res.status(422).json({ ok: false, message: "Сервер отклонил файл.", reasons: v.reasons, report });
    }
    if (v.state === "unknown") {
      console.log("upload.php: непонятный ответ:", v.plain.slice(0, 1500));
      return res.status(200).json({ ok: false, message: "Не удалось понять ответ сервера. Файл мог не загрузиться.", report });
    }
    console.log("upload.php: принято", sentAs);
    return res.status(200).json({ ok: true, sentAs, report });
  } catch (e) {
    const timeout = e && e.name === "TimeoutError";
    return fail(res, timeout ? 504 : 502, timeout ? "Сервер преподавателя не ответил вовремя." : "Не удалось связаться с сервером преподавателя.");
  }
};