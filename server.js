'use strict';
// PokerPEPAE&Fri — เซิร์ฟเวอร์ (Node.js ล้วน ไม่ต้องติดตั้งแพ็กเกจเสริม)
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const { Room, UserError } = require('./lib/game');
const { Store } = require('./lib/store');
const store = new Store();
store.init(); // ถ้าตั้ง DATABASE_URL จะโหลด/บันทึกประวัติกับ Neon

const PORT = process.env.PORT || 3000;
const PUBLIC = path.join(__dirname, 'public');
const rooms = new Map(); // code -> { room, clients: Set<{res, token}> }

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif', '.jpg': 'image/jpeg', '.mp3': 'audio/mpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
};

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // ไม่มี I, O กันสับสน
function newCode() {
  for (;;) {
    let c = '';
    for (let i = 0; i < 4; i++) c += CODE_CHARS[crypto.randomInt(CODE_CHARS.length)];
    if (!rooms.has(c)) return c;
  }
}

function createRoom(settings) {
  const code = newCode();
  const room = new Room(code, settings);
  const entry = { room, clients: new Set() };
  room.on('tourEnd', (result, hands) => store.add(result, code, hands));
  room.on('change', () => {
    broadcast(entry);
    if (room.botsOnly()) setImmediate(() => closeRoom(code)); // ห้องที่เหลือแต่บอท ไม่มีผู้เล่นจริง = ปิดห้อง
  });
  rooms.set(code, entry);
  return entry;
}

function closeRoom(code) {
  const e = rooms.get(code);
  if (!e) return;
  rooms.delete(code);
  for (const c of e.clients) { try { c.res.end(); } catch (err) { /* noop */ } }
  e.clients.clear();
  e.room.destroy();
}

function broadcast(entry) {
  for (const c of entry.clients) send(c, entry.room);
}
function send(client, room) {
  try {
    client.res.write(`event: state\ndata: ${JSON.stringify(room.viewFor(client.token))}\n\n`);
  } catch (e) { /* ปิดไปแล้ว */ }
}

// ---------- HTTP ----------
function json(res, code, obj) {
  const body = Buffer.from(JSON.stringify(obj));
  const h = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', Vary: 'Accept-Encoding' };
  if (res.acceptGz && body.length > 1024) { // บีบอัด JSON ก้อนใหญ่ (เช่นประวัติทัวร์/แชท) ประหยัดแบนด์วิดท์
    const z = zlib.gzipSync(body);
    res.writeHead(code, { ...h, 'Content-Encoding': 'gzip', 'Content-Length': z.length });
    return res.end(z);
  }
  res.writeHead(code, h);
  res.end(body);
}

function readBody(req, limit = 10000) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (ch) => {
      data += ch;
      if (data.length > limit) { reject(new UserError('ข้อมูลใหญ่เกินไป')); req.destroy(); }
    });
    req.on('end', () => {
      try { resolve(data ? JSON.parse(data) : {}); } catch (e) { reject(new UserError('ข้อมูลไม่ถูกต้อง')); }
    });
  });
}

function lookup(code, token) {
  const entry = rooms.get(String(code || '').toUpperCase());
  if (!entry) throw new UserError('ไม่พบห้องนี้ (อาจหมดอายุหรือเซิร์ฟเวอร์รีสตาร์ท)', 404);
  const player = token ? entry.room.playerByToken(token) : null;
  const spec = token && !player ? entry.room.spectatorByToken(token) : null;
  return { entry, room: entry.room, player, spec };
}
// ผู้เล่นหรือผู้ชมก็ได้ (ใช้กับการดูข้อมูล)
function needMember(ctx) {
  if (ctx.player && !ctx.player.left) return ctx.player;
  if (ctx.spec) return ctx.spec;
  throw new UserError('คุณไม่ได้อยู่ในห้องนี้แล้ว', 403);
}
// เฉพาะผู้เล่น (ใช้กับทุกการกระทำ) — ผู้ชมทำอะไรไม่ได้ ล็อกที่ฝั่งเซิร์ฟเวอร์
function needPlayer(ctx) {
  if (ctx.spec) throw new UserError('โหมดผู้ชมดูได้อย่างเดียว', 403);
  if (!ctx.player || ctx.player.left) throw new UserError('คุณไม่ได้อยู่ในห้องนี้แล้ว', 403);
  return ctx.player;
}

async function handleApi(req, res, url) {
  const route = url.pathname;

  if (req.method === 'GET' && route === '/api/events') {
    const ctx = lookup(url.searchParams.get('code'), url.searchParams.get('token'));
    const p = needMember(ctx);
    const isSpec = !!ctx.spec;
    const setOnline = (v) => (isSpec ? ctx.room.setSpecConnected(p, v) : ctx.room.setConnected(p, v));
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write('retry: 2000\n\n');
    const client = { res, token: p.token, mid: p.id };
    ctx.entry.clients.add(client);
    setOnline(true);
    send(client, ctx.room);
    const ping = setInterval(() => { try { res.write(': ping\n\n'); } catch (e) { /* noop */ } }, 20000);
    req.on('close', () => {
      clearInterval(ping);
      ctx.entry.clients.delete(client);
      const still = [...ctx.entry.clients].some((c) => c.token === p.token);
      if (!still) setOnline(false);
    });
    return;
  }

  if (req.method === 'GET' && route === '/api/session') {
    const ctx = lookup(url.searchParams.get('code'), url.searchParams.get('token'));
    needMember(ctx);
    return json(res, 200, { ok: true });
  }

  if (req.method === 'GET' && route === '/api/chatlog') { // ประวัติแชททั้งหมดของห้อง (ผู้เล่น/ผู้ชม)
    const ctx = lookup(url.searchParams.get('code'), url.searchParams.get('token'));
    needMember(ctx);
    return json(res, 200, { ok: true, chat: ctx.room.chat });
  }

  if (req.method === 'GET' && route === '/api/handlog') {
    const ctx = lookup(url.searchParams.get('code'), url.searchParams.get('token'));
    needMember(ctx);
    return json(res, 200, { ok: true, hands: (ctx.room.tour && ctx.room.tour.fullLog) || [] });
  }

  // รายการห้องที่ออนไลน์อยู่ (ไม่รวมห้องส่วนตัว และห้องที่ไม่มีผู้เล่นออนไลน์)
  // ประวัติทัวร์นาเมนต์สาธารณะ: ใครก็ดูได้ ไม่ต้องเป็นผู้เข้าแข่งขัน
  if (req.method === 'GET' && route === '/api/tours') {
    // ?keys=1 = ส่งเฉพาะรหัส+เวลาเริ่ม (ใช้ตอนเปิดเว็บเพื่อเช็กว่าต้องอัปโหลดอะไร) ไม่ส่งกราฟ/ผลเต็มทุกแมตช์ทุกครั้งที่เปิดหน้า
    if (url.searchParams.get('keys')) return json(res, 200, { ok: true, tours: store.list().map((r) => ({ code: r.code, startedAt: r.startedAt })) });
    return json(res, 200, { ok: true, tours: store.list() });
  }
  if (req.method === 'GET' && route === '/api/tour') {
    const rec = store.get(url.searchParams.get('code'), url.searchParams.get('startedAt'));
    if (!rec) return json(res, 404, { ok: false, error: 'ไม่พบ' });
    return json(res, 200, { ok: true, result: rec.result, hands: rec.hands || [] });
  }

  if (req.method === 'GET' && route === '/api/rooms') {
    const list = [...rooms.values()]
      .map((e) => e.room)
      .filter((r) => !r.settings.private)
      .map((r) => ({ lastActive: r.lastActive, ...r.summary() }))
      .filter((r) => r.online > 0)
      .sort((a, b) => b.lastActive - a.lastActive)
      .slice(0, 20)
      .map(({ lastActive, ...rest }) => rest);
    return json(res, 200, list);
  }

  // ค่า ICE สำหรับเสียง: STUN ฟรีเป็นค่าเริ่มต้น ถ้าตั้งตัวแปร ICE_SERVERS (JSON) จะเพิ่มเข้าไป เช่น TURN ของผู้ให้บริการ
  if (req.method === 'GET' && route === '/api/ice') {
    const iceServers = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }];
    try {
      const extra = process.env.ICE_SERVERS ? JSON.parse(process.env.ICE_SERVERS) : [];
      if (Array.isArray(extra)) iceServers.push(...extra.filter((s) => s && s.urls));
    } catch (e) { console.error('ICE_SERVERS ไม่ใช่ JSON ที่ถูกต้อง'); }
    return json(res, 200, { iceServers });
  }

  if (req.method === 'GET' && route === '/api/health') return json(res, 200, { ok: true, rooms: rooms.size, traffic: trafficReport() });

  if (req.method !== 'POST') throw new UserError('ไม่พบหน้านี้', 404);
  const body = await readBody(req, route === '/api/tours/sync' ? 600000 : 10000); // ผลทัวร์พร้อมกราฟชิปใหญ่กว่า 10KB

  if (route === '/api/tours/sync') { // เครื่องผู้เล่นอัปโหลดผลเก่าที่เซิร์ฟเวอร์ไม่มี (กรณีเซิร์ฟเวอร์รีสตาร์ท)
    let n = 0;
    for (const r of (Array.isArray(body.tours) ? body.tours.slice(0, 60) : [])) {
      if (!r) continue;
      if (!store.has(r.code, r.startedAt)) { if (store.add(r, r.code, null)) n++; } else store.attachChart(r.code, r.startedAt, r.chart);
    }
    return json(res, 200, { ok: true, added: n });
  }

  if (route === '/api/create') {
    const entry = createRoom(body.settings || {});
    const p = entry.room.addPlayer(body.name, null, body.cid);
    return json(res, 200, { code: entry.room.code, token: p.token });
  }
  if (route === '/api/join') {
    const ctx = lookup(body.code, null);
    const rm = ctx.room;
    // ทัวร์นาเมนต์เริ่มแล้ว: ให้ผู้เข้าใหม่ยืนยันหลังอ่านกฎก่อน (คนเดิมที่กลับเข้าห้องไม่ต้อง)
    if (rm.tour && rm.tour.started && rm.lateOpen() && !body.confirm && !(body.token && rm.playerByToken(body.token)) && !rm.playerByCid(body.cid)) {
      return json(res, 200, { needConfirm: true, code: rm.code, tourney: { buyIn: rm.settings.buyIn, bountyEach: rm.bountyPerHead(), freezeout: !!rm.settings.freezeout } });
    }
    const p = rm.addPlayer(body.name, body.token, body.cid);
    return json(res, 200, { code: ctx.room.code, token: p.token });
  }

  if (route === '/api/watch') {
    const ctx = lookup(body.code, null);
    const s = ctx.room.addSpectator(body.name, body.cid);
    return json(res, 200, { code: ctx.room.code, token: s.token });
  }

  const ctx = lookup(body.code, body.token);
  if (route === '/api/standup') {
    if (ctx.spec) throw new UserError('คุณเป็นผู้ชมอยู่แล้ว');
    if (!ctx.player) throw new UserError('ไม่พบผู้เล่น', 403);
    const sp = ctx.room.standUp(ctx.player);
    return json(res, 200, { code: ctx.room.code, token: sp.token });
  }
  if (ctx.spec && route === '/api/leave') {
    ctx.room.removeSpectator(ctx.spec);
    return json(res, 200, { ok: true });
  }
  // ห้องเสียง: ทั้งผู้เล่นและผู้ชมใช้ได้ (ผู้ชมได้แค่โหมดฟัง — ตรวจใน room.setVoice)
  if (route === '/api/voice') {
    const m = needMember(ctx);
    ctx.room.setVoice(m, body.mode, body.muted);
    return json(res, 200, { ok: true });
  }
  if (route === '/api/signal') {
    const m = needMember(ctx);
    const data = body.data;
    if (!data || !['offer', 'answer', 'ice', 'hello'].includes(data.t) || JSON.stringify(data).length > 8000) throw new UserError('ข้อมูลสัญญาณไม่ถูกต้อง');
    const target = ctx.room.memberById(String(body.to || ''));
    if (!target || target.id === m.id) throw new UserError('ไม่พบปลายทาง', 404);
    // ส่งต่อให้เฉพาะปลายทางในห้องเดียวกัน (เซิร์ฟเวอร์ไม่แตะต้องเนื้อหา)
    let sent = 0;
    for (const c of ctx.entry.clients) {
      if (c.mid !== target.id) continue;
      try { c.res.write(`event: signal\ndata: ${JSON.stringify({ from: m.id, data })}\n\n`); sent++; } catch (e) { /* ปิดไปแล้ว */ }
    }
    if (!sent) throw new UserError('ปลายทางไม่ได้ออนไลน์', 404);
    return json(res, 200, { ok: true });
  }

  // แชท: ผู้ชมพิมพ์/ส่งสติกเกอร์ได้ด้วย
  if (route === '/api/chat') {
    ctx.room.say(needMember(ctx), body.text);
    return json(res, 200, { ok: true });
  }

  if (route === '/api/chair') {
    ctx.room.sitChair(needMember(ctx), body.chair === null || body.chair === undefined ? null : body.chair);
    return json(res, 200, { ok: true });
  }

  const p = needPlayer(ctx);
  switch (route) {
    case '/api/action': ctx.room.act(p, { type: body.type, amount: body.amount }); break;
    case '/api/start': ctx.room.start(p); break;
    case '/api/leave': ctx.room.leave(p); break;
    case '/api/rebuy': ctx.room.rebuy(p); break;
    case '/api/rebuy-decline': ctx.room.declineRebuy(p); break;
    case '/api/show': ctx.room.showCards(p); break;
    case '/api/reorder': ctx.room.reorderHole(p, body.order); break;
    case '/api/showtoggle': ctx.room.setShow(p, !!body.on); break;
    case '/api/autoshow': ctx.room.setAutoShow(p, !!body.on); break;
    case '/api/autofold': ctx.room.setAutoFold(p, !!body.on); break;
    case '/api/pre': ctx.room.setPre(p, !!body.on); break;
    case '/api/shuffle': ctx.room.pickShuffle(p, body.slot); break;
    case '/api/chat': ctx.room.say(p, body.text); break;
    case '/api/addbot': ctx.room.addBot(p); break;
    case '/api/removebot': ctx.room.removeBot(p, body.target); break;
    case '/api/kick': ctx.room.kick(p, body.target); break;
    default: throw new UserError('ไม่พบหน้านี้', 404);
  }
  json(res, 200, { ok: true });
}

// ลดแบนด์วิดท์ (Render คิดเงินส่วนเกินตาม GB): ETag + 304, แคชไฟล์สื่อ 1 วัน, บีบอัด gzip ไฟล์ข้อความ (index.html ฯลฯ)
const GZ_EXT = new Set(['.html', '.js', '.css', '.json', '.svg', '.txt']);
const gzCache = new Map(); // file -> { etag, buf }
function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/') rel = '/index.html';
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC + path.sep)) { res.writeHead(403); return res.end('Forbidden'); }
  fs.stat(file, (e0, st) => {
    if (e0 || !st.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('ไม่พบหน้านี้');
    }
    const ext = path.extname(file);
    const etag = `W/"${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}"`;
    const headers = {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=86400',
      ETag: etag,
      'Last-Modified': st.mtime.toUTCString(),
      Vary: 'Accept-Encoding',
    };
    if (req.headers['if-none-match'] === etag) { res.writeHead(304, headers); return res.end(); }
    const wantGz = GZ_EXT.has(ext) && /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''));
    fs.readFile(file, (err, buf) => {
      if (err) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('ไม่พบหน้านี้');
      }
      if (wantGz) {
        let c = gzCache.get(file);
        if (!c || c.etag !== etag) { c = { etag, buf: zlib.gzipSync(buf, { level: 9 }) }; gzCache.set(file, c); }
        res.writeHead(200, { ...headers, 'Content-Encoding': 'gzip', 'Content-Length': c.buf.length });
        return res.end(c.buf);
      }
      res.writeHead(200, { ...headers, 'Content-Length': buf.length });
      res.end(buf);
    });
  });
}

// ตัวนับข้อมูลที่ส่งออก (ไว้ดูว่าแบนด์วิดท์ไปหมดกับอะไร) — ดูที่ /api/health · นับเฉพาะตัวข้อมูล ไม่รวมส่วนหัว · เริ่มนับใหม่เมื่อเซิร์ฟเวอร์รีสตาร์ท
const traffic = { since: Date.now(), bytes: new Map(), reqs: new Map() };
function trafficCat(url) {
  const p = url.pathname;
  if (p === '/api/events') return 'สตรีมสถานะเกมสด (SSE)';
  if (p.startsWith('/api/')) return 'API ' + p;
  const ext = path.extname(p).toLowerCase();
  if (['.png', '.webp', '.jpg', '.jpeg', '.gif', '.svg'].includes(ext)) return 'ไฟล์รูป (สติกเกอร์ ฯลฯ)';
  if (['.mp3', '.wav', '.ogg', '.m4a'].includes(ext)) return 'ไฟล์เสียง';
  return 'ไฟล์หน้าเว็บอื่นๆ (html/js)';
}
function trafficWrap(req, res, url) {
  const cat = trafficCat(url);
  traffic.reqs.set(cat, (traffic.reqs.get(cat) || 0) + (cat.startsWith('สตรีม') ? 0 : 1));
  const add = (c) => { if (c && (typeof c === 'string' || Buffer.isBuffer(c))) traffic.bytes.set(cat, (traffic.bytes.get(cat) || 0) + Buffer.byteLength(c)); };
  const w = res.write.bind(res), e = res.end.bind(res);
  res.write = (c, ...a) => { add(c); return w(c, ...a); };
  res.end = (c, ...a) => { add(c); return e(c, ...a); };
}
function trafficReport() {
  const rows = [...traffic.bytes.entries()].sort((a, b) => b[1] - a[1]);
  const total = rows.reduce((t, r) => t + r[1], 0);
  return { sinceHours: +((Date.now() - traffic.since) / 3600000).toFixed(2), totalMB: +(total / 1048576).toFixed(2),
    rows: rows.map(([name, b]) => ({ name, MB: +(b / 1048576).toFixed(2), pct: total ? Math.round((b / total) * 100) : 0, requests: traffic.reqs.get(name) || 0 })) };
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  trafficWrap(req, res, url);
  res.acceptGz = /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''));
  try {
    if (url.pathname.startsWith('/api/')) await handleApi(req, res, url);
    else serveStatic(req, res, url);
  } catch (e) {
    if (e instanceof UserError) {
      if (!res.headersSent) json(res, e.status || 400, { error: e.message });
    } else {
      console.error(e);
      if (!res.headersSent) json(res, 500, { error: 'เซิร์ฟเวอร์ขัดข้อง' });
    }
  }
});

// ลบห้องที่ไม่มีใครใช้นานเกิน 6 ชั่วโมง
setInterval(() => {
  const now = Date.now();
  for (const [code, e] of rooms) {
    if (e.clients.size === 0 && now - e.room.lastActive > 6 * 3600 * 1000) {
      e.room.destroy();
      rooms.delete(code);
    }
  }
}, 10 * 60 * 1000).unref();

if (require.main === module) {
  server.listen(PORT, () => console.log(`PokerPEPAE&Fri กำลังทำงานที่พอร์ต ${PORT}`));
}
module.exports = { server, rooms };

// Render ส่ง SIGTERM ตอน deploy ใหม่: ส่งประวัติที่ค้างอยู่ขึ้นฐานข้อมูลก่อนปิด
process.on('SIGTERM', () => { Promise.race([store.flushDb(), new Promise((ok) => setTimeout(ok, 4000))]).finally(() => process.exit(0)); });
