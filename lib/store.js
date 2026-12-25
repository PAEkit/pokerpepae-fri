'use strict';
// เก็บประวัติทัวร์นาเมนต์สาธารณะเป็นไฟล์ JSON (ถ้าเซิร์ฟเวอร์ไม่มีดิสก์ถาวร ข้อมูลจะหายเมื่อรีสตาร์ท
// แต่เครื่องผู้เล่นที่เคยเล่นจะอัปโหลดผลเก่ากลับมาให้เองเมื่อเปิดหน้าประวัติ)
const fs = require('fs');
const path = require('path');

// ถ้าตั้งตัวแปร DATABASE_URL (Neon Postgres) จะเก็บประวัติลงฐานข้อมูลด้วย — ข้อมูลไม่หายเมื่อ Render deploy/รีสตาร์ท
// ใช้ HTTP SQL ของ Neon ตรงๆ (ไม่ต้องติดตั้งไลบรารีเพิ่ม) ถ้าไม่ตั้งหรือเชื่อมไม่ได้ ก็ใช้ไฟล์ + หน่วยความจำเหมือนเดิม
const MAX_RECORDS = 200;
const MAX_HANDS = 1500;

class Store {
  constructor(dir) {
    this.dir = dir || process.env.DATA_DIR || path.join(__dirname, '..', 'data');
    this.file = path.join(this.dir, 'tournaments.json');
    this.records = [];
    try { this.records = JSON.parse(fs.readFileSync(this.file, 'utf8')); if (!Array.isArray(this.records)) this.records = []; } catch (e) { this.records = []; }
    this.timer = null;
    this.dirty = new Set(); this.gone = new Set();
    this.dbUrl = process.env.DATABASE_URL || '';
    this.dbOk = false;
  }

  // ---- ฐานข้อมูล (Neon HTTP SQL) ----
  async q(query, params) {
    const u = new URL(this.dbUrl);
    const endpoint = process.env.NEON_HTTP_URL || `https://${u.host}/sql`;
    const r = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Neon-Connection-String': this.dbUrl },
      body: JSON.stringify({ query, params: params || [] }),
      signal: AbortSignal.timeout(15000),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`HTTP ${r.status} ${j.message || ''}`.trim());
    return j.rows || [];
  }

  async dbTry(fn) { try { return await fn(); } catch (e) { await new Promise((ok) => setTimeout(ok, 1500)); return fn(); } } // ฐานข้อมูลเพิ่งตื่น ลองใหม่ 1 ครั้ง

  // เรียกตอนเซิร์ฟเวอร์เริ่ม: โหลดจากฐานข้อมูลมารวมกับที่มี และส่งของที่ยังไม่อยู่ในฐานข้อมูลขึ้นไป
  async init() {
    if (!this.dbUrl) return;
    try {
      await this.dbTry(() => this.q('CREATE TABLE IF NOT EXISTS pp_tours (k text PRIMARY KEY, ended_at bigint NOT NULL, data jsonb NOT NULL)'));
      const rows = await this.dbTry(() => this.q('SELECT k, data FROM pp_tours ORDER BY ended_at DESC LIMIT $1', [MAX_RECORDS]));
      const have = new Set(this.records.map((r) => r.k));
      let n = 0;
      for (const row of rows) { if (!have.has(row.k)) { this.records.push(typeof row.data === 'string' ? JSON.parse(row.data) : row.data); n++; } else { this.markDirtyIfNewer(row); } }
      this.records.sort((a, b) => (b.endedAt || 0) - (a.endedAt || 0));
      if (this.records.length > MAX_RECORDS) this.records.length = MAX_RECORDS;
      const inDb = new Set(rows.map((r) => r.k));
      for (const r of this.records) if (!inDb.has(r.k)) this.dirty.add(r.k);
      this.dbOk = true;
      console.log(`[store] เชื่อมต่อ Neon สำเร็จ · โหลดจากฐานข้อมูล ${n} รายการ · รอส่งขึ้นฐานข้อมูล ${this.dirty.size} รายการ`);
      if (this.dirty.size) this.save();
    } catch (e) { console.log('[store] เชื่อมต่อ Neon ไม่สำเร็จ ใช้ไฟล์/หน่วยความจำแทน:', e.message); }
  }

  markDirtyIfNewer() { /* บันทึกในหน่วยความจำใหม่กว่าเสมอ (เพิ่งได้จากผู้เล่น) จึงไม่ต้องทำอะไร */ }

  async flushDb() {
    const keys = [...this.dirty]; this.dirty.clear();
    const gone = [...this.gone]; this.gone.clear();
    try {
      for (const k of keys) {
        const rec = this.records.find((r) => r.k === k); if (!rec) continue;
        await this.dbTry(() => this.q('INSERT INTO pp_tours (k, ended_at, data) VALUES ($1, $2, $3::jsonb) ON CONFLICT (k) DO UPDATE SET ended_at = EXCLUDED.ended_at, data = EXCLUDED.data', [k, rec.endedAt || 0, JSON.stringify(rec)]));
      }
      for (const k of gone) await this.dbTry(() => this.q('DELETE FROM pp_tours WHERE k = $1', [k]));
    } catch (e) { keys.forEach((k) => this.dirty.add(k)); console.log('[store] บันทึกลง Neon ไม่สำเร็จ จะลองใหม่ครั้งหน้า:', e.message); }
  }

  key(code, startedAt) { return `${code}:${startedAt}`; }

  add(result, code, hands) {
    if (result && result.chart && JSON.stringify(result.chart).length > 50000) { result = { ...result }; delete result.chart; } // กราฟใหญ่เกินไป เก็บผลแมตช์ไว้ก่อน
    if (!this.valid(result, code)) return false;
    result = { ...result }; delete result.myName; delete result.savedAt;
    const k = this.key(code, result.startedAt);
    const i = this.records.findIndex((r) => r.k === k);
    const rec = { k, code, startedAt: result.startedAt, endedAt: result.endedAt || result.startedAt, result: { ...result, code }, hands: Array.isArray(hands) ? hands.slice(-MAX_HANDS) : null };
    if (i >= 0) { if (!rec.hands) rec.hands = this.records[i].hands; this.records[i] = rec; } else this.records.push(rec);
    this.records.sort((a, b) => (b.endedAt || 0) - (a.endedAt || 0));
    while (this.records.length > MAX_RECORDS) this.gone.add(this.records.pop().k);
    this.dirty.add(k);
    this.save();
    return true;
  }

  valid(r, code) {
    if (!r || typeof r !== 'object' || typeof code !== 'string' || code.length > 8) return false;
    if (!Number.isFinite(r.startedAt) || !Array.isArray(r.rows) || r.rows.length < 1 || r.rows.length > 60) return false;
    if (!r.rows.every((x) => x && typeof x.name === 'string' && x.name.length <= 40)) return false;
    return JSON.stringify(r).length < 70000;
  }

  // เพิ่มกราฟชิป (ที่มีแต่ฝั่งผู้เล่น) ให้บันทึกที่มีอยู่แล้ว
  attachChart(code, startedAt, chart) {
    const rec = this.get(code, startedAt);
    if (!rec || rec.result.chart || !chart || !Array.isArray(chart.pts) || JSON.stringify(chart).length > 50000) return false;
    rec.result.chart = chart; this.dirty.add(rec.k); this.save(); return true;
  }

  has(code, startedAt) { return this.records.some((r) => r.k === this.key(code, startedAt)); }

  list() { return this.records.map((r) => ({ ...r.result, code: r.code, hasLog: !!(r.hands && r.hands.length) })); }

  get(code, startedAt) { return this.records.find((r) => r.k === this.key(code, Number(startedAt))) || null; }

  save() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      try { fs.mkdirSync(this.dir, { recursive: true }); const tmp = this.file + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(this.records)); fs.renameSync(tmp, this.file); } catch (e) { /* ดิสก์เขียนไม่ได้ ใช้ในหน่วยความจำต่อ */ }
    }, 300);
    if (this.timer.unref) this.timer.unref();
    if (this.dbOk) { clearTimeout(this.dbTimer); this.dbTimer = setTimeout(() => this.flushDb(), 800); }
  }
}
module.exports = { Store };
