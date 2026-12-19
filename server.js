// Backseat: static site + WebSocket relay that pairs a car screen with a phone remote.
const http = require("http");
const fs = require("fs");
const path = require("path");
const { WebSocketServer } = require("ws");

const PORT = process.env.PORT || 3000;
const PUBLIC = path.join(__dirname, "public");
const TYPES = { ".html": "text/html; charset=utf-8", ".mp4": "video/mp4", ".js": "text/javascript", ".css": "text/css", ".png": "image/png" };

const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://x");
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
const wss = new WebSocketServer({ server, path: "/ws", maxPayload: 8 * 1024 });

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
