'use strict';
// ผู้เล่นออลอินแล้วออกจากห้องกลางตา (ระหว่างรอเปิดไพ่กลาง) ต้องไม่ถูกโฟลด์:
// ต้องมีโชว์ดาวน์ บันทึกไพ่ผู้แพ้ และผู้ชนะได้ Bounty (kills)
const assert = require('assert');
const { Room } = require('../lib/game');
const T = { shuffleEvery: 0, nextHandDelay: 1e9, tourEndDelay: 0, runoutDelay: 20, runoutFirstDelay: 20, resumeDelay: 1e9, decisionMs: 1e9, afterDecisionDelay: 1e9 };
async function trial(leaverIdx) {
  const r = new Room('L' + Math.random(), { tournament: true, buyIn: 100, sb: 10, bb: 20, turnTime: 0, levelHands: 10 }, T);
  const A = r.addPlayer('A'), B = r.addPlayer('B'), C = r.addPlayer('C'); r.start(A);
  assert.strictEqual(r.phase, 'hand');
  for (let g = 0; r.phase === 'hand' && !r.runout && g < 10; g++) { const p = r.players[r.toActIdx]; r.act(p, { type: p === C ? 'fold' : 'allin' }); }
  assert(r.runout, 'ต้องอยู่ช่วงเปิดไพ่กลาง');
  const L = [A, B][leaverIdx], O = [A, B][1 - leaverIdx];
  r.leave(L);
  assert(!L.folded, 'ห้ามโฟลด์ไพ่ออลอิน');
  await new Promise((res) => setTimeout(res, 300));
  const h = r.handLog[0];
  if (h && h.winners.length === 2) return 'tie'; // เสมอ แบ่งพ็อต ไม่มีผู้แพ้ ข้ามเคสนี้
  assert(h && h.showdown === true, 'ต้องเป็นโชว์ดาวน์');
  assert(h.winners[0].hole && h.others.length === 1 && h.others[0].hole, 'ต้องบันทึกไพ่ทั้งผู้ชนะและผู้แพ้');
  const winner = r.playerById(h.winners[0].id);
  assert.strictEqual(winner.kills, 1, 'ผู้ชนะต้องได้ Bounty');
  assert(L.left && L.out, 'ผู้ที่ออกต้องถูกตัดออกหลังจบตา');
  return winner === L ? 'leaver-won' : 'leaver-lost';
}
(async () => {
  const seen = new Set();
  for (let i = 0; i < 24; i++) seen.add(await trial(i % 2));
  assert(seen.has('leaver-lost'), 'ต้องครอบคลุมเคสคนออกเป็นฝ่ายแพ้');
  console.log('LEAVE ALL-IN TESTS PASSED', [...seen].join(','));
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
