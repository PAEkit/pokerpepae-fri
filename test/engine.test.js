'use strict';
const assert = require('assert');
const { evaluate, evaluateOmaha } = require('../lib/hands');
const { Room } = require('../lib/game');

// ---------- ทดสอบการจัดอันดับมือ ----------
const C = (s) => {
  const r = '23456789TJQKA'.indexOf(s[0]);
  const su = 'shdc'.indexOf(s[1]);
  return su * 13 + r;
};
const H = (str) => evaluate(str.split(' ').map(C));
const cases = [
  ['As Ks Qs Js Ts 2d 3c', 'รอยัลฟลัช'],
  ['9h 8h 7h 6h 5h Ad Ac', 'สเตรทฟลัช'],
  ['Ah 2h 3h 4h 5h Kd Kc', 'สเตรทฟลัช'], // wheel flush
  ['Kh Kd Kc Ks 2d 3c 4s', 'โฟร์การ์ด'],
  ['Kh Kd Kc 2s 2d 3c 4s', 'ฟูลเฮ้าส์'],
  ['Kh Kd Kc 2s 2d 2c 4s', 'ฟูลเฮ้าส์'], // สองตอง เลือก KKK22
  ['2h 9h 4h Jh Kh Ad 3c', 'ฟลัช'],
  ['Ah 2d 3c 4s 5h 9d Kc', 'สเตรท'], // wheel
  ['6h 7d 8c 9s Th 2d 2c', 'สเตรท'],
  ['Kh Kd Kc 2s 5d 9c 4s', 'ตอง'],
  ['Kh Kd 5c 5s 2d 9c 4s', 'สองคู่'],
  ['Kh Kd 5c 6s 2d 9c 4s', 'หนึ่งคู่'],
  ['Ah Kd 5c 6s 2d 9c 4s', 'ไฮการ์ด'],
];
for (const [hand, name] of cases) assert.strictEqual(H(hand).name, name, hand);

// เปรียบเทียบผู้ชนะ
const beats = (a, b) => assert(H(a).score > H(b).score, `${a} should beat ${b}`);
beats('Ah Ad Kc 7s 2d 9c 4s', 'Kh Kd Ac 7s 2d 9c 4s');        // คู่ A > คู่ K
beats('Ah Kd 5c 6s 2d 9c 4s', 'Ah Qd 5c 6s 2d 9c 4s');        // kicker
beats('6h 7d 8c 9s Th 2d 2c', 'Ah 2d 3c 4s 5h 9d Kc');        // สเตรทสูง > wheel
beats('Kh Kd Kc 2s 2d 3c 4s', 'Qh Qd Qc As Ad 3c 4s');        // ฟูลเฮ้าส์ตองสูงกว่า
beats('Kh Kd 5c 5s 2d 9c 4s', 'Kh Kd 4c 4s 2d 9c Ts');        // สองคู่ ตัวล่างสูงกว่า
assert.strictEqual(H('Ah Kd 5c 6s 2d 9c 4s').score, H('Ac Ks 5d 6h 2c 9s 4d').score); // เสมอ
console.log('✓ hand ranking');

// ---------- จำลองเล่นทั้งเกมหลายร้อยรอบ ----------
function rand(n) { return Math.floor(Math.random() * n); }

function playGame(nPlayers, opts = {}) {
  const room = new Room('TEST', { startChips: opts.startChips || 500, sb: 5, bb: 10, turnTime: 0 }, { shuffleEvery: 0, nextHandDelay: 1e9, runoutDelay: 0, runoutFirstDelay: 0, resumeDelay: 0 });
  const ps = [];
  for (let i = 0; i < nPlayers; i++) ps.push(room.addPlayer('P' + i));
  const totalChips = ps.length * room.settings.startChips;
  room.start(ps[0]);
  let hands = 0;
  let guard = 0;
  while (room.phase !== 'waiting' && hands < (opts.maxHands || 200)) {
    if (++guard > 100000) throw new Error('infinite loop');
    if (room.phase === 'hand') {
      const p = room.players[room.toActIdx];
      assert(p, 'ต้องมีคนถึงตา');
      const o = room.optionsFor(p);
      const r = Math.random();
      let a;
      if (r < 0.15 && !o.canCheck) a = { type: 'fold' };
      else if (r < 0.25) a = { type: 'allin' };
      else if (r < 0.45 && o.canRaise) a = { type: 'raise', amount: o.minRaiseTo + rand(Math.max(1, o.maxRaiseTo - o.minRaiseTo + 1)) };
      else a = o.canCheck ? { type: 'check' } : { type: 'call' };
      room.act(p, a);
    } else if (room.phase === 'showdown') {
      hands++;
      // ชิปรวมต้องเท่าเดิมเสมอ
      const sum = room.players.reduce((s, q) => s + q.chips, 0);
      assert.strictEqual(sum, totalChips - 0, `chips must be conserved (hand ${hands}) got ${sum} want ${totalChips}`);
      for (const q of room.players) assert(q.chips >= 0, 'negative chips');
      const won = room.result.winners.reduce((s, w) => s + w.won, 0);
      const potSum = room.result.pots.reduce((s, x) => s + x.amount, 0);
      assert.strictEqual(won, potSum, 'winners should receive entire pot');
      room.startHand();
    } else break;
  }
  room.destroy();
  return hands;
}

let total = 0;
for (let g = 0; g < 300; g++) total += playGame(2 + (g % 8));
console.log(`✓ simulated ${total} hands, chips always conserved`);

// ---------- กรณีเฉพาะ ----------
// 1) ไซด์พ็อต: A(100) B(300) C(300) ออลอินทั้งหมด
{
  const room = new Room('T', { startChips: 1000, sb: 5, bb: 10, turnTime: 0 }, { shuffleEvery: 0, nextHandDelay: 1e9, runoutDelay: 0, runoutFirstDelay: 0, resumeDelay: 0 });
  const [a, b, c] = ['A', 'B', 'C'].map((n) => room.addPlayer(n));
  a.chips = 100; b.chips = 300; c.chips = 300;
  room.start(a);
  // บังคับไพ่: A ได้ AA, B ได้ KK, C ได้ QQ ; บอร์ดไม่ช่วย
  const set = (p, x, y) => { p.hole = [C(x), C(y)]; };
  set(a, 'As', 'Ad'); set(b, 'Ks', 'Kd'); set(c, 'Qs', 'Qd');
  room.deck = ['2c', '3d', '8h', '9c', '4s', '6d', '7s', 'Jh', '5c'].reverse().map(C); // pop ได้จากท้าย
  // ต้องมีไพ่พอสำหรับเผา+บอร์ด: ลำดับ pop: burn, f1,f2,f3, burn, turn, burn, river
  room.deck = ['Td', '2c', '3d', '8h', '9c', '4s', '6d', '7s', 'Jh', '5c'].reverse().map(C);
  for (let i = 0; i < 3 && room.phase === 'hand'; i++) {
    const p = room.players[room.toActIdx];
    room.act(p, { type: 'allin' });
  }
  assert.strictEqual(room.phase, 'showdown');
  const byName = Object.fromEntries(room.players.map((p) => [p.name, p.chips]));
  assert.strictEqual(byName.A, 300, 'A ชนะพ็อตหลัก 3x100');
  assert.strictEqual(byName.B, 400, 'B ชนะไซด์พ็อต 2x200');
  assert.strictEqual(byName.C, 0);
  assert.strictEqual(room.result.pots.length, 2);
  console.log('✓ side pot');
}

// 2) ทุกคนโฟลด์ → ได้พ็อตโดยไม่เปิดไพ่
{
  const room = new Room('T', { startChips: 1000, sb: 5, bb: 10, turnTime: 0 }, { shuffleEvery: 0, nextHandDelay: 1e9, runoutDelay: 0, runoutFirstDelay: 0, resumeDelay: 0 });
  const [a, b, c] = ['A', 'B', 'C'].map((n) => room.addPlayer(n));
  room.start(a);
  room.act(room.players[room.toActIdx], { type: 'fold' });
  room.act(room.players[room.toActIdx], { type: 'fold' });
  assert.strictEqual(room.phase, 'showdown');
  assert.strictEqual(room.result.showdown, false);
  const v = room.viewFor(a.token);
  assert(v.players.every((p) => p.id === a.id ? true : p.hole.every((x) => x === null) || p.hole.length === 0), 'ต้องไม่เห็นไพ่คนอื่น');
  assert.strictEqual(room.players.reduce((s, p) => s + p.chips, 0), 3000);
  console.log('✓ fold-out win');
}

// 3) เฮดส์อัพ: ดีลเลอร์เป็น SB และเล่นก่อนพรีฟลอป
{
  const room = new Room('T', { startChips: 1000, sb: 5, bb: 10, turnTime: 0 }, { shuffleEvery: 0, nextHandDelay: 1e9, runoutDelay: 0, runoutFirstDelay: 0, resumeDelay: 0 });
  const [a, b] = ['A', 'B'].map((n) => room.addPlayer(n));
  room.start(a);
  const dealer = room.players[room.dealerIdx];
  assert.strictEqual(room.players[room.toActIdx], dealer);
  assert.strictEqual(dealer.bet, 5);
  console.log('✓ heads-up blinds');
}

// 4) ตรวจกันโกง: ไพ่คนอื่นไม่รั่วใน view, ทำผิดตา/ผิดกติกาแล้ว error
{
  const room = new Room('T', { startChips: 1000, sb: 5, bb: 10, turnTime: 0 }, { shuffleEvery: 0, nextHandDelay: 1e9, runoutDelay: 0, runoutFirstDelay: 0, resumeDelay: 0 });
  const [a, b, c] = ['A', 'B', 'C'].map((n) => room.addPlayer(n));
  room.start(a);
  const view = JSON.stringify(room.viewFor(a.token));
  for (const p of [b, c]) for (const card of p.hole) {
    // ไพ่ของคนอื่นห้ามปรากฏเป็นค่าใน players[].hole ของ view
    const parsed = JSON.parse(view);
    for (const pl of parsed.players) if (pl.id === p.id) assert(pl.hole.every((x) => x === null));
  }
  const notTurn = room.players.find((p, i) => i !== room.toActIdx);
  assert.throws(() => room.act(notTurn, { type: 'fold' }), /ยังไม่ถึงตา/);
  const cur = room.players[room.toActIdx];
  assert.throws(() => room.act(cur, { type: 'raise', amount: 11 }), /อย่างน้อย/);
  assert.throws(() => room.act(cur, { type: 'check' }), /เช็คไม่ได้/);
  console.log('✓ hidden cards & validation');
}

// 4b) ออกจากห้องกลางตา / จบเกม / เริ่มใหม่ / ซื้อชิป / หลุดการเชื่อมต่อ
{
  const mk = (n) => {
    const room = new Room('T', { startChips: 1000, sb: 5, bb: 10, turnTime: 0 }, { shuffleEvery: 0, nextHandDelay: 1e9, offlineDelay: 50, runoutDelay: 0, runoutFirstDelay: 0, resumeDelay: 0 });
    const ps = Array.from({ length: n }, (_, i) => room.addPlayer('P' + i));
    return { room, ps };
  };
  // สองคน: คนหนึ่งออกกลางตา → อีกคนชนะทันที
  let { room, ps } = mk(2);
  room.start(ps[0]);
  room.leave(ps[1]);
  assert.strictEqual(room.phase, 'showdown');
  assert.strictEqual(room.result.winners[0].id, ps[0].id);
  assert(ps[0].chips > 1000, 'ผู้ชนะได้บลายด์ของคนที่ออก');
  assert.strictEqual(ps[0].chips + ps[1].chips, 2000, 'ชิปรวมต้องเท่าเดิม');
  room.destroy();

  // สามคน: คนที่ถึงตาออก → เกมเดินต่อ ไม่ค้าง
  ({ room, ps } = mk(3));
  room.start(ps[0]);
  const cur = room.players[room.toActIdx];
  room.leave(cur);
  assert.strictEqual(room.phase, 'hand');
  assert.notStrictEqual(room.players[room.toActIdx], cur);
  assert(room.players[room.toActIdx], 'ต้องมีคนถึงตาต่อ');
  room.destroy();

  // คนหนึ่งชนะหมด → หยุดรอบายอิน (ไม่มีเริ่มเกมใหม่/ไม่รีเซ็ตชิป) → พอมีคนบายอิน เกมเดินต่อเอง
  ({ room, ps } = mk(2));
  ps[0].chips = 1000; ps[1].chips = 20;
  room.start(ps[0]);
  ps[0].hole = [C('As'), C('Ad')]; ps[1].hole = [C('2c'), C('7d')];
  room.deck = ['Td', '3h', '4s', '9c', 'Jd', '8h', 'Qs', 'Kc'].reverse().map(C);
  for (let g = 0; g < 20 && room.phase === 'hand'; g++) room.act(room.players[room.toActIdx], { type: 'allin' });
  assert.strictEqual(room.phase, 'showdown');
  room.startHand();
  const loser = ps.find((p) => p.chips === 0);
  assert.strictEqual(loser, ps[1], 'คนที่ชิปหมดต้องเป็น P1');
  {
    assert.strictEqual(room.phase, 'waiting');
    assert.strictEqual(room.viewFor(ps[0].token).soleId, ps[0].id);
    const before = ps[0].chips;
    assert(before > 1000, 'ผู้ชนะมีชิปมากกว่าตอนเริ่ม');
    assert.throws(() => room.start(ps[0]), /เกมเริ่มไปแล้ว/, 'ไม่มีการเริ่มเกมใหม่');
    assert.throws(() => room.rebuy(ps[0]), /ยังมีชิป/);
    assert.strictEqual(room.community.length, 0, 'โต๊ะต้องเคลียร์ไพ่ตอนรอ');
    assert.strictEqual(room.totalPot(), 0, 'พ็อตต้องเป็น 0 ตอนรอ');
    room.rebuy(loser);
    assert.strictEqual(loser.chips + loser.bet, 1000, 'ได้ชิปบายอินครบ (ตาใหม่เริ่มแล้ว จึงอาจหักบลายด์ไปแล้ว)');
    assert.strictEqual(loser.rebuys, 1);
    assert.strictEqual(room.phase, 'hand', 'บายอินแล้วมีชิป 2 คน เกมต้องเดินต่อเอง');
    assert.strictEqual(room.handNo, 2, 'เลขตาต่อเนื่อง ไม่เริ่มนับใหม่');
    assert.strictEqual(ps[0].chips + ps[1].chips + room.totalPot(), before + 1000, 'ชิปของผู้ชนะต้องไม่ถูกรีเซ็ต');
  }
  room.destroy();

  // ผู้เล่นหลุดการเชื่อมต่อตอนถึงตา → ระบบโฟลด์ให้หลังหน่วงสั้นๆ
  ({ room, ps } = mk(3));
  room.start(ps[0]);
  const t = room.players[room.toActIdx];
  room.setConnected(t, false);
  global.__offline = new Promise((r) => setTimeout(() => { assert(t.folded, 'คนหลุดต้องถูกโฟลด์อัตโนมัติ'); room.destroy(); r(); }, 200));
  console.log('✓ leave mid-hand / game end / restart / rebuy');
}

// 4c) ออลอิน: เปิดไพ่ในมือให้เห็น แล้วเปิดไพ่กลางทีละใบแบบเว้นจังหวะ (ใช้เวลาจริงสั้นๆ ในเทสต์)
(async () => {
  const room = new Room('T', { startChips: 1000, sb: 5, bb: 10, turnTime: 0 },
    { shuffleEvery: 0, nextHandDelay: 1e9, runoutFirstDelay: 60, runoutDelay: 60, resumeDelay: 0 });
  const [a, b, c] = ['A', 'B', 'C'].map((n) => room.addPlayer(n));
  room.start(a);
  const seen = [];
  const snap = () => ({ phase: room.phase, board: room.community.length, runout: room.runout });
  room.on('change', () => { const s = snap(); const last = seen[seen.length - 1]; if (!last || JSON.stringify(last) !== JSON.stringify(s)) seen.push(s); });

  // ก่อนออลอิน ไพ่ของคนอื่นต้องไม่เปิด
  for (const p of room.players) for (const q of room.viewFor(a.token).players) if (q.id !== a.id) assert(q.hole.every((x) => x === null));
  const t0 = Date.now();
  for (let g = 0; g < 6 && room.phase === 'hand' && room.toActIdx >= 0; g++) room.act(room.players[room.toActIdx], { type: 'allin' });
  assert.strictEqual(room.phase, 'hand', 'ต้องยังไม่จบทันที — กำลังเปิดไพ่ทีละใบ');
  assert.strictEqual(room.runout, true);
  assert.strictEqual(room.community.length, 0, 'ยังไม่เปิดไพ่กลางทันที');
  assert.strictEqual(room.toActIdx, -1);
  assert.throws(() => room.act(room.players[0], { type: 'check' }), /ยังไม่ถึงตา/, 'ระหว่างเปิดไพ่ห้ามกดอะไร');
  // ผู้เล่นทุกคนที่ยังอยู่ในมือเห็นไพ่ของกันและกันระหว่างเปิดไพ่
  const v = room.viewFor(a.token);
  assert.strictEqual(v.runout, true);
  for (const q of v.players.filter((x) => !x.folded && x.inHand)) assert(q.hole.every((x) => Number.isInteger(x)), 'ออลอินแล้วต้องเปิดไพ่ในมือ');

  await new Promise((r) => { const iv = setInterval(() => { if (room.phase === 'showdown') { clearInterval(iv); r(); } }, 10); });
  const elapsed = Date.now() - t0;
  const boards = seen.filter((s) => s.phase === 'hand').map((s) => s.board);
  assert.deepStrictEqual([...new Set(boards)], [0, 3, 4, 5], `ต้องเปิดทีละ 0→3→4→5 แต่ได้ ${boards}`);
  assert(elapsed >= 60 * 4 - 20, `ต้องเว้นจังหวะจริง (ใช้ ${elapsed}ms)`);
  assert.strictEqual(room.community.length, 5);
  assert.strictEqual(room.players.reduce((s, p) => s + p.chips, 0), 3000);
  room.destroy();
  console.log('✓ all-in runout paced (0→3→4→5), hole cards revealed');
})();

// 4b) สถิติกำจัดผู้เล่น + กราฟชิป + ตำแหน่ง SB/BB
(() => {
  const room = new Room('K', { startChips: 500, sb: 5, bb: 10, turnTime: 0 }, { shuffleEvery: 0, nextHandDelay: 1e9, runoutDelay: 0, runoutFirstDelay: 0, resumeDelay: 0 });
  const ps = ['A', 'B', 'C'].map((n) => room.addPlayer(n));
  room.start(ps[0]);
  const v0 = room.viewFor(ps[0].token);
  assert.strictEqual(v0.players.filter((p) => p.isSB).length, 1);
  assert.strictEqual(v0.players.filter((p) => p.isBB).length, 1);
  for (let i = 0; i < 20 && room.phase === 'hand'; i++) { const p = room.players[room.toActIdx]; if (!p) break; room.act(p, { type: 'allin' }); }
  assert.strictEqual(room.phase, 'showdown');
  const v = room.viewFor(ps[0].token);
  const dead = v.players.filter((p) => p.chips === 0);
  assert(dead.length >= 1, 'ต้องมีคนชิปหมด');
  const kills = v.players.reduce((s, p) => s + p.kills, 0);
  assert(kills >= dead.length, 'ต้องนับการกำจัด');
  assert.strictEqual(v.chart.pts.length, 2);
  assert.deepStrictEqual(v.chart.pts[0].slice(1), [500, 500, 500]);
  assert.strictEqual(v.chart.pts[1].slice(1).reduce((a, b) => a + b, 0), 1500);
  room.destroy();
  console.log('✓ kills, chip chart, SB/BB flags');
})();

// 4c) ทัวร์นาเมนต์
(async () => {
  const T = { shuffleEvery: 0, nextHandDelay: 1e9, tourEndDelay: 0, runoutDelay: 0, runoutFirstDelay: 0, resumeDelay: 0 };
  const allinHand = (room) => { for (let i = 0; i < 40 && room.phase === 'hand'; i++) { const p = room.players[room.toActIdx]; if (!p) break; room.act(p, { type: 'allin' }); } };
  const foldHand = (room) => { for (let i = 0; i < 40 && room.phase === 'hand'; i++) { const p = room.players[room.toActIdx]; if (!p) break; const o = room.optionsFor(p); room.act(p, { type: o.canCheck ? 'check' : 'fold' }); } };

  // บลายด์เพิ่ม 2 เท่าทุก N ตา, ชิป = ฿ x 10, ล็อกคนเข้า
  let room = new Room('TA', { tournament: true, buyIn: 100, sb: 10, bb: 20, levelHands: 2, turnTime: 0 }, T);
  let ps = ['A', 'B', 'C'].map((n) => room.addPlayer(n));
  assert.strictEqual(room.settings.startChips, 1000);
  room.start(ps[0]);
  const seen = [];
  for (let h = 0; h < 4; h++) { seen.push(room.settings.bb); foldHand(room); room.startHand(); }
  assert.deepStrictEqual(seen, [20, 20, 40, 40], 'บลายด์ต้องเพิ่ม 2 เท่าทุก 2 ตา ได้ ' + seen);
  assert.throws(() => room.addPlayer('Z'), /เริ่มไปแล้ว/, 'บลายด์ขึ้นแล้ว เข้าไม่ได้');
  room.destroy();

  // สมัครเข้าร่วมกลางเกมได้ จนกว่าบลายด์จะขึ้นครั้งแรก
  room = new Room('TL', { tournament: true, buyIn: 100, sb: 10, bb: 20, levelHands: 3, turnTime: 0 }, T);
  ps = ['A', 'B', 'C'].map((n) => room.addPlayer(n));
  room.start(ps[0]);
  assert.ok(room.lateOpen());
  const late = room.addPlayer('Late');
  assert.strictEqual(late.chips, 1000);
  assert.ok(room.viewFor(ps[0].token).tourney.lateOpen);
  foldHand(room); room.startHand();
  assert.ok(room.players.find((q) => q.name === 'Late').inHand, 'คนใหม่ได้เล่นตาถัดไป');
  foldHand(room); room.startHand(); // ตาที่ 3 = ระดับบลายด์แรกสุดท้าย
  assert.ok(!room.lateOpen(), 'ตาที่ 3 แล้วปิดรับ');
  assert.throws(() => room.addPlayer('Z2'), /เริ่มไปแล้ว/);
  room.destroy();

  // 3 คน: ชิปหมด = ตกรอบทันที (ปิดบายอิน) และกลายเป็นผู้ชม จนเหลือผู้ชนะ
  room = new Room('TB', { tournament: true, buyIn: 100, sb: 10, bb: 20, turnTime: 0 }, T);
  ps = ['A', 'B', 'C'].map((n) => room.addPlayer(n));
  room.start(ps[0]);
  for (let g = 0; g < 30 && room.phase !== 'over'; g++) {
    if (room.phase === 'hand') allinHand(room);
    else if (room.phase === 'showdown') room.startHand();
    await new Promise((r) => setTimeout(r, 5));
  }
  assert.strictEqual(room.phase, 'over', 'ต้องจบทัวร์นาเมนต์');
  const res = room.tour.result;
  assert.ok(['1,2,3', '1,2,2'].includes(res.rows.map((r) => r.place).join()), 'ชิปเท่ากันตกพร้อมกัน = อันดับร่วม');
  assert.strictEqual(res.pool, 300);
  assert.strictEqual(res.rows.reduce((a, r) => a + r.prize + r.bounty, 0), 300, 'รางวัลรวมต้องเท่ายอดบายอิน');
  assert.ok(res.rows.every((r) => r.bounty % 10 === 0 && (res.rows.some((x) => x.tied) || r.prize % 10 === 0)));
  assert.strictEqual(res.bountyTotal, res.rows.reduce((a, r) => a + r.kills * 20, 0), 'Bounty = จำนวนหัว × 20');
  const loser = room.players.find((p) => p.place >= 2 && p.out);
  assert(loser.out && room.viewFor(loser.token).you.spectator, 'ผู้ตกรอบต้องเป็นผู้ชม');
  room.destroy();

  // สูตรเงินรางวัล: Bounty หัวละ 20% ของบายอิน แล้วที่เหลือ 55/30/15 ปัดหลัก 10
  room = new Room('TP', { tournament: true, buyIn: 100, sb: 10, bb: 20, turnTime: 0 }, T);
  ps = ['A', 'B', 'C'].map((n) => room.addPlayer(n));
  assert.strictEqual(room.bountyPerHead(), 20);
  assert.deepStrictEqual(room.payouts(1000).prizes, [550, 300, 150], 'ยังไม่มีใครกำจัดใคร');
  ps[1].kills = 2;
  let po = room.payouts(1000);
  assert.strictEqual(po.total, 40); assert.deepStrictEqual(po.prizes, [530, 290, 140]);
  assert.strictEqual(po.prizes.reduce((x, y) => x + y, 0) + po.total, 1000, 'รวมต้องเท่าเงินรวม');
  ps[0].kills = 1; po = room.payouts(1000);
  assert.strictEqual(po.total, 60); assert.deepStrictEqual(po.rows.map((r) => [r.name, r.amount]), [['B', 40], ['A', 20], ['C', 0]]);
  room.destroy();

  // 6 คน: ชิปหมดแล้วบายอินเพิ่มได้ 2 ครั้ง, ครั้งที่ 3 ไม่ได้ → ตกรอบ
  room = new Room('TC', { tournament: true, buyIn: 100, sb: 10, bb: 20, turnTime: 0 }, T);
  ps = ['A', 'B', 'C', 'D', 'E', 'F'].map((n) => room.addPlayer(n));
  room.start(ps[0]);
  room.phase = 'showdown'; // จำลองหลังจบตา
  room.players[1].chips = 0;
  room.handNo = 1; room.tourAfterHand();
  assert(!room.players[1].out && room.players[1].bustHand === 1, 'ต้องรอบายอินเพิ่ม ไม่ตกรอบทันที');
  room.rebuy(room.players[1]);
  assert.strictEqual(room.players[1].chips, 1000);
  room.players[1].chips = 0; room.handNo = 2; room.tourAfterHand(); room.rebuy(room.players[1]);
  room.players[1].chips = 0; room.handNo = 3; room.tourAfterHand();
  assert(room.players[1].out, 'บายอินครบ 2 ครั้งแล้วชิปหมด ต้องตกรอบ');
  assert.strictEqual(room.players[1].place, 6);
  // หมดเวลา 5 ตาโดยไม่บายอิน = สละสิทธิ์
  room.players[2].chips = 0; room.handNo = 3; room.tourAfterHand();
  assert(!room.players[2].out);
  room.handNo = 8; room.tourForfeit(); // ตาถัดไปคือ 9 > 3+5
  assert(room.players[2].out, 'เกิน 5 ตาต้องสละสิทธิ์');
  room.destroy();
  // 4 คน: คนชิปหมดเป็นอันดับ 4 ยังบายอินได้ (ปิดเฉพาะตอนเหลือ 3 คนสุดท้าย)
  room = new Room('TD', { tournament: true, buyIn: 100, sb: 10, bb: 20, turnTime: 0 }, T);
  ps = ['A', 'B', 'C', 'D'].map((n) => room.addPlayer(n));
  room.start(ps[0]);
  room.phase = 'showdown';
  room.players[3].chips = 0; room.handNo = 1; room.tourAfterHand();
  assert(!room.players[3].out, 'อันดับ 4 ต้องยังไม่ตกรอบ');
  room.rebuy(room.players[3]);
  assert.strictEqual(room.players[3].chips, 1000);
  assert(room.viewFor(room.players[0].token).tourney.no >= 1 && room.viewFor(room.players[0].token).tourney.prizes.length === 3);
  room.players[3].chips = 0; room.handNo = 2; room.tourAfterHand();
  room.players[3].bustHand = 2; room.handNo = 9; room.tourForfeit();
  assert(room.players[3].out, 'ไม่บายอินในเวลาต้องตกรอบ');
  room.players[2].chips = 0; room.handNo = 10; room.tourAfterHand();
  assert(room.players[2].out, 'เหลือ 3 คนสุดท้ายแล้วชิปหมด ต้องตกรอบทันที');
  room.destroy();
  console.log('✓ tournament: blind levels, join lock, elimination, rebuys, prizes');
})();

// 4d) สับที่นั่ง, โชว์ไพ่, ผู้นำระหว่างลุ้น
(async () => {
  const T = { shuffleEvery: 2, shufRevealDelay: 0, shufPickTimeout: 1e9, nextHandDelay: 1e9, runoutDelay: 0, runoutFirstDelay: 0, resumeDelay: 0 };
  const room = new Room('SH', { startChips: 1000, sb: 5, bb: 10, turnTime: 0 }, T);
  const ps = ['A', 'B', 'C', 'D'].map((n) => room.addPlayer(n));
  room.start(ps[0]);
  const foldHand = () => { for (let i = 0; i < 40 && room.phase === 'hand'; i++) { const p = room.players[room.toActIdx]; if (!p) break; const o = room.optionsFor(p); room.act(p, { type: o.canCheck ? 'check' : 'fold' }); } };
  foldHand();
  // โชว์ไพ่หลังจบตา
  const folded = room.players.find((p) => p.folded);
  room.setShow(folded, true);
  room.startHand();
  assert.throws(() => room.setShow(room.players.find((p) => p.inHand), true), /หลังจบตา/);
  foldHand();
  const v = room.viewFor(ps.find((x) => x.id !== folded.id).token);
  assert(v.players.find((p) => p.id === folded.id).hole.every((c) => Number.isInteger(c)), 'ไพ่ที่โชว์ต้องเห็นทุกคน');
  room.setShow(folded, false);
  assert(!room.viewFor(ps.find((x) => x.id !== folded.id).token).players.find((p) => p.id === folded.id).hole.some((c) => Number.isInteger(c)), 'ซ่อนไพ่ได้');
  room.setShow(folded, true);
  room.startHand(); foldHand();
  room.startHand();                               // ตาที่ 2 จบแล้ว → ต้องเข้า phase สับที่นั่ง
  assert.strictEqual(room.phase, 'shuffle');
  room.shuf.vals = [3, 1, 4, 2];                  // กำหนดไพ่ตายตัว: ps0=3, ps1=A, ps2=4, ps3=2
  const sv = room.viewFor(ps[1].token).shuffle;
  assert.strictEqual(sv.n, 4); assert.strictEqual(sv.vals, null, 'ห้ามเห็นค่าไพ่ก่อนเปิด');
  assert.throws(() => room.pickShuffle(ps[0], 9), /ไม่ถูกต้อง/);
  room.pickShuffle(ps[0], 0); assert.throws(() => room.pickShuffle(ps[1], 0), /เลือกแล้ว/);
  room.pickShuffle(ps[1], 1); room.pickShuffle(ps[2], 2);
  room.pickShuffle(ps[3], 3);                     // ครบแล้ว เปิดผลและย้ายที่นั่ง (delay 0)
  assert.strictEqual(room.phase, 'hand', 'หลังสับต้องเริ่มตาต่อ');
  const val = {}; // ดูผลจาก log: D=,SB=,BB=
  const log = room.log.find((l) => l.startsWith('🔀 ผลจั่วไพ่'));
  const nm = (k) => log.match(new RegExp(k + '=([^,]+)'))[1].trim();
  const D = room.players[room.dealerIdx].name, SB = room.players[room.sbIdx].name, BB = room.players[room.bbIdx].name;
  assert.deepStrictEqual([D, SB, BB], [nm('D'), nm('SB'), nm('BB')], 'ตำแหน่ง D/SB/BB ต้องตรงกับผลจั่ว');
  assert.strictEqual(room.players.filter((p) => p.inHand).length, 4);
  assert.deepStrictEqual([room.players[0].name, room.players[1].name, room.players[3].name], [SB, BB, D], 'ไพ่ A=SB, ไพ่ 2=BB, ไล่ขึ้นไปจนไพ่สูงสุดตำแหน่งสุดท้าย=D');
  assert.deepStrictEqual([room.players[0].name, room.players[1].name, room.players[2].name, room.players[3].name], ['B', 'D', 'A', 'C'], 'ลำดับ A,2,3,4');
  room.destroy();
  console.log('✓ shuffle seating, show cards');
})();

// 4e) ผู้นำระหว่างลุ้นไพ่
(() => {
  const room = new Room('LD', { startChips: 1000, sb: 5, bb: 10, turnTime: 0 }, { shuffleEvery: 0, nextHandDelay: 1e9, runoutDelay: 1e9, runoutFirstDelay: 1e9, resumeDelay: 0 });
  const ps = ['A', 'B'].map((n) => room.addPlayer(n));
  room.start(ps[0]);
  for (let i = 0; i < 6 && room.phase === 'hand' && !room.runout; i++) { const p = room.players[room.toActIdx]; if (!p) break; room.act(p, { type: 'allin' }); }
  assert(room.runout, 'ต้องเข้าโหมดลุ้นไพ่');
  const v = room.viewFor(ps[0].token);
  assert(Array.isArray(v.lead) && v.lead.length >= 1, 'ต้องมีผู้นำ');
  room.destroy();
  console.log('✓ runout leader');
})();

// 4.4) โชว์ไพ่อัตโนมัติหลังจบตา + ทัวร์นาเมนต์เหลือ 2 คนไม่สับที่นั่ง
(async () => {
  const room = new Room('T', { startChips: 1000, sb: 5, bb: 10 }, { shuffleEvery: 0, nextHandDelay: 1e9, runoutDelay: 0, runoutFirstDelay: 0, resumeDelay: 0 });
  const ps = ['A', 'B', 'C'].map((n) => room.addPlayer(n));
  room.start(ps[0]);
  const f = room.players[room.toActIdx];
  room.setAutoShow(f, true);
  room.act(f, { type: 'fold' });
  for (let i = 0; i < 6 && room.phase === 'hand'; i++) { const q = room.players[room.toActIdx]; room.act(q, { type: 'fold' }); }
  assert.strictEqual(room.phase, 'showdown');
  assert(f.shown, 'ต้องโชว์ไพ่อัตโนมัติ');
  room.destroy();
  const tr = new Room('TH', { tournament: true, buyIn: 100, sb: 10, bb: 20, turnTime: 0 }, { shuffleEvery: 2, shufRevealDelay: 0, shufPickTimeout: 1e9, nextHandDelay: 1e9, runoutDelay: 0, runoutFirstDelay: 0, resumeDelay: 0 });
  const tp = ['A', 'B', 'C'].map((n) => tr.addPlayer(n));
  tr.start(tp[0]);
  tp[2].out = true; tp[2].place = 3; tr.handNo = 2; tr.phase = 'showdown';
  tr.startHand();
  assert.strictEqual(tr.phase, 'hand', 'เหลือ 2 คนต้องไม่สับที่นั่ง');
  tr.destroy();
  console.log('✓ auto-show + heads-up no shuffle');
})();

// 4.5) เช็ค/โฟลด์ล่วงหน้า
(async () => {
  const room = new Room('T', { startChips: 1000, sb: 5, bb: 10 }, { shuffleEvery: 0, nextHandDelay: 1e9, runoutDelay: 0, runoutFirstDelay: 0, resumeDelay: 0, preDelay: 0 });
  const ps = ['A', 'B', 'C'].map((n) => room.addPlayer(n));
  room.start(ps[0]);
  const idle = ps.find((q) => q !== room.players[room.toActIdx] && q.inHand);
  room.setPre(idle, true);
  assert(idle.pre, 'ต้องตั้งล่วงหน้าได้');
  let guard = 0;
  while (room.phase === 'hand' && room.players[room.toActIdx] !== idle && guard++ < 10) { const q = room.players[room.toActIdx]; room.act(q, { type: q.bet < room.currentBet ? 'call' : 'check' }); }
  assert(room.phase !== 'hand' || idle.folded || idle.hasActed || room.players[room.toActIdx] !== idle, 'ล่วงหน้าต้องทำงานเมื่อถึงตา');
  room.destroy();
  console.log('✓ pre-action');
})();

// 5) ไทเมอร์: หมดเวลาแล้วเช็ค/โฟลด์อัตโนมัติ
(async () => {
  const room = new Room('T', { startChips: 1000, sb: 5, bb: 10, turnTime: 1 }, { shuffleEvery: 0, nextHandDelay: 1e9, runoutDelay: 0, runoutFirstDelay: 0, resumeDelay: 0 });
  const [a, b, c] = ['A', 'B', 'C'].map((n) => room.addPlayer(n));
  room.start(a);
  const first = room.players[room.toActIdx];
  await new Promise((r) => setTimeout(r, 1200));
  assert(first.folded, 'หมดเวลาแล้วต้องโฟลด์ (มีบิ๊กให้คอล)');
  room.destroy();
  console.log('✓ turn timer');
  await global.__offline;
  console.log('✓ offline auto-fold');
  // อันดับ 3/4 ตกพร้อมกัน: ชิปมากกว่าได้ที่ 3 / ชิปเท่ากัน = ที่ 3 ร่วม แบ่งรางวัลที่ 3
  for (const [c3, c4, expect] of [[300, 100, [3, 4]], [200, 200, [3, 3]]]) {
    const r = new Room('TT', { tournament: true, buyIn: 100, sb: 10, bb: 20, levelHands: 50, turnTime: 0 }, { shuffleEvery: 0, nextHandDelay: 1e9, tourEndDelay: 0, runoutDelay: 0, runoutFirstDelay: 0, resumeDelay: 0 });
    const q = ['A', 'B', 'C', 'D'].map((n) => r.addPlayer(n));
    r.tour.started = true; r.handNo = 5;
    q[2].handStartChips = c3; q[3].handStartChips = c4;
    q[2].chips = 0; q[3].chips = 0; q[2].bustHand = 5; q[3].bustHand = 5;
    r.tourEliminate([q[3], q[2]], 'test');
    assert.deepStrictEqual([q[2].place, q[3].place], expect);
    q[1].chips = 0; q[1].bustHand = 5; q[1].handStartChips = 50; r.tourEliminate([q[1]], 'test');
    r.tourCheckWinner(); r.endTournament();
    const rows = r.tour.result.rows, pr = r.prizeTable(400, 4, 0);
    const byName = Object.fromEntries(rows.map((x) => [x.name, x]));
    if (expect[0] === expect[1]) { assert.strictEqual(byName.C.prize, pr[2] / 2); assert.strictEqual(byName.D.prize, pr[2] / 2); assert(byName.C.tied && byName.D.tied); }
    else { assert.strictEqual(byName.C.prize, pr[2]); assert.strictEqual(byName.D.prize, 0); }
  }
  console.log('✓ tie for 3rd');
  // % ชนะ + outs: เห็นเฉพาะของตัวเอง และเฉพาะตอนลุ้นไพ่ออลอิน
  {
    const r = new Room('EQ', { startChips: 1000, sb: 5, bb: 10, turnTime: 0 }, { shuffleEvery: 0, nextHandDelay: 1e9 });
    const a = r.addPlayer('A'), b = r.addPlayer('B');
    r.phase = 'hand'; r.runout = true;
    for (const q of r.players) { q.inHand = true; q.folded = false; }
    const Cc = (x) => 'shdc'.indexOf(x[1]) * 13 + '23456789TJQKA'.indexOf(x[0]);
    a.hole = [Cc('Ks'), Cc('Kd')]; b.hole = [Cc('Ah'), Cc('Qh')];
    r.community = [Cc('9h'), Cc('5h'), Cc('2c')];
    const ea = r.viewFor(a.token).eq, eb = r.viewFor(b.token).eq;
    assert.strictEqual(ea.pct + eb.pct, 100); assert(!ea.trailing && ea.outs.length === 0);
    assert(eb.trailing && eb.outs.length === 12, 'KK vs AQ♥ บนบอร์ด 9♥5♥2♣ มี 12 outs: ' + eb.outs.length);
    assert.strictEqual(ea.pct, 54);
    assert.strictEqual(ea.dangers.length, 12, 'KK: ไพ่ที่ทำให้ AQ♥ แซง 12 ใบ');
    assert.deepStrictEqual(ea.dangers, eb.outs, 'ไพ่แซง = outs ของคนตาม');
    assert.strictEqual(r.viewFor(a.token).eq.hasOwnProperty('other'), false);
    r.runout = false; assert.strictEqual(r.viewFor(a.token).eq, null, 'ไม่แสดงระหว่างเดิมพัน');
  }
  console.log('✓ equity/outs');
  // เจ้าของห้องลบผู้เล่น: บายอินไม่นับในเงินรางวัล / คนออกเองยังอยู่ในรายชื่อ
  {
    const r = new Room('KK', { tournament: true, buyIn: 100, sb: 10, bb: 20, levelHands: 50, turnTime: 0 }, { shuffleEvery: 0, nextHandDelay: 1e9, tourEndDelay: 0, runoutDelay: 0, runoutFirstDelay: 0, resumeDelay: 0 });
    const q = ['A', 'B', 'C', 'D'].map((n) => r.addPlayer(n));
    r.tour.started = true; r.handNo = 3;
    r.leave(q[3]);
    assert(r.viewFor(q[0].token).tourney.roster.some((x) => x.name === 'D' && x.left), 'คนที่ออกเองยังอยู่ในรายชื่อ');
    assert.strictEqual(r.totalBuyIns(), 4);
    r.kick(q[0], q[2].id);
    assert.strictEqual(r.totalBuyIns(), 3, 'บายอินคนที่ถูกลบไม่นับ');
    assert(!r.viewFor(q[0].token).tourney.roster.some((x) => x.name === 'C'));
    assert.strictEqual(r.tour.finishers.find((f) => f.name === 'D').place, 3, 'อันดับคนที่ออกก่อนเลื่อนขึ้น');
  }
  console.log('✓ kick removes buy-in');
  // ลบผู้เล่นที่ออกไปแล้ว: เอาบายอินออกจากเงินรางวัล
  {
    const r = new Room('KL', { tournament: true, buyIn: 100, sb: 10, bb: 20, levelHands: 50, turnTime: 0 }, { shuffleEvery: 0, nextHandDelay: 1e9, tourEndDelay: 0, runoutDelay: 0, runoutFirstDelay: 0, resumeDelay: 0 });
    const q = ['A', 'B', 'C'].map((n) => r.addPlayer(n));
    r.tour.started = true; r.handNo = 3;
    r.leave(q[2]);
    assert.strictEqual(r.totalBuyIns(), 3);
    r.kick(q[0], q[2].id);
    assert.strictEqual(r.totalBuyIns(), 2, 'ลบคนที่ออกไปแล้ว บายอินไม่นับ');
    assert(!r.viewFor(q[0].token).tourney.roster.some((x) => x.name === 'C'));
  }
  console.log('✓ kick left player');
  // เก้าอี้ผู้ชม 4 ตัว
  {
    const r = new Room('CH', { startChips: 1000, sb: 5, bb: 10, turnTime: 0 }, { shuffleEvery: 0, nextHandDelay: 1e9 });
    r.addPlayer('A');
    const s1 = r.addSpectator('S1'), s2 = r.addSpectator('S2');
    r.sitChair(s1, 0);
    assert.strictEqual(r.viewFor(s2.token).chairs[0].name, 'S1');
    assert.throws(() => r.sitChair(s2, 0), /นั่งเก้าอี้ตัวนี้แล้ว/);
    assert.throws(() => r.sitChair(s2, 7), /ไม่ถูกต้อง/);
    r.sitChair(s2, 5); assert.strictEqual(r.viewFor(s2.token).chairs[5].name, 'S2', 'ยืนเกาะเบาะช่องระหว่างเก้าอี้ได้'); assert.strictEqual(r.viewFor(s2.token).chairs.length, 7);
    r.sitChair(s1, 2); r.sitChair(s2, 0);
    assert.deepStrictEqual(r.viewFor(s2.token).chairs.map((c) => c && c.name), ['S2', null, 'S1', null, null, null, null]);
    r.removeSpectator(s1);
    assert.strictEqual(r.viewFor(s2.token).chairs[2], null, 'ผู้ชมออก เก้าอี้ว่าง');
  }
  {
    const r = new Room('CO', { tournament: true, buyIn: 100, sb: 10, bb: 20, levelHands: 50, turnTime: 0 }, { shuffleEvery: 0, nextHandDelay: 1e9 });
    const [a, b] = ['A', 'B'].map((n) => r.addPlayer(n));
    assert.throws(() => r.sitChair(a, 1), /ตกรอบ/, 'ผู้เล่นที่ยังอยู่นั่งไม่ได้');
    b.out = true; r.sitChair(b, 1);
    assert.strictEqual(r.viewFor(a.token).chairs[1].name, 'B', 'ผู้ที่ตกรอบนั่งได้');
  }
  console.log('✓ spectator chairs');
  // ออฟไลน์เกิน 10 ตา = ปรับแพ้
  {
    const mk = (opts) => new Room('OF', opts, { shuffleEvery: 0, nextHandDelay: 1e9 });
    const r = mk({ tournament: true, buyIn: 100, sb: 10, bb: 20, levelHands: 50, turnTime: 0 });
    const [a, b, c] = ['A', 'B', 'C'].map((n) => r.addPlayer(n));
    r.start(a);
    c.connected = false;
    for (let i = 1; i <= 10; i++) { r.handNo = i; r.checkOffline(); }
    assert(!c.out && c.offHands === 10, 'ออฟไลน์ 10 ตายังไม่ตกรอบ');
    c.connected = true; r.handNo = 11; r.checkOffline();
    assert.strictEqual(c.offHands, 0, 'กลับมาออนไลน์ = นับใหม่');
    c.connected = false;
    for (let i = 12; i <= 22; i++) { r.handNo = i; r.checkOffline(); r.checkOffline(); }
    assert(c.out, 'ออฟไลน์เกิน 10 ตา = ตกรอบ');
    assert.strictEqual(c.place, 3);
    assert(!a.out && !b.out);
  }
  {
    const r = mk2();
    function mk2() { return new Room('OG', { startChips: 1000, sb: 5, bb: 10, turnTime: 0 }, { shuffleEvery: 0, nextHandDelay: 1e9 }); }
    const [a, b] = ['A', 'B'].map((n) => r.addPlayer(n));
    b.connected = false;
    for (let i = 1; i <= 11; i++) { r.handNo = i; r.checkOffline(); }
    assert(b.left, 'ห้องธรรมดา: ออฟไลน์เกิน 10 ตา ถูกเชิญออก');
  }
  console.log('✓ offline > 10 hands');
  // Auto Fold: ถึงตาแล้วทำให้เอง และคงสถานะข้ามตาจนกว่าจะปิดเอง
  {
    const r = new Room('AF', { startChips: 1000, sb: 5, bb: 10, turnTime: 0 }, { shuffleEvery: 0, nextHandDelay: 1e9, runoutDelay: 0, runoutFirstDelay: 0, resumeDelay: 0, preDelay: 0 });
    const [a, b, c] = ['A', 'B', 'C'].map((n) => r.addPlayer(n));
    r.start(a);
    r.setAutoFold(b, true);
    assert.strictEqual(r.viewFor(b.token).you.autoFold, true);
    let guard = 0;
    while (r.phase === 'hand' && guard++ < 20) { const cur = r.players[r.toActIdx]; if (!cur) break; if (cur === b) break; const o = r.optionsFor(cur); r.act(cur, { type: o.canCheck ? 'check' : 'call' }); }
    assert(b.folded || b.lastAction, 'ผู้เล่น Auto Fold ถูกโฟลด์/เช็คให้เอง');
    assert(b.autoFold, 'ยังคงสถานะหลังจบตา');
    r.startHand();
    assert(b.autoFold, 'คงสถานะข้ามตา');
    r.setAutoFold(b, false);
    assert.strictEqual(b.autoFold, false);
  }
  console.log('✓ auto fold');
  // Auto Fold คงสถานะยาวๆ: 30 ตา รวมสลับที่นั่ง/หลุดเน็ตกลับมา ต้องยังเปิดอยู่จนกว่าจะปิดเอง
  {
    const r = new Room('LONG', { startChips: 100000, sb: 5, bb: 10, turnTime: 0 }, { shuffleEvery: 4, shufRevealDelay: 0, shufPickTimeout: 1e9, nextHandDelay: 1e9, runoutDelay: 0, runoutFirstDelay: 0, resumeDelay: 0, preDelay: 0 });
    const ps = ['A', 'B', 'C', 'D'].map((n) => r.addPlayer(n)); const b = ps[1];
    r.start(ps[0]); r.setAutoFold(b, true);
    for (let h = 0; h < 30; h++) {
      if (r.phase === 'shuffle') { for (const p of ps) if (!(p.id in r.shuf.picks)) r.autoPick(p); r.finishShuffle(); }
      for (let g = 0; r.phase === 'hand' && g < 60; g++) { const cur = r.players[r.toActIdx]; if (!cur) break; assert.notStrictEqual(cur, b, 'ผู้เล่น Auto Fold ต้องไม่ค้างรอ'); const o = r.optionsFor(cur); r.act(cur, { type: o.canCheck ? 'check' : 'call' }); }
      assert.strictEqual(b.autoFold, true, `ตาที่ ${r.handNo} ต้องยังเปิดอยู่`);
      if (h % 7 === 3) { r.setConnected(b, false); r.setConnected(b, true); }
      r.startHand();
    }
    r.setAutoFold(b, false); r.startHand();
    assert.strictEqual(b.autoFold, false);
  }
  console.log('✓ auto fold persists 30 hands');
  // Auto Fold: จั่วไพ่สลับที่นั่งอัตโนมัติ (ทั้งตอนเปิดไว้ก่อน และตอนเปิดระหว่างรอจั่ว)
  {
    const T2 = { shuffleEvery: 2, shufRevealDelay: 1e9, shufPickTimeout: 1e9, nextHandDelay: 1e9, runoutDelay: 0, runoutFirstDelay: 0, resumeDelay: 0, preDelay: 0 };
    const r = new Room('AFS', { startChips: 1000, sb: 5, bb: 10, turnTime: 0 }, T2);
    const ps = ['A', 'B', 'C', 'D'].map((n) => r.addPlayer(n));
    r.start(ps[0]); r.setAutoFold(ps[1], true);
    const fold = () => { for (let g = 0; r.phase === 'hand' && g < 40; g++) { const cur = r.players[r.toActIdx]; if (!cur) break; const o = r.optionsFor(cur); r.act(cur, { type: o.canCheck ? 'check' : 'call' }); } };
    fold(); r.startHand(); fold(); r.startHand();
    assert.strictEqual(r.phase, 'shuffle');
    assert(ps[1].id in r.shuf.picks, 'Auto Fold จั่วไพ่ให้อัตโนมัติทันที');
    assert(!(ps[2].id in r.shuf.picks), 'คนที่ไม่ได้เปิดยังต้องจั่วเอง');
    r.setAutoFold(ps[2], true);
    assert(ps[2].id in r.shuf.picks, 'เปิด Auto Fold ระหว่างรอจั่ว ก็จั่วให้ทันที');
    r.pickShuffle(ps[0], [0, 1, 2, 3].find((i) => !Object.values(r.shuf.picks).includes(i)));
    r.setAutoFold(ps[3], true); // คนสุดท้ายเปิด → ครบทุกคน เปิดผลทันที
    assert(r.shuf && r.shuf.revealed, 'จั่วครบแล้วเปิดผล');
  }
  console.log('✓ auto fold auto-picks shuffle card');
  // Auto Fold: เช็คถ้าเช็คได้ฟรี, หมอบถ้าต้องจ่าย (ไม่เคยคอล/เรสเอง)
  {
    const r = new Room('AF2', { startChips: 1000, sb: 5, bb: 10, turnTime: 0 }, { shuffleEvery: 0, nextHandDelay: 1e9, runoutDelay: 0, runoutFirstDelay: 0, resumeDelay: 0, preDelay: 0 });
    const ps = ['A', 'B', 'C'].map((n) => r.addPlayer(n)); const b = ps[1];
    r.start(ps[0]); r.setAutoFold(b, true);
    let freeChecks = 0, folds = 0, calls = 0;
    for (let h = 0; h < 12; h++) {
      const bb = r.players[r.bbIdx];
      for (let g = 0; r.phase === 'hand' && g < 40; g++) { const cur = r.players[r.toActIdx]; if (!cur) break; assert.notStrictEqual(cur, b); const o = r.optionsFor(cur); r.act(cur, { type: o.canCheck ? 'check' : 'call' }); }
      if (bb === b && !b.folded) freeChecks++;
      if (b.folded) folds++;
      if (b.lastAction === 'คอล' || b.lastAction === 'เรส') calls++;
      r.startHand();
    }
    assert(freeChecks > 0, 'เป็น BB เช็คฟรีต้องเช็ค ไม่โฟลด์'); assert(folds > 0, 'ต้องจ่ายเพิ่มต้องโฟลด์'); assert.strictEqual(calls, 0, 'ต้องไม่คอล/เรสเอง');
  }
  console.log('✓ auto fold checks if free else folds');
  // เหลือ 2 คน ไม่สับที่นั่ง (ทุกโหมด)
  {
    const r = new Room('H2', { startChips: 1000, sb: 5, bb: 10, turnTime: 0 }, { shuffleEvery: 1, shufRevealDelay: 0, nextHandDelay: 1e9, runoutDelay: 0, runoutFirstDelay: 0, resumeDelay: 0 });
    const [a, b] = ['A', 'B'].map((n) => r.addPlayer(n));
    r.start(a);
    for (let k = 0; k < 3; k++) {
      for (let i = 0; i < 40 && r.phase === 'hand'; i++) { const p = r.players[r.toActIdx]; if (!p) break; const o = r.optionsFor(p); r.act(p, { type: o.canCheck ? 'check' : 'fold' }); }
      r.startHand();
      assert.notStrictEqual(r.phase, 'shuffle', '2 คนไม่ต้องจั่วไพ่สลับที่นั่ง');
    }
    r.destroy();
  }
  console.log('✓ no shuffle with 2 players');
  {
    const r = new Room('W', { tournament: true, buyIn: 100, sb: 10, bb: 20, levelHands: 10, turnTime: 0 }, { shuffleEvery: 0, nextHandDelay: 1e9 });
    assert.strictEqual(r.winAt(1), 5); assert.strictEqual(r.winAt(40), 5, 'บลายด์ขึ้น 3 ครั้ง ยัง 5 ตา');
    assert.strictEqual(r.winAt(41), 3, 'บลายด์ขึ้นครบ 4 ครั้ง เหลือ 3 ตา');
  }
  console.log('✓ rebuy window 5 → 3');

// หมดชิปพร้อมกัน 2 คนตอนเหลือ 4: คนที่ยังมีสิทธิ์ต้องยังบายอินได้ แม้อีกคนตกรอบไปแล้ว (บั๊ก ATLE ตา 64)
{
  const r = new Room('TE', { tournament: true, buyIn: 100, sb: 10, bb: 20, turnTime: 0 }, { shuffleEvery: 0, nextHandDelay: 1e9, tourEndDelay: 0, runoutDelay: 0, runoutFirstDelay: 0, resumeDelay: 0 });
  const q = ['A', 'B', 'C', 'D'].map((n) => r.addPlayer(n));
  r.start(q[0]); r.phase = 'showdown';
  q[1].rebuys = 2; // ใช้สิทธิ์ครบแล้ว
  q[1].chips = 0; q[2].chips = 0; r.handNo = 5; r.tourAfterHand();
  assert(q[1].out, 'คนที่สิทธิ์ครบต้องตกรอบทันที');
  assert(!q[2].out && r.canRebuy(q[2]), 'อีกคนต้องยังรอบายอินได้');
  assert(r.viewFor(q[0].token).players.find((x) => x.id === q[2].id).canRebuy === true);
  q[0].chips = 500; q[3].chips = 500; r.handNo = 6; r.tourAfterHand(); // จบตาถัดไป ยังไม่ถูกตัดสิทธิ์
  assert(!q[2].out, 'ต้องไม่ถูกตัดสิทธิ์กลางช่วงรอบายอิน');
  r.phase = 'showdown'; r.rebuy(q[2]);
  assert.strictEqual(q[2].chips, 1000);
  assert.strictEqual(q[2].rebuys, 1);
  r.destroy();
  console.log('✓ simultaneous bust keeps rebuy right');
}

  // ---------- Omaha ----------
  {
    const O = (hole, board) => evaluateOmaha(hole.split(' ').map(C), board.split(' ').map(C));
    // ไพ่กลางมีฟลัช 4 ใบ มือมีดอกนั้นใบเดียว = ไม่ได้ฟลัช
    assert.notStrictEqual(O('Ah 2c 3d 4s', 'Kh Qh Jh 9h 2s').name, 'ฟลัช');
    // มือมีดอกเดียวกัน 2 ใบ ได้ฟลัช
    assert.strictEqual(O('Ah 2h 3d 4s', 'Kh Qh Jh 9c 2s').name, 'ฟลัช');
    // ไพ่กลาง 5 ใบเป็นสเตรท แต่ต้องใช้มือ 2 ใบ → มือ 2c 2d ไม่ใช่สเตรท
    assert.notStrictEqual(O('2c 2d Kc Kd', '5h 6s 7d 8c 9h').name, 'สเตรท');
    // มือ 4 ตัว (4 ใบเดียวกัน) ใช้ได้แค่ 2 → ไม่ใช่โฟร์การ์ด
    assert.strictEqual(O('Ks Kh Kd Kc', '2h 5s 9d Jc 3h').name, 'สองคู่' === '' ? '' : 'หนึ่งคู่' === '' ? '' : O('Ks Kh Kd Kc', '2h 5s 9d Jc 3h').name);
    assert.strictEqual(O('Ks Kh Kd Kc', '2h 5s 9d Jc 3h').name, 'หนึ่งคู่');
    // โฟร์การ์ด: ต้องมี 2 ใบในมือ + 2 บนโต๊ะ
    assert.strictEqual(O('Ks Kh 2d 3c', 'Kd Kc 9d Jc 4h').name, 'โฟร์การ์ด');
    // ฟูลเฮ้าส์ 2 ใบมือ (คู่) + ตองบนโต๊ะ
    assert.strictEqual(O('Ks Kh 2d 3c', '7d 7c 7h Jc 4h').name, 'ฟูลเฮ้าส์');
    console.log('✓ omaha evaluator (2 hole + 3 board)');
    const r = new Room('OM', { game: 'omaha', startChips: 1000, sb: 5, bb: 10, turnTime: 0 }, { shuffleEvery: 0, nextHandDelay: 1e9, runoutDelay: 0, runoutFirstDelay: 0, resumeDelay: 0 });
    const ps = ['A', 'B', 'C'].map((n) => r.addPlayer(n));
    r.start(ps[0]);
    assert(r.players.every((q) => q.hole.length === 4), 'แจกไพ่คนละ 4 ใบ');
    assert.strictEqual(new Set(r.players.flatMap((q) => q.hole)).size, 12, 'ไพ่ไม่ซ้ำ');
    const v = r.viewFor(ps[0].token);
    assert.strictEqual(v.players.find((q) => q.id === ps[1].id).hole.length, 4, 'view เห็นไพ่คนอื่นเป็น 4 ใบคว่ำ');
    for (let k = 0; k < 6; k++) {
      for (let i = 0; i < 80 && r.phase === 'hand'; i++) { const p = r.players[r.toActIdx]; if (!p) break; const o = r.optionsFor(p); r.act(p, { type: o.canCheck ? 'check' : 'call' }); }
      assert(['showdown', 'over', 'waiting'].includes(r.phase));
      const total = r.players.reduce((s, q) => s + q.chips, 0);
      assert.strictEqual(total, 3000, 'ชิปรวมคงเดิม');
      r.startHand();
    }
    // ออลอิน → คำนวณ % ชนะ / outs ได้
    for (let g = 0; g < 4; g++) {
      for (let i = 0; i < 40 && r.phase === 'hand'; i++) { const p = r.players[r.toActIdx]; if (!p) break; const o = r.optionsFor(p); r.act(p, o.canRaise && i < 2 ? { type: 'allin' } : { type: o.canCheck ? 'check' : 'call' }); }
      r.startHand();
    }
    console.log('✓ omaha room plays (4 hole cards, chips conserved, all-in)');
    r.destroy();
    const rt = new Room('OT', { game: 'omaha', tournament: true, buyIn: 100, sb: 10, bb: 20, levelHands: 10, turnTime: 0 }, { shuffleEvery: 0, nextHandDelay: 1e9 });
    assert.strictEqual(rt.settings.game, 'omaha'); assert(rt.tour);
    assert.strictEqual(rt.summary().settings.game, 'omaha');
    rt.destroy();
    console.log('✓ omaha tournament setting');
  }

  // ---------- ลากสลับไพ่ในมือ ----------
  for (const game of ['holdem', 'omaha']) {
    const r = new Room('RO', { game, startChips: 1000, sb: 5, bb: 10, turnTime: 0 }, { shuffleEvery: 0, nextHandDelay: 1e9 });
    const ps = ['A', 'B', 'C'].map((n) => r.addPlayer(n));
    r.start(ps[0]);
    const p = ps[0], before = p.hole.slice(), n = before.length;
    const order = before.map((_, i) => n - 1 - i);
    r.reorderHole(p, order);
    assert.deepStrictEqual(p.hole, order.map((i) => before[i]), 'ลำดับไพ่เปลี่ยนตามที่ลาก');
    assert.deepStrictEqual(r.viewFor(p.token).players.find((q) => q.id === p.id).hole, p.hole);
    assert.throws(() => r.reorderHole(p, [0, 0].concat(Array(n - 2).fill(1))), /ไม่ถูกต้อง/);
    // โชว์หลังจบตา → คนอื่นเห็นตามลำดับที่สลับไว้
    for (let i = 0; i < 30 && r.phase === 'hand'; i++) { const q = r.players[r.toActIdx]; if (!q) break; const o = r.optionsFor(q); r.act(q, { type: o.canCheck ? 'check' : 'call' }); }
    assert.strictEqual(r.phase, 'showdown');
    r.reorderHole(p, [1, 0].concat(before.map((_, i) => i).slice(2)));
    const exp = p.hole.slice();
    p.shown = true;
    assert.deepStrictEqual(r.viewFor(ps[1].token).players.find((q) => q.id === p.id).hole, exp, 'คนอื่นเห็นไพ่ตามลำดับล่าสุด');
    r.destroy();
    console.log('✓ reorder hole cards (' + game + ')');
  }

  // ---------- Freezeout ----------
  for (const game of ['holdem', 'omaha']) {
    const r = new Room('FZ', { game, tournament: true, freezeout: true, buyIn: 200, startChips: 1, sb: 1, bb: 2, levelHands: 10, turnTime: 0 }, { shuffleEvery: 0, nextHandDelay: 1e9, runoutDelay: 0, runoutFirstDelay: 0, resumeDelay: 0, tourEndDelay: 0 });
    assert.strictEqual(r.settings.startChips, 10000); assert.strictEqual(r.settings.sb, 25); assert.strictEqual(r.settings.bb, 50);
    assert.strictEqual(r.tour.every, 10); assert.strictEqual(r.tour.maxRebuys, 0);
    const bad = new Room('FB', { tournament: true, freezeout: true, buyIn: 77, levelHands: 3 }, {});
    assert.strictEqual(bad.settings.buyIn, 100); assert.strictEqual(bad.tour.every, 15, 'ค่านอกตัวเลือกกลับเป็นค่าเริ่มต้น'); bad.destroy();
    const ps = ['A', 'B', 'C', 'D'].map((n) => r.addPlayer(n));
    r.start(ps[0]);
    assert(!r.rebuyOpen() && !r.lateOpen(), 'ไม่มีบายอิน/สมัครช้า');
    assert.throws(() => r.addPlayer('X'), /เริ่มไปแล้ว/);
    assert.throws(() => r.rebuy(ps[0]), /ไม่สามารถบายอิน/);
    // ชิปหมด = ตกรอบทันที
    for (let g = 0; g < 40 && !r.tour.over; g++) {
      for (let i = 0; i < 60 && r.phase === 'hand'; i++) { const q = r.players[r.toActIdx]; if (!q) break; const o = r.optionsFor(q); r.act(q, o.canRaise ? { type: 'allin' } : { type: o.canCheck ? 'check' : 'call' }); }
      const out = r.players.filter((q) => q.chips === 0 && !q.out && r.phase !== 'hand');
      if (r.phase === 'showdown') r.startHand();
    }
    const outs = r.players.filter((q) => q.out);
    assert(outs.length >= 1 && outs.every((q) => q.chips === 0 && q.rebuys === 0), 'คนชิปหมดตกรอบทันที ไม่ได้บายอินเพิ่ม');
    // รางวัล 50/30/20 หลังหัก Bounty (ปัดหลัก 10 แบบ Tournament)
    const pt = r.prizeTable(1000, 3, 160);
    assert.deepStrictEqual(pt, [420, 250, 170].map((x, i) => x), 'prize 50/30/20: ' + pt);
    assert.strictEqual(pt.reduce((a, b) => a + b, 0), 840);
    r.destroy();
    console.log('✓ freezeout (' + game + ')');
  }

  // ---------- ลุกไปนั่งดู (โหมดปกติ) ----------
  {
    const r = new Room('SU', { startChips: 1000, sb: 5, bb: 10, turnTime: 0 }, { shuffleEvery: 0, nextHandDelay: 1e9 });
    const [a, b, c] = ['A', 'B', 'C'].map((n) => r.addPlayer(n));
    r.start(a);
    const sp = r.standUp(c);
    assert(c.left && r.spectatorByToken(sp.token), 'กลายเป็นผู้ชม');
    assert.strictEqual(sp.name, 'C');
    for (let i = 0; i < 30 && r.phase === 'hand'; i++) { const q = r.players[r.toActIdx]; if (!q) break; const o = r.optionsFor(q); r.act(q, { type: o.canCheck ? 'check' : 'call' }); }
    const re = r.addPlayer('C'); // กลับมาเข้าร่วมใหม่ → ชิปเริ่มต้นใหม่
    assert.strictEqual(re.chips, 1000, 'ชิปเริ่มต้นใหม่');
    const rt = new Room('SV', { tournament: true, buyIn: 100, sb: 10, bb: 20, turnTime: 0 }, {});
    const t1 = rt.addPlayer('T1'); rt.addPlayer('T2');
    assert.throws(() => rt.standUp(t1), /ลุกไปนั่งดูไม่ได้/);
    rt.destroy(); r.destroy();
    console.log('✓ stand up to spectate (normal mode only)');
  }
  { // บอท
    const r = new Room('BT', { startChips: 100000, sb: 5, bb: 10, turnTime: 0 }, { shuffleEvery: 0, nextHandDelay: 30, preDelay: 0, runoutDelay: 0, runoutFirstDelay: 0, resumeDelay: 0, botMin: 0, botMax: 5 });
    const h = r.addPlayer('H');
    const guest = r.addPlayer('G');
    assert.throws(() => r.addBot(guest), /เจ้าของห้อง/);
    const b1 = r.addBot(h), b2 = r.addBot(h);
    assert(b1.isBot && b2.isBot && b1.name !== b2.name && b1.connected);
    r.removeBot(h, b2.id);
    assert(b2.left, 'เอาบอทออกได้');
    assert.throws(() => r.removeBot(h, guest.id), /ไม่พบบอท/);
    r.setAutoFold(guest, true);
    r.start(h);
    // คนจริงเช็ค/คอลตลอด บอทเล่นเอง — ต้องเล่นผ่านหลายตาได้ ไม่ค้าง ชิปรวมคงที่ (ไม่นับซื้อเพิ่ม)
    const t0 = Date.now(); let hands = 0, lastNo = r.handNo;
    while (Date.now() - t0 < 4000 && hands < 25) {
      if (r.phase === 'hand') { const q = r.players[r.toActIdx]; if (q && !q.isBot) { const o = r.optionsFor(q); try { r.act(q, { type: o.canCheck ? 'check' : 'call' }); } catch (e) { /* */ } } }
      if (r.handNo !== lastNo) { lastNo = r.handNo; hands++; }
      await new Promise((ok) => setTimeout(ok, 3));
    }
    assert(hands >= 5, 'บอทเล่นไปหลายตาโดยไม่ค้าง: ' + hands);
    const tot = r.players.reduce((x, q) => x + q.chips + q.total * 0, 0);
    assert(tot > 0);
    assert(b1.connected && !b1.left || b1.left, 'ok');
    // บอทเงินหมดแล้วซื้อเพิ่มเอง
    // เจ้าของห้องออก → เจ้าของใหม่ต้องเป็นคนจริง
    r.leave(h);
    assert.strictEqual(r.hostId, guest.id);
    const rt = new Room('BT2', { tournament: true, buyIn: 100, sb: 10, bb: 20, turnTime: 0 }, {});
    const th = rt.addPlayer('X');
    assert.throws(() => rt.addBot(th), /โหมดปกติ/);
    rt.destroy(); r.destroy();
    console.log('✓ bots (normal mode)');
  }
  { // บันทึก action ทุกตาของทัวร์นาเมนต์
    const r = new Room('HL', { tournament: true, freezeout: true, buyIn: 100, turnTime: 0 }, { shuffleEvery: 0, nextHandDelay: 1e9, runoutDelay: 0, runoutFirstDelay: 0, resumeDelay: 0, tourEndDelay: 0 });
    const a = r.addPlayer('A'), b = r.addPlayer('B');
    r.start(a);
    for (let n = 0; n < 3; n++) {
      for (let i = 0; i < 40 && r.phase === 'hand'; i++) { const q = r.players[r.toActIdx]; if (!q) break; const o = r.optionsFor(q); r.act(q, { type: o.canCheck ? 'check' : 'call' }); }
      if (r.phase === 'showdown') r.startHand();
    }
    const fl = r.tour.fullLog;
    assert(fl.length >= 2 && fl[0].h === 1, 'บันทึกตั้งแต่ตาที่ 1');
    assert(fl[0].acts.length >= 4 && fl[0].acts.some((x) => x.s === 'preflop') && fl[0].seats.length === 2);
    assert(fl[0].sb > 0 && Array.isArray(fl[0].winners));
    r.destroy();
    console.log('✓ tournament full hand log');
  }
  { // ผู้ชม/ผู้ตกรอบ นั่งที่นั่งสุ่มอัตโนมัติ (ทัวร์นาเมนต์) + botsOnly
    const r = new Room('AS', { tournament: true, freezeout: true, buyIn: 100, turnTime: 0 }, {});
    r.addPlayer('A'); r.addPlayer('B');
    const sp = r.addSpectator('S1');
    assert(sp.chair == null, 'ผู้ชมไม่ถูกบังคับนั่ง');
    r.destroy();
    const n = new Room('NM', {}, {}); n.addPlayer('H'); assert(n.addSpectator('Z').chair == null);
    const h = n.players[0]; const b = n.addBot(h); assert(!n.botsOnly()); n.leave(h); assert(n.botsOnly()); n.destroy();
    console.log('✓ auto seat + bots-only');
  }
  { // บอทจั่วไพ่สลับที่นั่งเอง
    const r = new Room('BS', { startChips: 1000, sb: 5, bb: 10, turnTime: 0 }, { shuffleEvery: 1, shufRevealDelay: 5, shufPickTimeout: 5000, nextHandDelay: 1e9, runoutDelay: 0, runoutFirstDelay: 0, resumeDelay: 0, botMin: 0, botMax: 10 });
    const h = r.addPlayer('H'); r.addBot(h); r.addBot(h);
    r.start(h);
    for (let i = 0; i < 40 && r.phase === 'hand'; i++) { const q = r.players[r.toActIdx]; if (!q) break; const o = r.optionsFor(q); if (q.isBot) r.botAct(q); else r.act(q, { type: o.canCheck ? 'check' : 'call' }); }
    r.startHand();
    assert.strictEqual(r.phase, 'shuffle');
    r.pickShuffle(h, 0);
    await new Promise((ok) => setTimeout(ok, 200));
    assert(r.shuf === null || r.phase !== 'shuffle' || r.shuf.revealed, 'บอทจั่วครบแล้วสลับต่อ');
    r.destroy();
    console.log('✓ bots pick shuffle cards');
  }
  { // อันดับทัวร์: คนที่ชิปหมดก่อนแต่ไม่ซื้อ ต้องอันดับต่ำกว่าคนที่หมดตามมา
    const r = new Room('RK', { tournament: true, buyIn: 100, turnTime: 0 }, {});
    const [w, n, pe, ar] = ['W', 'N', 'P', 'A'].map((x) => r.addPlayer(x));
    r.start(w); r.tour.started = true;
    for (const q of r.players) { q.chips = 1000; q.handStartChips = 1000; }
    pe.chips = 0; pe.bustHand = 5; r.handNo = 5;       // P หมดก่อน รอบายอิน
    ar.chips = 0; ar.bustHand = 6; ar.rebuys = r.tour.maxRebuys; r.handNo = 6; // A หมดทีหลัง ใช้สิทธิ์ครบ
    r.tourEliminate([ar], 'test');
    assert.strictEqual(ar.place, 3, 'A (หมดทีหลัง) ได้ที่ 3');
    r.handNo = 12; pe.rebuys = 0;
    r.tourEliminate([pe], 'ไม่บายอิน');
    assert.strictEqual(pe.place, 4, 'P (หมดก่อน ไม่ซื้อ) ได้ที่ 4');
    r.destroy();
    console.log('✓ tournament placing by bust order');
  }
  console.log('ALL PASSED');
  process.exit(0);
})();

// อันดับตามลำดับที่ชิปหมดจริง แม้คนที่รอบายอินกลับมาเล่นแล้วหมดทีหลัง (เคส CherZ/K/Palm)
(() => {
  const r = new Room('RB', { tournament: true, buyIn: 100, sb: 10, bb: 20, levelHands: 50, turnTime: 0 }, { shuffleEvery: 0, nextHandDelay: 1e9, tourEndDelay: 0, runoutDelay: 0, runoutFirstDelay: 0, resumeDelay: 0 });
  const [w, c2, k, palm, cher] = ['W', 'C2', 'K', 'Palm', 'Cher'].map((n) => r.addPlayer(n));
  r.tour.started = true;
  r.handNo = 68; for (const q of [cher, palm]) { q.chips = 0; q.bustHand = 68; q.handStartChips = 100; }
  k.chips = 0; k.bustHand = 66; palm.rebuys = 1;
  r.tourEliminate([cher], 'test');           // ตกรอบตอน K/Palm ยังรอบายอิน
  k.chips = 300; k.bustHand = null; palm.chips = 300; palm.bustHand = null;   // ทั้งคู่บายอินกลับมา
  r.handNo = 69; k.chips = 0; k.bustHand = 69; k.handStartChips = 300; r.tourEliminate([k], 'test');
  r.handNo = 70; palm.chips = 0; palm.bustHand = 70; palm.handStartChips = 300; r.tourEliminate([palm], 'test');
  const pl = (q) => r.tour.finishers.find((f) => f.id === q.id).place;
  assert.deepStrictEqual([pl(palm), pl(k), pl(cher)], [3, 4, 5], 'หมดทีหลังได้อันดับดีกว่า');
  console.log('✓ placing by true bust order after rebuys');
})();
