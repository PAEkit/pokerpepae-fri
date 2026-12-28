'use strict';
const assert = require('assert');
const { Room } = require('../lib/game');
const T = { shuffleEvery: 0, nextHandDelay: 1e9, tourEndDelay: 0, runoutDelay: 0, runoutFirstDelay: 0, resumeDelay: 1e9, decisionMs: 1e9, afterDecisionDelay: 1e9 };
function mk(n) { const r = new Room('S' + Math.random(), { tournament: true, buyIn: 100, sb: 10, bb: 20, turnTime: 0, levelHands: 10 }, T);
  const ps = ['A','B','C','D','E','F'].slice(0, n).map((x) => r.addPlayer(x)); r.start(ps[0]); r.phase = 'showdown'; clearTimeout(r.nextTimer); return [r, ps]; }
const st = (r) => r.players.map((q) => `${q.name}:${q.out ? 'out' + q.place : q.chips}`).join(' ');
function bust(r, list, hand) { r.handNo = hand; for (const q of list) { q.handStartChips = q.handStartChips || 500; q.chips = 0; } r.phase = 'showdown'; r.tourAfterHand(); }
let r, ps;
// 1 · 6 คน ชิปหมด 1 → ไม่หยุด
[r, ps] = mk(6); bust(r, [ps[0]], 5); assert(!r.rebuyDecision && !ps[0].out); (()=>{})('1 ok', st(r));
// 3 · 4 คน ชิปหมด 1 → ไม่หยุด; แล้วคนที่ 2 หมด → หยุด
[r, ps] = mk(4); bust(r, [ps[0]], 5); assert(!r.rebuyDecision); (()=>{})('3 ok');
bust(r, [ps[1]], 6); assert(r.rebuyDecision && r.rebuyDecision.ids.length === 2, 'ข้อ4 หยุด'); (()=>{})('4 pause', r.rebuyDecision.ids.length, st(r));
assert(!r.viewFor(ps[2].token).tourney.finalTable);
r.rebuy(ps[0]); assert(r.rebuyDecision && r.rebuyDecision.ids.length === 1); r.declineRebuy(ps[1]);
assert(!r.rebuyDecision && ps[1].out, 'ตกรอบหลังตัดสินใจ'); (()=>{})('4 resolved', st(r), 'final', r.viewFor(ps[2].token).tourney.finalTable);
// 5 · ATLE
[r, ps] = mk(4); ps[1].rebuys = 2; ps[0].handStartChips = 1030; ps[1].handStartChips = 2160; bust(r, [ps[0], ps[1]], 64);
assert(ps[1].out && r.rebuyDecision && r.rebuyDecision.ids.length === 1 && r.rebuyDecision.ids[0] === ps[0].id); (()=>{})('5 pause', st(r), 'final', r.viewFor(ps[2].token).tourney.finalTable);
r.declineRebuy(ps[0]); (()=>{})('5 decline', st(r), 'final', r.viewFor(ps[2].token).tourney.finalTable);
[r, ps] = mk(4); ps[1].rebuys = 2; ps[0].handStartChips = 1030; ps[1].handStartChips = 2160; bust(r, [ps[0], ps[1]], 64); r.rebuy(ps[0]); (()=>{})('5 rebuy', st(r), 'final', r.viewFor(ps[2].token).tourney.finalTable);
// 6 · 4 คน ชิปหมด 3 → หยุด; ไม่มีใครบายอิน → ชนะ
[r, ps] = mk(4); bust(r, [ps[0], ps[1], ps[2]], 9); assert(r.rebuyDecision.ids.length === 3); r.declineRebuy(ps[0]); r.declineRebuy(ps[1]); r.declineRebuy(ps[2]); assert(r.tour.over); (()=>{})('6 ok', st(r));
// 7 · 5 คน A หมด แล้ว B หมด → ไม่หยุด; 8 · C หมดเพิ่ม → หยุด
[r, ps] = mk(5); bust(r, [ps[0]], 5); bust(r, [ps[1]], 6); assert(!r.rebuyDecision, 'ข้อ7'); (()=>{})('7 ok'); bust(r, [ps[2]], 7); assert(r.rebuyDecision.ids.length === 3, 'ข้อ8'); (()=>{})('8 ok');
// 9 · 5 คน หมดพร้อมกัน 2 → ไม่หยุด
[r, ps] = mk(5); bust(r, [ps[0], ps[1]], 5); assert(!r.rebuyDecision); (()=>{})('9 ok');
// 10 · 3 คนสุดท้ายหมด → ตกรอบทันที
[r, ps] = mk(3); bust(r, [ps[0]], 5); assert(ps[0].out && !r.rebuyDecision); (()=>{})('10 ok', st(r));
// 11 · NVS/CR7: สิทธิ์ของ NVS หมดพอดีตาที่ CR7 ชิปหมด → ต้องเข้า popup ด้วย (โอกาสสุดท้าย)
[r, ps] = mk(4); bust(r, [ps[0]], 66); assert(!r.rebuyDecision); r.handNo = 67; r.tourAfterHand(); r.handNo = 68; r.tourAfterHand(); assert(!r.rebuyDecision && !ps[0].out);
bust(r, [ps[1]], 69); assert(r.rebuyDecision && r.rebuyDecision.ids.length === 2 && r.rebuyDecision.ids.includes(ps[0].id), 'ข้อ11 NVS ต้องอยู่ใน popup'); (()=>{})('11 ok', st(r));
r.rebuy(ps[0]); assert(ps[0].chips > 0 && r.rebuyDecision.ids.length === 1); r.declineRebuy(ps[1]); assert(ps[1].out && !ps[0].out && !r.rebuyDecision);
// timeout
[r, ps] = mk(4); bust(r, [ps[0], ps[1]], 5); assert(r.rebuyDecision); r.resolveDecision(); assert(ps[0].out && ps[1].out && r.tour.over === false); (()=>{})('timeout ok', st(r));
console.log('REBUY DECISION TESTS PASSED');
process.exit(0);
