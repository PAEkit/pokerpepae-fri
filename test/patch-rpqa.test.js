'use strict';
// แก้ผลแมตช์ RPQA (Bass 2 หัว): ทำงานตอนโหลดไฟล์, ตอนรับสำเนาเก่าจากมือถือ, และไม่ทำซ้ำ
const assert = require('assert');
const fs = require('fs'); const os = require('os'); const path = require('path');
const { Store } = require('../lib/store');
const started = Date.UTC(2027, 0, 2, 5, 17, 20);
const mk = () => ({ startedAt: started, endedAt: started + 3600000, pool: 2100, buyIns: 21, buyInAmount: 100, bountyTotal: 400, bountyEach: 20, hands: 120, rows: [
  { id: 'a', name: 'ARTTY', place: 1, kills: 9, prize: 930, bounty: 180, buyIns: 2 }, { id: 'b', name: 'Palm', place: 2, kills: 0, prize: 510, bounty: 0, buyIns: 2 },
  { id: 'c', name: 'CherZ', place: 3, kills: 7, prize: 260, bounty: 140, buyIns: 2 }, { id: 'd', name: 'NVS88888', place: 4, kills: 0, prize: 0, bounty: 0, buyIns: 3 },
  { id: 'e', name: 'Bass', place: 5, kills: 1, prize: 0, bounty: 20, buyIns: 3 }, { id: 'f', name: 'Yenta4', place: 6, kills: 1, prize: 0, bounty: 20, buyIns: 3 },
  { id: 'g', name: '|Zuka168', place: 7, kills: 0, prize: 0, bounty: 0, buyIns: 3 }, { id: 'h', name: 'PepaeS', place: 8, kills: 2, prize: 0, bounty: 40, buyIns: 3 } ] });
const chk = (r) => { const g = (n) => r.rows.find((x) => x.name === n); assert.strictEqual(r.bountyTotal, 420); assert.strictEqual(g('Bass').kills, 2); assert.strictEqual(g('Bass').bounty, 40); assert.strictEqual(g('Palm').prize, 500); assert.strictEqual(g('CherZ').prize, 250); assert.strictEqual(g('ARTTY').prize, 930); assert.strictEqual(g('PepaeS').bounty, 40); };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-patch-'));
// 1 · ไฟล์เก่าที่โหลดตอนเริ่ม → ถูกแก้
fs.writeFileSync(path.join(dir, 'tournaments.json'), JSON.stringify([{ k: 'RPQA:' + started, code: 'RPQA', startedAt: started, endedAt: started + 3600000, result: { ...mk(), code: 'RPQA' }, hands: null }]));
let st = new Store(dir); chk(st.records[0].result);
// 2 · โหลดซ้ำ (ค่าแก้แล้ว) → ไม่แก้ซ้ำ/ไม่พัง
st = new Store(dir); setTimeout(() => {}, 0); chk(st.records[0].result);
// 3 · มือถือส่งสำเนาเก่ากลับมา → ยังถูกแก้
st.add(mk(), 'RPQA', null); chk(st.get('RPQA', started).result);
// 4 · แมตช์อื่น/ห้องอื่น ไม่ถูกแตะ
const other = mk(); other.startedAt = started + 86400000; st.add(other, 'RPQA', null); assert.strictEqual(st.get('RPQA', other.startedAt).result.bountyTotal, 400);
const oth2 = mk(); st.add(oth2, 'ABCD', null); assert.strictEqual(st.get('ABCD', started).result.bountyTotal, 400);
console.log('PATCH RPQA TESTS PASSED');
process.exit(0);
