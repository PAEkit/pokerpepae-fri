'use strict';
// ทดสอบการเก็บลง "Neon" ด้วยเซิร์ฟเวอร์จำลอง HTTP SQL (ไม่ได้ต่อ Neon จริง)
const http = require('http');
const assert = require('assert');
const os = require('os');
const fs = require('fs');
const path = require('path');

const db = new Map(); let created = false; const seenHdr = [];
const fake = http.createServer((req, res) => {
  let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => {
    const { query, params } = JSON.parse(b); seenHdr.push(req.headers['neon-connection-string']);
    let rows = [];
    if (/CREATE TABLE/.test(query)) created = true;
    else if (/^INSERT/.test(query)) db.set(params[0], { k: params[0], ended_at: params[1], data: JSON.parse(params[2]) });
    else if (/^DELETE/.test(query)) db.delete(params[0]);
    else if (/^SELECT/.test(query)) rows = [...db.values()].sort((a, c) => c.ended_at - a.ended_at).map((r) => ({ k: r.k, data: r.data }));
    res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ rows }));
  });
});

(async () => {
  await new Promise((ok) => fake.listen(0, ok));
  process.env.NEON_HTTP_URL = `http://127.0.0.1:${fake.address().port}/sql`;
  process.env.DATABASE_URL = 'postgresql://u:p@ep-test-pooler.ap-southeast-1.aws.neon.tech/neondb?sslmode=require';
  const { Store } = require('../lib/store');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ppdb-'));
  const mk = (code, t) => ({ startedAt: t, endedAt: t + 1000, buyInAmount: 100, rows: [{ name: 'A', place: 1, prize: 100, bounty: 0, buyIns: 1, kills: 0 }] });

  const s1 = new Store(dir); await s1.init();
  assert(created, 'สร้างตาราง'); assert(s1.dbOk);
  s1.add(mk('AAAA', 1000), 'AAAA', [{ n: 1 }]); s1.add(mk('BBBB', 2000), 'BBBB', null);
  await new Promise((ok) => setTimeout(ok, 1200));
  assert.strictEqual(db.size, 2, 'ส่งขึ้นฐานข้อมูล 2 รายการ');
  assert(seenHdr.every((h) => h === process.env.DATABASE_URL));

  // รีสตาร์ท = ไฟล์หาย (Render ฟรี) แต่ข้อมูลกลับมาจากฐานข้อมูล
  const s2 = new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'ppdb2-'))); await s2.init();
  assert.strictEqual(s2.list().length, 2, 'โหลดกลับจากฐานข้อมูล');
  assert(s2.get('AAAA', 1000).hands.length === 1, 'บันทึกแฮนด์กลับมาด้วย');

  // บันทึกที่มีในเซิร์ฟเวอร์แต่ไม่มีในฐานข้อมูล (ย้ายจากไฟล์เดิม) ต้องถูกส่งขึ้นไป
  db.clear();
  const s3 = new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'ppdb3-'))); s3.records = [{ k: 'CCCC:3000', code: 'CCCC', startedAt: 3000, endedAt: 4000, result: mk('CCCC', 3000), hands: null }];
  await s3.init(); await new Promise((ok) => setTimeout(ok, 1200));
  assert(db.has('CCCC:3000'), 'ย้ายข้อมูลขึ้นฐานข้อมูล');

  // ฐานข้อมูลล่ม -> ใช้หน่วยความจำต่อ ไม่พัง
  fake.close();
  const s4 = new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'ppdb4-'))); await s4.init();
  assert(!s4.dbOk); assert(s4.add(mk('DDDD', 5000), 'DDDD', null));
  console.log('STORE DB TESTS PASSED'); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
