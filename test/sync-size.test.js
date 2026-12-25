'use strict';
// ผลทัวร์ขนาดใหญ่ (มีกราฟชิป >10KB) ต้องอัปโหลดผ่าน /api/tours/sync ได้
const { spawn } = require('child_process');
const assert = require('assert');
const os = require('os');
const path = require('path');
const fs = require('fs');
const PORT = 3466;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ppsync-'));
const env = { ...process.env, PORT: String(PORT), DATA_DIR: dir }; delete env.DATABASE_URL;
const srv = spawn('node', [path.join(__dirname, '..', 'server.js')], { env, stdio: 'ignore' });
const post = (p, b) => fetch(`http://127.0.0.1:${PORT}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then((r) => r.json());
(async () => {
  for (let i = 0; i < 40; i++) { try { await fetch(`http://127.0.0.1:${PORT}/api/tours`); break; } catch (e) { await new Promise((ok) => setTimeout(ok, 150)); } }
  const pts = Array.from({ length: 900 }, (_, i) => [i, 1000, 1010, 990, 1000, 1000, 1000]);
  const rec = (code, t, chart) => ({ code, startedAt: t, endedAt: t + 5000, buyInAmount: 100, rows: [{ name: 'A', place: 1, prize: 100, bounty: 0, buyIns: 1, kills: 0 }], chart });
  const big = rec('BIG1', 1000, { pts, ids: ['a'], names: ['A'] });
  assert(JSON.stringify(big).length > 12000, 'ต้องใหญ่กว่า 10KB');
  let r = await post('/api/tours/sync', { tours: [big] });
  assert.strictEqual(r.added, 1, 'แมตช์ใหญ่ต้องถูกบันทึก');
  const huge = rec('BIG2', 2000, { pts: Array.from({ length: 6000 }, (_, i) => [i, 1, 2, 3, 4, 5, 6]), ids: ['a'], names: ['A'] });
  r = await post('/api/tours/sync', { tours: [huge] });
  assert.strictEqual(r.added, 1, 'กราฟใหญ่เกิน ต้องเก็บผลแมตช์ไว้ (ตัดกราฟทิ้ง)');
  const list = (await (await fetch(`http://127.0.0.1:${PORT}/api/tours`)).json()).tours;
  assert.strictEqual(list.length, 2);
  console.log('SYNC SIZE TESTS PASSED'); srv.kill(); process.exit(0);
})().catch((e) => { console.error(e); srv.kill(); process.exit(1); });
