// Backseat: static site + WebSocket relay that pairs a car screen with a phone remote.
const http = require("http");
const fs = require("fs");
const path = require("path");
const { WebSocketServer } = require("ws");
const dns = require("dns").promises;
const net = require("net");
const portal = require("./portal");

// Fetch an IPTV playlist (M3U text only) for the car, since most providers block browser requests.
function privateIp(ip) {
  if (net.isIPv6(ip)) return /^(::1|fc|fd|fe80|::ffff:(10|127|192\.168|169\.254|172\.(1[6-9]|2\d|3[01]))\.)/i.test(ip) || ip === "::";
  return /^(0|10|127|169\.254|192\.168|172\.(1[6-9]|2\d|3[01])|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\./.test(ip);
}
async function playlist(req, res, target) {
  try {
    const u = new URL(target);
    if (!/^https?:$/.test(u.protocol)) throw new Error("Use an http or https link.");
    const addrs = await dns.lookup(u.hostname, { all: true });
    if (!addrs.length || addrs.some(a => privateIp(a.address))) throw new Error("That address isn't allowed.");
    const r = await fetch(u, { redirect: "follow", signal: AbortSignal.timeout(15000), headers: { "User-Agent": "Mozilla/5.0 Backseat" } });
    if (!r.ok) throw new Error("The playlist server answered " + r.status + ".");
    const reader = r.body.getReader(); let size = 0; const parts = [];
    for (;;) { const { done, value } = await reader.read(); if (done) break; size += value.length; if (size > 5e6) { reader.cancel(); throw new Error("Playlist is larger than 5 MB."); } parts.push(value); }
    const text = Buffer.concat(parts).toString("utf8");
    if (!text.includes("#EXTINF") && !text.includes("#EXTM3U")) throw new Error("That link isn't an M3U playlist.");
    res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" }); res.end(portal.relayHttpLines(text));
  } catch (e) {
    res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" }); res.end(String(e.message || "Couldn't load that playlist.").slice(0, 200));
  }
}

const PORT = process.env.PORT || 3000;
const PUBLIC = path.join(__dirname, "public");
const TYPES = { ".jpg": "image/jpeg", ".html": "text/html; charset=utf-8", ".mp4": "video/mp4", ".js": "text/javascript", ".css": "text/css", ".png": "image/png" };

// Phone uploads: short-lived video files, only for a pairing code whose car is connected.
const os = require("os");
const crypto = require("crypto");
const UPLOADS = path.join(os.tmpdir(), "backseat-uploads");
fs.mkdirSync(UPLOADS, { recursive: true });
const MAX_UPLOAD = 1024 * 1024 * 1024; // 1 GB
const KEEP_MS = 6 * 3600 * 1000;       // files are deleted after 6 hours
const VIDEO_EXT = { "video/mp4": ".mp4", "video/quicktime": ".mov", "video/webm": ".webm", "video/x-m4v": ".m4v" };

function upload(req, res, url) {
  const room = rooms.get((url.searchParams.get("room") || "").toLowerCase());
  const type = (req.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
  const len = parseInt(req.headers["content-length"] || "0", 10);
  const fail = (code, msg) => { res.writeHead(code, { "Content-Type": "text/plain; charset=utf-8" }); res.end(msg); };
  if (req.method !== "POST") return fail(405, "Use POST.");
  if (!room || !room.clients.size) return fail(409, "The car isn't connected. Open Backseat on the car screen first.");
  if (!VIDEO_EXT[type]) return fail(415, "Pick a video file (MP4, MOV or WebM).");
  if (len > MAX_UPLOAD) return fail(413, "That video is larger than 1 GB.");
  const name = crypto.randomBytes(12).toString("hex") + VIDEO_EXT[type];
  const file = path.join(UPLOADS, name);
  const out = fs.createWriteStream(file);
  let size = 0, done = false;
  req.on("data", c => { size += c.length; if (size > MAX_UPLOAD && !done) { done = true; req.destroy(); out.destroy(); fs.rm(file, () => {}); } });
  req.pipe(out);
  out.on("finish", () => { if (done) return; done = true; res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ url: "/u/" + name })); });
  out.on("error", () => { if (done) return; done = true; fs.rm(file, () => {}); fail(500, "Upload failed."); });
  req.on("aborted", () => { done = true; out.destroy(); fs.rm(file, () => {}); });
}
setInterval(() => {
  fs.readdir(UPLOADS, (e, names) => (names || []).forEach(n => {
    const f = path.join(UPLOADS, n);
    fs.stat(f, (e2, st) => { if (st && Date.now() - st.mtimeMs > KEEP_MS) fs.rm(f, () => {}); });
  }));
}, 10 * 60 * 1000);

const MEDIA = { ".mp4": "video/mp4", ".mov": "video/quicktime", ".webm": "video/webm", ".m4v": "video/x-m4v" };
function sendFile(req, res, file) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404); return res.end("Not found"); }
    const ext = path.extname(file).toLowerCase();
    const type = TYPES[ext] || MEDIA[ext] || "application/octet-stream";
    const range = req.headers.range;
    if (range && MEDIA[ext]) { // video seeking needs byte ranges
      const [s, e] = range.replace("bytes=", "").split("-");
      const start = parseInt(s, 10) || 0, end = Math.min(e ? parseInt(e, 10) : st.size - 1, st.size - 1);
      if (start > end) { res.writeHead(416, { "Content-Range": `bytes */${st.size}` }); return res.end(); }
      res.writeHead(206, { "Content-Type": type, "Content-Range": `bytes ${start}-${end}/${st.size}`, "Accept-Ranges": "bytes", "Content-Length": end - start + 1 });
      return fs.createReadStream(file, { start, end }).pipe(res);
    }
    res.writeHead(200, { "Content-Type": type, "Content-Length": st.size, "Accept-Ranges": "bytes" });
    fs.createReadStream(file).pipe(res);
  });
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  if (url.pathname === "/api/playlist") return playlist(req, res, url.searchParams.get("url") || "");
  if (url.pathname === "/api/upload") return upload(req, res, url);
  if (url.pathname === "/api/relay" || url.pathname.startsWith("/api/portal/")) return portal.handle(req, res, url);
  if (url.pathname.startsWith("/u/")) {
    const n = url.pathname.slice(3);
    if (!/^[a-f0-9]{24}\.(mp4|mov|webm|m4v)$/.test(n)) { res.writeHead(404); return res.end(); }
    return sendFile(req, res, path.join(UPLOADS, n));
  }
  const file = path.normalize(path.join(PUBLIC, url.pathname === "/" ? "index.html" : url.pathname));
  if (!file.startsWith(PUBLIC)) { res.writeHead(403); return res.end(); }
  sendFile(req, res, file);
});

// rooms: code -> { clients:Set, state:last car state }
const rooms = new Map();
const wss = new WebSocketServer({ server, path: "/ws", maxPayload: 32 * 1024 });

wss.on("connection", (ws, req) => {
  const code = (new URL(req.url, "http://x").searchParams.get("room") || "").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 8);
  if (code.length < 4) return ws.close();
  if (!rooms.has(code)) rooms.set(code, { clients: new Set(), state: null });
  const room = rooms.get(code);
  room.clients.add(ws);
  if (room.state) ws.send(JSON.stringify({ topic: "state", data: room.state }));

  ws.isAlive = true;
  ws.on("pong", () => (ws.isAlive = true));
  ws.on("message", raw => {
    let msg; try { msg = JSON.parse(raw); } catch { return; }
    if (!msg || typeof msg.topic !== "string" || !/^[a-z_]{1,16}$/.test(msg.topic)) return;
    if (msg.topic === "state") room.state = msg.data;
    const out = JSON.stringify({ topic: msg.topic, data: msg.data });
    for (const c of room.clients) if (c !== ws && c.readyState === 1) c.send(out);
  });
  ws.on("close", () => {
    room.clients.delete(ws);
    if (!room.clients.size) rooms.delete(code);
  });
});

// drop dead connections every 30s (keeps hosting proxies from timing out too)
setInterval(() => {
  for (const ws of wss.clients) { if (!ws.isAlive) { ws.terminate(); continue; } ws.isAlive = false; ws.ping(); }
}, 30000);

server.listen(PORT, () => console.log(`Backseat running on http://localhost:${PORT}`));
