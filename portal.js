// MAC (Stalker / Ministra) portal support and a signed stream relay.
const crypto = require("crypto");
const dns = require("dns").promises;
const net = require("net");
const { Readable } = require("stream");

const SECRET = process.env.RELAY_SECRET || crypto.randomBytes(32).toString("hex");
const UA = "Mozilla/5.0 (QtEmbedded; U; Linux; C) AppleWebKit/533.3 (KHTML, like Gecko) MAG200 stbapp ver: 2 rev: 250 Safari/533.3";

function privateIp(ip) {
  if (net.isIPv6(ip)) return ip === "::" || /^(::1$|fc|fd|fe80|::ffff:(0|10|127|169\.254|192\.168|172\.(1[6-9]|2\d|3[01]))\.)/i.test(ip);
  return /^(0|10|127|169\.254|192\.168|172\.(1[6-9]|2\d|3[01])|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\./.test(ip);
}
async function checkHost(u) {
  if (!/^https?:$/.test(u.protocol)) throw new Error("Use an http or https address.");
  const addrs = await dns.lookup(u.hostname, { all: true });
  if (!addrs.length || (!process.env.ALLOW_PRIVATE && addrs.some(a => privateIp(a.address)))) throw new Error("That address isn't allowed.");
}

// ---- signed relay links: only URLs this server handed out can be relayed
const b64 = s => Buffer.from(s).toString("base64url");
const sign = s => crypto.createHmac("sha256", SECRET).update(s).digest("base64url").slice(0, 22);
function relayUrl(target, mac) {
  const payload = b64(JSON.stringify({ u: target, m: mac || "" }));
  return "/api/relay?p=" + payload + "&s=" + sign(payload);
}

function stbHeaders(base, mac, token) {
  const h = {
    "User-Agent": UA,
    "X-User-Agent": "Model: MAG250; Link: WiFi",
    "Referer": base + "/c/",
    "Accept": "*/*",
    "Cookie": `mac=${encodeURIComponent(mac)}; stb_lang=en; timezone=America%2FNew_York`
  };
  if (token) h.Authorization = "Bearer " + token;
  return h;
}

function cleanMac(m) {
  const x = String(m || "").toUpperCase().replace(/[^0-9A-F]/g, "");
  if (x.length !== 12) throw new Error("The MAC address should look like 00:1A:79:12:34:56.");
  return x.match(/../g).join(":");
}
function cleanBase(p) {
  let u;
  try { u = new URL(/^https?:\/\//i.test(p) ? p : "http://" + p); } catch { throw new Error("That portal address doesn't look right."); }
  let path = u.pathname.replace(/\/+$/, "").replace(/\/(c|portal\.php|server\/load\.php)$/i, "");
  return u.origin + path;
}

async function api(endpoint, base, mac, token, params) {
  const q = new URLSearchParams({ ...params, JsHttpRequest: "1-xml" });
  const r = await fetch(endpoint + "?" + q, { headers: stbHeaders(base, mac, token), signal: AbortSignal.timeout(20000), redirect: "follow" });
  const text = await r.text();
  if (!r.ok) throw new Error("The portal answered " + r.status);
  let j; try { j = JSON.parse(text); } catch { throw new Error("The portal didn't answer like a MAC portal."); }
  return j && j.js;
}

// Find the portal's API endpoint and sign in with the MAC address.
async function discover(base, mac) {
  // A real MAG box loads /c/ and reads xpcom.common.js to learn the API path.
  const found = [];
  for (const root of [base, base + "/stalker_portal"]) {
    try {
      const r = await fetch(root + "/c/xpcom.common.js", { headers: stbHeaders(base, mac), signal: AbortSignal.timeout(10000) });
      if (!r.ok) continue;
      const js = await r.text();
      const m = js.match(/this\.ajax_loader\s*=\s*[^;]*?['"]([^'"]*\.php)['"]/) || js.match(/['"](\/?[a-z_\/]*(?:portal|load)\.php)['"]/i);
      if (m) found.push(new URL(m[1].startsWith("/") ? m[1] : root + "/" + m[1].replace(/^\.\.\//, ""), base).href);
    } catch {}
  }
  return found;
}
async function session(portal, macIn) {
  const base = cleanBase(portal), mac = cleanMac(macIn);
  await checkHost(new URL(base));
  const tries = [...new Set([...(await discover(base, mac)), base + "/portal.php", base + "/server/load.php", base + "/stalker_portal/server/load.php", base + "/c/portal.php"])];
  const log = [];
  for (const endpoint of tries) {
    try {
      const hs = await api(endpoint, base, mac, "", { type: "stb", action: "handshake", token: "", prehash: "0" });
      const token = hs && hs.token;
      if (!token) { log.push(new URL(endpoint).pathname + ": no token"); continue; }
      const prof = await api(endpoint, base, mac, token, { type: "stb", action: "get_profile", hd: "1", sn: "", stb_type: "MAG250", device_id: "", device_id2: "", signature: "", auth_second_step: "1", hw_version: "1.7-BD-00", not_valid_token: "0", ver: "ImageDescription: 0.2.18-r23-250; PORTAL version: 5.6.1; API Version: JS API version: 343" });
      if (prof && (prof.status === 1 || prof.blocked === "1")) throw new Error("The portal says this MAC address isn't active.");
      return { endpoint, base, mac, token };
    } catch (e) {
      if (/isn't active/.test(e.message)) throw e;
      log.push(new URL(endpoint).pathname + ": " + e.message.replace(/^The portal (answered|didn't answer like a MAC portal)\.?\s*/, (m, a) => a === "answered" ? "" : "not a portal").replace(/\.$/, ""));
    }
  }
  const all403 = log.length && log.every(l => /403/.test(l));
  throw new Error((all403 ? "The provider refused the server (403). It probably blocks cloud servers. " : "Couldn't sign in. ") + "Tried " + log.join(", "));
}

async function channels(portal, mac) {
  const s = await session(portal, mac);
  const genresRaw = await api(s.endpoint, s.base, s.mac, s.token, { type: "itv", action: "get_genres" }).catch(() => []);
  const genres = {}; (Array.isArray(genresRaw) ? genresRaw : []).forEach(g => genres[g.id] = g.title);
  const all = await api(s.endpoint, s.base, s.mac, s.token, { type: "itv", action: "get_all_channels" });
  const data = (all && (all.data || all)) || [];
  if (!Array.isArray(data) || !data.length) throw new Error("Signed in, but the portal returned no channels.");
  return data.slice(0, 6000).map(c => ({
    id: String(c.id),
    name: String(c.name || "Channel").slice(0, 120),
    cmd: String(c.cmd || ""),
    genre: String(genres[c.tv_genre_id] || "Live TV").slice(0, 60),
    logo: /^https?:\/\//.test(c.logo || "") ? c.logo : ""
  })).filter(c => c.cmd);
}

async function link(portal, mac, cmd) {
  const s = await session(portal, mac);
  let url = "";
  try {
    const r = await api(s.endpoint, s.base, s.mac, s.token, { type: "itv", action: "create_link", cmd, series: "", forced_storage: "undefined", disable_ad: "0", download: "0" });
    url = r && r.cmd;
  } catch (e) { /* fall back to the channel's own command */ }
  url = String(url || cmd).replace(/^(ffmpeg|ffrt\d?|auto)\s+/i, "").trim();
  if (!/^https?:\/\//i.test(url)) throw new Error("The portal didn't return a playable link for this channel.");
  const kind = /\.m3u8(\?|$)|extension=m3u8/i.test(url) ? "hls" : /\.mp4(\?|$)/i.test(url) ? "file" : "ts";
  return { url: relayUrl(url, s.mac), kind };
}

// GET /api/relay?p=...&s=... : fetch the stream for the car and pass it through.
async function relay(req, res, url) {
  const p = url.searchParams.get("p") || "", s = url.searchParams.get("s") || "";
  const ok = s.length === 22 && crypto.timingSafeEqual(Buffer.from(sign(p)), Buffer.from(s));
  if (!ok) { res.writeHead(403); return res.end(); }
  let target, mac;
  try { ({ u: target, m: mac } = JSON.parse(Buffer.from(p, "base64url").toString())); } catch { res.writeHead(400); return res.end(); }
  const ac = new AbortController();
  res.on("close", () => ac.abort());
  try {
    const u = new URL(target); await checkHost(u);
    const headers = { "User-Agent": UA, "Accept": "*/*" };
    if (mac) headers.Cookie = "mac=" + encodeURIComponent(mac);
    if (req.headers.range) headers.Range = req.headers.range;
    const r = await fetch(u, { headers, signal: ac.signal, redirect: "follow" });
    const type = r.headers.get("content-type") || "";
    const finalUrl = r.url || target;
    if (/mpegurl/i.test(type) || /\.m3u8(\?|$)/i.test(finalUrl)) {
      // rewrite playlist entries so segments also come through the relay
      const text = await r.text();
      const abs = x => { try { return relayUrl(new URL(x, finalUrl).href, mac); } catch { return x; } };
      const out = text.split(/\r?\n/).map(l => {
        const t = l.trim();
        if (!t) return l;
        if (t.startsWith("#")) return l.replace(/URI="([^"]+)"/g, (m, x) => `URI="${abs(x)}"`);
        return abs(t);
      }).join("\n");
      res.writeHead(r.status, { "Content-Type": "application/vnd.apple.mpegurl", "Cache-Control": "no-store" });
      return res.end(out);
    }
    const h = { "Content-Type": type || "video/mp2t", "Cache-Control": "no-store" };
    for (const k of ["content-length", "content-range", "accept-ranges"]) if (r.headers.get(k)) h[k] = r.headers.get(k);
    res.writeHead(r.status, h);
    if (!r.body) return res.end();
    Readable.fromWeb(r.body).on("error", () => res.destroy()).pipe(res);
  } catch (e) {
    if (!res.headersSent) { res.writeHead(502, { "Content-Type": "text/plain" }); res.end("Stream unavailable"); }
    else res.destroy();
  }
}

// POST JSON helpers
function readJson(req, limit = 16384) {
  return new Promise((resolve, reject) => {
    let b = ""; req.on("data", c => { b += c; if (b.length > limit) { reject(new Error("Too large")); req.destroy(); } });
    req.on("end", () => { try { resolve(JSON.parse(b || "{}")); } catch { reject(new Error("Bad request")); } });
  });
}
async function handle(req, res, url) {
  const reply = (code, obj) => { res.writeHead(code, { "Content-Type": "application/json", "Cache-Control": "no-store" }); res.end(JSON.stringify(obj)); };
  try {
    if (url.pathname === "/api/relay") return relay(req, res, url);
    if (req.method !== "POST") return reply(405, { error: "Use POST." });
    const body = await readJson(req);
    if (url.pathname === "/api/portal/channels") return reply(200, { channels: await channels(body.portal, body.mac) });
    if (url.pathname === "/api/portal/link") return reply(200, await link(body.portal, body.mac, String(body.cmd || "")));
    reply(404, { error: "Not found" });
  } catch (e) {
    reply(400, { error: String(e.message || "Something went wrong.").slice(0, 400) });
  }
}

// Playlist lines that use plain http are sent through the relay so a secure page can play them.
function relayHttpLines(text) {
  return text.split(/\r?\n/).map(l => {
    const t = l.trim();
    if (!/^http:\/\//i.test(t)) return l;
    const k = /\.m3u8(\?|$)/i.test(t) ? "hls" : /\.(mp3|aac)(\?|$)/i.test(t) ? "audio" : /\.mp4(\?|$)/i.test(t) ? "file" : "ts";
    return relayUrl(t, "") + "&k=" + k;
  }).join("\n");
}

module.exports = { handle, relayHttpLines };
