'use strict';
// เก็บประวัติทัวร์นาเมนต์สาธารณะเป็นไฟล์ JSON (ถ้าเซิร์ฟเวอร์ไม่มีดิสก์ถาวร ข้อมูลจะหายเมื่อรีสตาร์ท
// แต่เครื่องผู้เล่นที่เคยเล่นจะอัปโหลดผลเก่ากลับมาให้เองเมื่อเปิดหน้าประวัติ)
const fs = require('fs');
const path = require('path');

const MAX_RECORDS = 200;
const MAX_HANDS = 1500;

class Store {
  constructor(dir) {
    this.dir = dir || process.env.DATA_DIR || path.join(__dirname, '..', 'data');
    this.file = path.join(this.dir, 'tournaments.json');
    this.records = [];
    try { this.records = JSON.parse(fs.readFileSync(this.file, 'utf8')); if (!Array.isArray(this.records)) this.records = []; } catch (e) { this.records = []; }
    this.timer = null;
  }

  key(code, startedAt) { return `${code}:${startedAt}`; }

  add(result, code, hands) {
    if (!this.valid(result, code)) return false;
    result = { ...result }; delete result.myName; delete result.savedAt;
    const k = this.key(code, result.startedAt);
    const i = this.records.findIndex((r) => r.k === k);
    const rec = { k, code, startedAt: result.startedAt, endedAt: result.endedAt || result.startedAt, result: { ...result, code }, hands: Array.isArray(hands) ? hands.slice(-MAX_HANDS) : null };
    if (i >= 0) { if (!rec.hands) rec.hands = this.records[i].hands; this.records[i] = rec; } else this.records.push(rec);
    this.records.sort((a, b) => (b.endedAt || 0) - (a.endedAt || 0));
    if (this.records.length > MAX_RECORDS) this.records.length = MAX_RECORDS;
    this.save();
    return true;
  }

  valid(r, code) {
    if (!r || typeof r !== 'object' || typeof code !== 'string' || code.length > 8) return false;
    if (!Number.isFinite(r.startedAt) || !Array.isArray(r.rows) || r.rows.length < 1 || r.rows.length > 60) return false;
    if (!r.rows.every((x) => x && typeof x.name === 'string' && x.name.length <= 40)) return false;
    return JSON.stringify(r).length < 60000;
  }

  // เพิ่มกราฟชิป (ที่มีแต่ฝั่งผู้เล่น) ให้บันทึกที่มีอยู่แล้ว
  attachChart(code, startedAt, chart) {
    const rec = this.get(code, startedAt);
    if (!rec || rec.result.chart || !chart || !Array.isArray(chart.pts) || JSON.stringify(chart).length > 50000) return false;
    rec.result.chart = chart; this.save(); return true;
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
  }
}
module.exports = { Store };
