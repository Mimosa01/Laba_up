const TEACHER = process.env.TEACHER_URL || "http://nick2zip.ydns.eu:8888";

module.exports = async (req, res) => {
  try {
    const r = await fetch(TEACHER + "/api/dolgi/test");
    res.status(200).json({ reachable: true, status: r.status });
  } catch (e) {
    res.status(502).json({ reachable: false, error: String(e.cause || e) });
  }
};