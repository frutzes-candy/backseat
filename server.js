// Backseat: static site + WebSocket relay that pairs a car screen with a phone remote.
const http = require("http");
const fs = require("fs");
const path = require("path");
const { WebSocketServer } = require("ws");
const dns = require("dns").promises;
const net = require("net");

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
    res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" }); res.end(text);
  } catch (e) {
    res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" }); res.end(String(e.message || "Couldn't load that playlist.").slice(0, 200));
  }
}

const PORT = process.env.PORT || 3000;
const PUBLIC = path.join(__dirname, "public");
const TYPES = { ".jpg": "image/jpeg", ".html": "text/html; charset=utf-8", ".mp4": "video/mp4", ".js": "text/javascript", ".css": "text/css", ".png": "image/png" };

const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  if (url.pathname === "/api/playlist") return playlist(req, res, url.searchParams.get("url") || "");
  let file = path.normalize(path.join(PUBLIC, url.pathname === "/" ? "index.html" : url.pathname));
  if (!file.startsWith(PUBLIC)) { res.writeHead(403); return res.end(); }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404); return res.end("Not found"); }
    const type = TYPES[path.extname(file)] || "application/octet-stream";
    const range = req.headers.range;
    if (range && type === "video/mp4") { // video seeking needs byte ranges
      const [s, e] = range.replace("bytes=", "").split("-");
      const start = parseInt(s, 10) || 0, end = e ? parseInt(e, 10) : st.size - 1;
      res.writeHead(206, { "Content-Type": type, "Content-Range": `bytes ${start}-${end}/${st.size}`, "Accept-Ranges": "bytes", "Content-Length": end - start + 1 });
      return fs.createReadStream(file, { start, end }).pipe(res);
    }
    res.writeHead(200, { "Content-Type": type, "Content-Length": st.size, "Accept-Ranges": "bytes" });
    fs.createReadStream(file).pipe(res);
  });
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
