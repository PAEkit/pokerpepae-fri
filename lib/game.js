'use strict';
// เอนจินเกม Texas Hold'em (ชิปสมมติ) — ไม่มีแพ็กเกจเสริม
const crypto = require('crypto');
const { EventEmitter } = require('events');
const { evaluate, evaluateOmaha } = require('./hands');

const MAX_PLAYERS = 9;
const OFFLINE_LIMIT = 10; // ออฟไลน์เกินกี่ตาถึงถูกปรับแพ้
const STREETS = ['preflop', 'flop', 'turn', 'river'];

function newDeck() {
  const d = [...Array(52).keys()];
  for (let i = d.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [d[i], d[j]] = [d[j], d[i]];
  }
  return d;
}

const fmt = (n) => n.toLocaleString('en-US');

let tourSeq = 0;
class Room extends EventEmitter {
  constructor(code, settings = {}, timing = {}) {
    super();
    this.code = code;
    this.settings = {
      startChips: clampInt(settings.startChips, 100, 1000000, 1000),
      sb: clampInt(settings.sb, 1, 100000, 10),
      bb: clampInt(settings.bb, 2, 200000, 20),
      turnTime: clampInt(settings.turnTime, 0, 300, 20), // วินาที, 0 = ไม่จำกัด
      game: settings.game === 'omaha' ? 'omaha' : 'holdem', // holdem = ไพ่ในมือ 2 ใบ, omaha = 4 ใบ (ใช้ 2 ใบมือ + 3 ใบกลาง)
      private: !!settings.private, // true = ไม่แสดงในรายการห้อง
    };
    if (this.settings.bb < this.settings.sb) this.settings.bb = this.settings.sb * 2;
    // โหมดทัวร์นาเมนต์: บายอิน ฿ → ชิป (฿1 = 10 ชิป), บลายด์เพิ่ม 2 เท่าทุก N ตา, บายอินเพิ่มได้ 2 ครั้ง ภายใน 5 ตาหลังชิปหมด
    this.tour = null;
    if (settings.tournament) {
      const frz = !!settings.freezeout; // Freezeout: ไม่มีบายอินเพิ่ม แพ้ตกรอบทันที ชิป 10,000 / บลายด์ 25/50 ล็อกค่า
      const buyIn = frz ? ([50, 100, 200, 300, 400, 500].includes(Number(settings.buyIn)) ? Number(settings.buyIn) : 100) : clampInt(settings.buyIn, 10, 100000, 100);
      const every = frz ? (Number(settings.levelHands) === 10 ? 10 : 15) : clampInt(settings.levelHands, 2, 50, 10);
      this.settings.tournament = true;
      this.settings.freezeout = frz;
      this.settings.buyIn = buyIn;
      this.settings.levelHands = every;
      this.settings.startChips = frz ? 10000 : buyIn * 10;
      this.settings.sb = frz ? 25 : clampInt(settings.sb, 1, 100000, 10);
      this.settings.bb = frz ? 50 : clampInt(settings.bb, 2, 200000, this.settings.sb * 2);
      if (this.settings.bb < this.settings.sb) this.settings.bb = this.settings.sb * 2;
      this.tour = {
        started: false, startedAt: null, endedAt: null, over: false,
        baseSB: this.settings.sb, baseBB: this.settings.bb, every,
        maxRebuys: frz ? 0 : 2, window: 5, finishers: [], result: null, initial: 0, no: ++tourSeq,
      };
    }
    this.timing = {
      nextHandDelay: 10000,   // พักหลังจบตา ก่อนเริ่มตาถัดไป
      shuffleEvery: 15,       // สับที่นั่งทุกกี่ตา (0 = ปิด)
      shufPickTimeout: 20000, // เวลาให้จั่วไพ่เลือกที่นั่ง
      shufRevealDelay: 6000,  // โชว์ผลจั่วก่อนย้ายที่นั่ง
      tourEndDelay: 8000,     // ทัวร์นาเมนต์: จบตาสุดท้ายแล้วรอก่อนขึ้นหน้าต่างสรุปผล
      offlineDelay: 5000,
      botMin: 1000,           // บอท: หน่วงก่อนตัดสินใจ (ms)
      botMax: 2500,
      preDelay: 450,          // เช็ค/โฟลด์ล่วงหน้า: หน่วงก่อนทำให้เองเล็กน้อย
      runoutFirstDelay: 2500, // ออลอิน: พักให้เห็นไพ่ในมือก่อนเปิดไพ่กลาง
      runoutDelay: 3500,      // ออลอิน: เว้นจังหวะระหว่างFlop/Turn/River/เปิดไพ่
      resumeDelay: 3000,      // รอบายอิน: มีคนบายอินจนครบ 2 คนแล้ว เริ่มตาใหม่ภายในกี่ ms
      ...timing,
    };

    this.players = [];
    this.hostId = null;
    this.phase = 'lobby'; // lobby | hand | showdown | waiting (เหลือคนมีชิปคนเดียว รอบายอิน)
    this.runout = false;  // true = ไม่มีใครเดิมพันต่อได้แล้ว กำลังเปิดไพ่กลางทีละใบ
    this.runTimer = null;
    this.soleId = null;   // คนที่ครองชิปทั้งโต๊ะ (ตอน waiting)
    this.handNo = 0;
    this.history = []; this.histNames = {}; this.peakChips = 0;
    this.shuf = null; this.shufDoneFor = -1;
    this.dealerIdx = -1;
    this.deck = [];
    this.community = [];
    this.street = 'preflop';
    this.currentBet = 0;
    this.minRaise = this.settings.bb;
    this.toActIdx = -1;
    this.result = null;
    this.handLog = [];
    this.log = [];
    this.chat = [];
    this.chatSeq = 0;
    this.turnDeadline = null;
    this.nextHandAt = null;
    this.rebuyDecision = null; // หน้าต่างเลือกบายอิน (หยุดเกมรอผู้เล่นที่ชิปหมดตอนใกล้ Final Table)
    this.turnTimer = null;
    this.nextTimer = null;
    this.lastActive = Date.now();
    this.seq = 0;
    this.spectators = []; // ผู้ชม: {id, token, name, connected, dropTimer}
  }

  // ---------- ผู้เล่น ----------
  playerByToken(token) { return this.players.find((p) => p.token === token) || null; }
  playerById(id) { return this.players.find((p) => p.id === id) || null; }

  // cid = รหัสประจำเครื่อง: กดเข้าร่วมรัวๆ/เน็ตกระตุก คำขอซ้ำจากเครื่องเดิมจะได้ผู้เล่นคนเดิม ไม่สร้างคนใหม่ (PepaeS 2, 3, ...)
  playerByCid(cid) { return cid ? (this.players.find((p) => p.cid === cid && !p.left) || null) : null; }

  addPlayer(name, token, cid) {
    if (token) {
      const ex = this.playerByToken(token);
      if (ex && !ex.left) { ex.connected = true; this.touch(); return ex; }
    }
    cid = cid ? String(cid).slice(0, 40) : null;
    const dup = this.playerByCid(cid);
    if (dup) { dup.connected = true; this.touch(); return dup; }
    if (this.tour && this.tour.started && !this.lateOpen()) throw new UserError(this.settings.freezeout ? 'Freezeout เริ่มไปแล้ว เข้าร่วมไม่ได้ (เข้าดูอย่างเดียวได้)' : 'ทัวร์นาเมนต์เริ่มไปแล้วและบลายด์ขึ้นแล้ว เข้าร่วมไม่ได้ (เข้าดูอย่างเดียวได้)');
    if (this.players.filter((p) => !p.left).length >= MAX_PLAYERS) throw new UserError('ห้องเต็มแล้ว (สูงสุด 9 คน)');
    name = String(name || '').trim().slice(0, 14) || 'ผู้เล่น';
    const taken = new Set(this.players.filter((p) => !p.left).map((p) => p.name));
    let finalName = name;
    for (let i = 2; taken.has(finalName); i++) finalName = `${name} ${i}`;
    const p = {
      id: 'p' + crypto.randomBytes(3).toString('hex'),
      token: crypto.randomBytes(16).toString('hex'),
      cid,
      name: finalName,
      chips: this.settings.startChips,
      bet: 0, total: 0,
      hole: [], inHand: false, folded: false, allIn: false, hasActed: false,
      connected: true, left: false, lastAction: '', rebuys: 0, kills: 0,
      out: false, chair: null, place: null, bustHand: null, handStartChips: 0, shown: false, pre: null, autoShow: false, autoFold: false,
      voice: null, muted: false, // ห้องเสียง: null | 'talk' | 'listen'
    };
    this.players.push(p);
    if (!this.hostId) this.hostId = p.id;
    this.addLog(this.tour && this.tour.started ? `${p.name} สมัครเข้าร่วมทัวร์นาเมนต์ (ก่อนบลายด์ขึ้น) — เริ่มเล่นตาถัดไป` : `${p.name} เข้าห้อง`);
    this.maybeResume();
    this.touch();
    return p;
  }

  setConnected(p, v) {
    if (p.connected === v) return;
    p.connected = v;
    if (!v) { p.voice = null; p.muted = false; } // หลุดการเชื่อมต่อ = หลุดห้องเสียงด้วย (กลับมาแล้วฝั่งหน้าเว็บจะเข้าใหม่เอง)
    // ถ้าหลุดตอนถึงตาตัวเอง ให้เริ่มนับถอยหลังสั้นๆ
    if (!v && this.phase === 'hand' && this.players[this.toActIdx] === p) this.scheduleTurn();
    this.touch();
  }

  leave(p, force) {
    if (p.left) return;
    // ผู้เล่นที่ออลอินอยู่กลางตา (เช่น รอเปิดไพ่กลาง) ออกจากห้อง: ห้ามโฟลด์ — ไพ่ยังสู้ต่อจนจบตา แล้วค่อยออกจริง
    // (ไม่งั้นผู้ชนะได้พ็อตแบบไม่มีโชว์ดาวน์: ไม่บันทึกไพ่ผู้แพ้ และไม่นับ Bounty)
    if (!force && this.phase === 'hand' && p.inHand && !p.folded && p.allIn) {
      p.leaveAfterHand = true; p.connected = false;
      this.addLog(`${p.name} ออกจากห้อง (ไพ่ออลอินยังสู้ต่อจนจบตา)`);
      this.touch();
      return;
    }
    if (this.tour && p.kicked && !this.tour.over) this.tourRemove(p);
    else if (this.tour && this.tour.started && !this.tour.over && !p.out) this.tourEliminate([p], 'ออกจากห้อง');
    p.left = true;
    p.connected = false;
    this.addLog(`${p.name} ออกจากห้อง`);
    if (this.phase === 'hand' && p.inHand && !p.folded && !force) {
      if (this.players[this.toActIdx] === p) {
        this.applyFold(p);
        this.afterAction();
      } else {
        p.folded = true;
        p.lastAction = 'โฟลด์';
        if (this.contenders().length === 1) this.awardUncontested();
      }
    }
    if (this.hostId === p.id) {
      const next = this.players.find((q) => !q.left && !q.isBot && q.connected) || this.players.find((q) => !q.left && !q.isBot);
      this.hostId = next ? next.id : null;
    }
    if (this.phase !== 'hand') this.players = this.players.filter((q) => !q.left);
    if (this.tour && this.tour.started && this.phase !== 'hand') this.tourCheckWinner();
    if (this.phase === 'shuffle' && this.shuf && !this.shuf.revealed) {
      const el = this.players.filter((q) => q.chips > 0 && !q.out && !q.left);
      if (el.length >= 2) this.beginShuffle(el); else { this.shuf = null; this.shufDoneFor = this.handNo; this.startHand(); }
    }
    this.touch();
  }

  // โหมดปกติ: ลุกจากโต๊ะไปนั่งดูเป็นผู้ชม (ชิปที่เหลือหายไป กลับมาเข้าร่วมใหม่จะได้ชิปเริ่มต้นใหม่)
  standUp(p) {
    if (this.tour) throw new UserError('โหมดทัวร์นาเมนต์/Freezeout ลุกไปนั่งดูไม่ได้');
    if (p.left) throw new UserError('คุณไม่ได้อยู่ที่โต๊ะ');
    const name = p.name;
    this.leave(p);
    const s = this.addSpectator(name);
    this.addLog(`${name} ลุกไปนั่งดู`);
    return s;
  }

  // ---------- บอท (โหมดปกติเท่านั้น) ----------
  addBot(host) {
    if (host.id !== this.hostId) throw new UserError('เฉพาะเจ้าของห้องเท่านั้น');
    if (this.tour) throw new UserError('บอทใช้ได้เฉพาะโหมดปกติ');
    if (this.players.filter((p) => !p.left).length >= MAX_PLAYERS) throw new UserError('ห้องเต็มแล้ว (สูงสุด 9 คน)');
    const used = new Set(this.players.filter((p) => !p.left).map((p) => p.name));
    let n = 1; while (used.has(`🤖 บอท ${n}`)) n++;
    const p = this.addPlayer(`🤖 บอท ${n}`, null);
    p.isBot = true; p.token = 'bot-' + p.token; p.botStyle = 0.8 + Math.random() * 0.5; // >1 = เล่นหลวม/ก้าวร้าวกว่า
    this.addLog(`🤖 ${p.name} เข้าโต๊ะ`);
    this.touch();
    return p;
  }

  removeBot(host, id) {
    if (host.id !== this.hostId) throw new UserError('เฉพาะเจ้าของห้องเท่านั้น');
    const b = this.playerById(id);
    if (!b || !b.isBot || b.left) throw new UserError('ไม่พบบอท');
    this.leave(b);
  }

  botsOnly() { const al = this.players.filter((q) => !q.left); return al.some((q) => q.isBot) && !al.some((q) => !q.isBot); }
  humansOnline() { return this.players.some((q) => !q.left && !q.isBot && q.connected); }

  // ความแข็งแรงของมือ 0..1
  botStrength(p) {
    const board = this.community;
    const rk = (c) => (c % 13) + 2, st = (c) => Math.floor(c / 13);
    if (!board.length) {
      const h = p.hole.map((c) => ({ r: rk(c), s: st(c) })).sort((a, b) => b.r - a.r);
      if (this.holeN === 2) {
        const [a, b] = h; let v = (a.r + b.r) / 28;
        if (a.r === b.r) v = 0.5 + a.r / 28;
        if (a.s === b.s) v += 0.06;
        const gap = a.r - b.r; if (gap === 1) v += 0.05; else if (gap === 2) v += 0.02; else if (gap > 4) v -= 0.05;
        return Math.max(0, Math.min(1, v));
      }
      let v = h.reduce((x, c) => x + c.r, 0) / 56;
      const cnt = {}, suits = {};
      for (const c of h) { cnt[c.r] = (cnt[c.r] || 0) + 1; suits[c.s] = (suits[c.s] || 0) + 1; }
      v += Object.values(cnt).filter((x) => x >= 2).length * 0.07;
      if (Object.values(suits).some((x) => x === 2)) v += 0.05;
      const rs = [...new Set(h.map((c) => c.r))]; if (rs.length === 4 && rs[0] - rs[3] <= 4) v += 0.08;
      return Math.max(0, Math.min(1, v));
    }
    const e = this.ev(p.hole, board);
    // หมวด 0 ไฮการ์ด .. 8 สเตรทฟลัช
    const base = [0.12, 0.42, 0.62, 0.74, 0.8, 0.86, 0.93, 0.98, 1][e.cat] || 0.1;
    let v = base;
    if (e.cat === 1) { // คู่: ให้คะแนนตามขนาดคู่
      v = 0.3 + Math.min(14, Math.max(2, e.high || 8)) / 14 * 0.25;
    } else if (e.cat === 0) v = 0.08 + (e.high || 8) / 14 * 0.1;
    if (board.length < 5 && e.cat <= 1) { // ดรอว์ฟลัช/สเตรทคร่าวๆ
      const all = [...p.hole, ...board]; const sc = [0, 0, 0, 0]; all.forEach((c) => sc[st(c)]++);
      if (Math.max(...sc) === 4) v = Math.max(v, 0.5);
    }
    if (this.holeN === 4) v *= 0.93; // Omaha มือแข็งง่ายกว่า ต้องเข้มขึ้น
    return Math.max(0, Math.min(1, v));
  }

  botAct(p) {
    if (this.phase !== 'hand' || this.players[this.toActIdx] !== p || p.left) return;
    const o = this.optionsFor(p);
    const pot = this.players.reduce((x, q) => x + q.total, 0);
    const opp = this.players.filter((q) => q !== p && q.inHand && !q.folded).length;
    const s = Math.max(0, Math.min(1, this.botStrength(p) * p.botStyle + (Math.random() - 0.5) * 0.12));
    const raiseTo = (frac) => {
      const target = this.currentBet + Math.max(this.minRaise, Math.round(pot * frac));
      return Math.max(o.minRaiseTo, Math.min(o.maxRaiseTo, target));
    };
    let a;
    const pf = !this.community.length;
    if (o.canCheck) {
      if (o.canRaise && s > (pf ? 0.62 : 0.55) && Math.random() < 0.7) a = { type: 'raise', amount: raiseTo(s > 0.85 ? 0.9 : 0.55) };
      else if (o.canRaise && s < 0.3 && opp <= 2 && Math.random() < 0.12) a = { type: 'raise', amount: raiseTo(0.5) }; // บลัฟ
      else a = { type: 'check' };
    } else {
      const odds = o.toCall / (pot + o.toCall || 1); // ราคาที่ต้องจ่าย
      const need = pf ? 0.3 + odds * 0.9 : 0.22 + odds * 1.1;
      if (o.toCall >= p.chips * 0.6 && s < 0.75) a = { type: 'fold' };
      else if (s > 0.82 && o.canRaise && Math.random() < 0.6) a = { type: Math.random() < 0.25 ? 'allin' : 'raise', amount: raiseTo(0.8) };
      else if (s >= need) a = { type: 'call' };
      else if (s > need - 0.07 && Math.random() < 0.25) a = { type: 'call' };
      else a = { type: 'fold' };
    }
    try { this.act(p, a); }
    catch (e) { try { this.act(p, { type: o.canCheck ? 'check' : 'fold' }); } catch (e2) { /* ignore */ } }
  }

  botRebuys() {
    if (this.tour) return;
    for (const q of this.players) {
      if (q.isBot && !q.left && q.chips <= 0) {
        if (q.rebuys >= 10) { this.addLog(`🤖 ${q.name} เงินหมดและออกจากโต๊ะ`); q.left = true; q.connected = false; continue; }
        q.chips = this.settings.startChips; q.rebuys++;
        this.addLog(`🤖 ${q.name} ซื้อชิปเพิ่ม ${fmt(this.settings.startChips)}`);
      }
    }
  }

  kick(host, targetId) {
    if (host.id !== this.hostId) throw new UserError('เฉพาะเจ้าของห้องเท่านั้น');
    const t = this.playerById(targetId);
    if (!t && this.tour && this.tour.started && !this.tour.over) {
      // ผู้เล่นที่ออกจากห้องไปแล้ว: ลบออกจากรายชื่อและไม่นับบายอิน
      const f = this.tour.finishers.find((x) => x.id === targetId);
      if (!f) throw new UserError('ไม่พบผู้เล่น');
      const q = this.players.find((x) => x.id === targetId);
      if (q) q.kicked = true;
      this.tourRemove({ id: f.id, name: f.name });
      this.touch();
      return;
    }
    if (!t || t === host) throw new UserError('ไม่พบผู้เล่น');
    t.kicked = true;
    this.leave(t);
  }

  rebuy(p) {
    if (this.settings.freezeout) throw new UserError('Freezeout ไม่สามารถบายอินได้ แพ้ตกรอบทันที');
    if (p.chips > 0) throw new UserError('ยังมีชิปอยู่');
    if (this.phase === 'hand' && p.inHand) throw new UserError('รอจบตานี้ก่อน');
    if (this.tour) {
      const t = this.tour;
      if (p.out || t.over) throw new UserError('คุณตกรอบแล้ว');
      if (p.rebuys >= t.maxRebuys) throw new UserError(`ใช้สิทธิ์บายอินเพิ่มครบ ${t.maxRebuys} ครั้งแล้ว`);
      if (!this.canRebuy(p)) throw new UserError('ปิดรับบายอินเพิ่มแล้ว (เหลือผู้เล่น 3 คนสุดท้าย)');
      if (p.bustHand != null && this.handNo > p.bustHand + this.winAt(p.bustHand)) throw new UserError('หมดเวลาบายอินเพิ่มแล้ว');
      p.bustHand = null; p.rebuyOK = null;
    }
    p.chips = this.settings.startChips;
    p.rebuys++;
    this.addLog(this.tour ? `${p.name} บายอินเพิ่ม ${fmt(this.settings.buyIn)}฿ (ครั้งที่ ${p.rebuys}/${this.tour.maxRebuys})` : `${p.name} ซื้อชิปเพิ่ม ${fmt(this.settings.startChips)}`);
    this.tourRerank();
    const d = this.rebuyDecision;
    if (d && d.ids.includes(p.id)) { d.ids = d.ids.filter((x) => x !== p.id); if (!d.ids.length) { this.resolveDecision(); return; } }
    this.maybeResume();
    this.touch();
  }

  say(p, text) {
    text = String(text || '').trim().slice(0, 80);
    if (!text) return;
    this.chat.push({ id: ++this.chatSeq, from: p.id, name: p.name, text });
    // เก็บแชททั้งหมดของห้อง (ไม่จำกัด) — state ส่งแค่ 20 ล่าสุด ประวัติเต็มดึงผ่าน /api/chatlog
    this.touch();
  }

  // ---------- ผู้ชม (ดูอย่างเดียว) ----------
  spectatorByToken(token) { return this.spectators.find((s) => s.token === token) || null; }

  addSpectator(name, cid) {
    name = String(name || '').trim().slice(0, 14) || 'ผู้ชม';
    cid = cid ? String(cid).slice(0, 40) : null;
    // เครื่องเดิมกดดู/เข้าซ้ำ → ใช้ผู้ชมคนเดิม ไม่สร้างชื่อซ้ำ
    const old = cid && this.spectators.find((x) => x.cid === cid);
    if (old) { old.name = name; return old; }
    if (this.spectators.length >= 30) throw new UserError('มีผู้ชมเต็มแล้ว');
    const s = {
      id: 's' + crypto.randomBytes(3).toString('hex'),
      token: crypto.randomBytes(16).toString('hex'),
      name, cid, connected: true, dropTimer: null, voice: null, muted: false, chair: null,
    };
    this.spectators.push(s);
    this.touch();
    return s;
  }

  // ผู้ชมนั่งเก้าอี้ข้างโต๊ะ (3 ตัว) n = 0..2 หรือ null = ลุก
  // คนที่นั่งเก้าอี้ได้: ผู้ชม และผู้เล่นที่ตกรอบแล้ว
  chairSitters() { return [...this.spectators, ...this.players.filter((q) => q.out && !q.left)]; }
  sitChair(s, n) {
    if (s.inHand === undefined ? false : !s.out) throw new UserError('เฉพาะผู้ชมหรือผู้ที่ตกรอบแล้ว');
    if (n === null || n === undefined) { s.chair = null; this.touch(); return; }
    n = Number(n);
    if (!Number.isInteger(n) || n < 0 || n > 6) throw new UserError('เก้าอี้ไม่ถูกต้อง');
    if (this.chairSitters().some((x) => x !== s && x.chair === n)) throw new UserError('มีคนนั่งเก้าอี้ตัวนี้แล้ว');
    s.chair = n;
    this.touch();
  }

  removeSpectator(s) {
    clearTimeout(s.dropTimer);
    this.spectators = this.spectators.filter((x) => x !== s);
    this.touch();
  }

  setSpecConnected(s, v) {
    clearTimeout(s.dropTimer);
    s.connected = v;
    if (!v) { s.voice = null; s.muted = false; }
    // หลุดเกิน 1 นาที (เช่นปิดแอพ) ถึงจะเอาออกจากรายชื่อผู้ชม
    if (!v) s.dropTimer = setTimeout(() => { if (!s.connected) this.removeSpectator(s); }, 60000);
    this.touch();
  }

  // ---------- ห้องเสียง (เสียงไหลตรงระหว่างเครื่องด้วย WebRTC เซิร์ฟเวอร์รู้แค่ว่าใครอยู่ในห้องเสียง) ----------
  memberById(id) {
    return this.players.find((p) => p.id === id && !p.left) || this.spectators.find((s) => s.id === id) || null;
  }

  setVoice(m, mode, muted) {
    if (!['talk', 'listen', 'off'].includes(mode)) throw new UserError('โหมดเสียงไม่ถูกต้อง');
    m.voice = mode === 'off' ? null : mode;
    m.muted = mode === 'talk' ? !!muted : false;
    this.touch();
  }

  // ข้อมูลย่อสำหรับหน้า "รายการห้อง" (ไม่มีข้อมูลลับ ไม่มีไพ่)
  get holeN() { return this.settings.game === 'omaha' ? 4 : 2; }
  ev(hole, board) { return this.settings.game === 'omaha' ? evaluateOmaha(hole, board) : evaluate([...hole, ...board]); }

  summary() {
    const alive = this.players.filter((p) => !p.left);
    return {
      code: this.code,
      count: alive.length,
      online: alive.filter((p) => p.connected).length,
      full: alive.length >= MAX_PLAYERS,
      players: alive.map((p) => ({ name: p.name, online: p.connected })),
      spectators: this.spectators.filter((s) => s.connected).length,
      phase: this.phase,
      handNo: this.handNo,
      settings: { startChips: this.settings.startChips, sb: this.settings.sb, bb: this.settings.bb, game: this.settings.game, freezeout: !!this.settings.freezeout },
      tournament: this.tour ? { started: this.tour.started, buyIn: this.settings.buyIn, over: this.tour.over, lateOpen: this.lateOpen(), freezeout: !!this.settings.freezeout } : null,
    };
  }

  // ---------- เริ่มเกม / เริ่มตา ----------
  start(p) {
    if (p.id !== this.hostId) throw new UserError('เฉพาะเจ้าของห้องที่เริ่มเกมได้');
    if (this.phase !== 'lobby') throw new UserError('เกมเริ่มไปแล้ว');
    const alive = this.players.filter((q) => !q.left);
    if (alive.length < 2) throw new UserError('ต้องมีผู้เล่นอย่างน้อย 2 คน');
    if (this.tour) { this.tour.started = true; this.tour.startedAt = Date.now(); this.tour.initial = alive.length; this.addLog(`🏆 ทัวร์นาเมนต์เริ่ม! บายอิน ${fmt(this.settings.buyIn)}฿ = ${fmt(this.settings.startChips)} ชิป`); }
    this.recordHistory();
    this.startHand();
  }

  // ตอนรอบายอิน: พอมีผู้เล่นมีชิปครบ 2 คน เกมเดินต่อเอง ไม่ต้องกดเริ่มใหม่ และไม่รีเซ็ตชิปใคร
  maybeResume() {
    if (this.phase !== 'waiting') return;
    if (this.players.filter((q) => !q.left && q.chips > 0).length < 2) return;
    if (this.nextHandAt) return; // กำลังนับถอยหลังอยู่แล้ว
    const d = this.timing.resumeDelay;
    if (d <= 0) { this.startHand(); return; }
    this.nextHandAt = Date.now() + d;
    clearTimeout(this.nextTimer);
    this.nextTimer = setTimeout(() => this.startHand(), d);
  }

  // ออฟไลน์ติดกันเกิน 10 ตา = ปรับแพ้ตกรอบทันที (ทัวร์นาเมนต์: ตกรอบ / ห้องธรรมดา: ถูกเชิญออกจากโต๊ะ)
  checkOffline() {
    if (this.offChecked === this.handNo) return; // startHand อาจถูกเรียกซ้ำหลังสลับที่นั่ง ห้ามนับซ้ำ
    this.offChecked = this.handNo;
    if (this.handNo === 0) return;
    for (const q of this.players) {
      if (q.left || q.out) { q.offHands = 0; continue; }
      if (q.connected) { q.offHands = 0; continue; }
      q.offHands = (q.offHands || 0) + 1;
      if (q.offHands <= OFFLINE_LIMIT) continue;
      this.addLog(`📵 ${q.name} ออฟไลน์เกิน ${OFFLINE_LIMIT} ตา — ปรับแพ้`);
      if (this.tour && this.tour.started && !this.tour.over) { this.tourEliminate([q], `ออฟไลน์เกิน ${OFFLINE_LIMIT} ตา`); }
      else {
        q.left = true; q.connected = false;
        if (this.hostId === q.id) {
          const next = this.players.find((x) => !x.left && !x.isBot && x.connected) || this.players.find((x) => !x.left && !x.isBot);
          this.hostId = next ? next.id : null;
        }
      }
    }
  }

  startHand() {
    if (this.rebuyDecision) return; // หยุดรอเลือกบายอิน
    this.players.forEach((q) => { q.linger = false; }); // คนที่ตกรอบในตาก่อนหน้า เด้งออกจากโต๊ะตอนนี้
    clearTimeout(this.nextTimer);
    clearTimeout(this.turnTimer);
    clearTimeout(this.runTimer);
    this.runout = false;
    this.nextHandAt = null;
    this.checkOffline();
    this.botRebuys();
    this.players = this.players.filter((q) => !q.left);
    if (this.tour) {
      if (this.tour.over) return;
      this.tourForfeit();
      if (this.tourCheckWinner()) return;
    }
    const eligible = this.players.filter((q) => q.chips > 0 && !q.out);
    const every = this.timing.shuffleEvery;
    if (every > 0 && this.handNo > 0 && this.handNo % every === 0 && this.shufDoneFor !== this.handNo && eligible.length >= 3 && !(this.tour && this.tourAlive().length <= 2)) {
      this.beginShuffle(eligible);
      return;
    }
    if (eligible.length < 2) {
      // เหลือคนมีชิปคนเดียว: หยุดรอให้มีคนบายอิน (ไม่มีการเริ่มเกมใหม่/รีเซ็ตชิป)
      this.phase = 'waiting';
      this.result = null;
      this.community = [];
      this.currentBet = 0;
      this.toActIdx = -1;
      this.turnDeadline = null;
      for (const q of this.players) {
        q.bet = 0; q.total = 0; q.hole = []; q.folded = false; q.allIn = false;
        q.inHand = false; q.hasActed = false; q.lastAction = '';
      }
      const w = eligible[0];
      this.soleId = w ? w.id : null;
      this.addLog(w ? `🏆 ${w.name} ครองชิปทั้งโต๊ะ — รอผู้เล่นบายอิน` : 'รอผู้เล่นบายอิน');
      this.touch();
      return;
    }

    this.phase = 'hand';
    this.handNo++;
    if (this.tour) {
      const m = 2 ** Math.floor((this.handNo - 1) / this.tour.every);
      const sb = this.tour.baseSB * m, bb = this.tour.baseBB * m;
      if (sb !== this.settings.sb) this.addLog(`📈 บลายด์เพิ่มเป็น ${fmt(sb)}/${fmt(bb)}`);
      this.settings.sb = sb; this.settings.bb = bb;
    }
    this.result = null;
    this.deck = newDeck();
    this.community = [];
    this.street = 'preflop';
    this.curActs = this.tour ? [] : null; // บันทึก action ทุกตา (ทัวร์นาเมนต์) ใช้ดูย้อนหลัง
    this.curSeats = this.tour ? this.players.filter((q) => !q.left && q.chips > 0 && !q.out).map((q) => ({ name: q.name, chips: q.chips })) : null;
    for (const q of this.players) {
      q.bet = 0; q.total = 0; q.hole = []; q.folded = false; q.allIn = false;
      q.hasActed = false; q.lastAction = ''; q.inHand = q.chips > 0 && !q.out; q.handStartChips = q.chips; q.shown = false; q.pre = null; q.autoShow = false;
    }

    const n = this.players.length;
    const nextIdx = (from, pred) => {
      for (let i = 1; i <= n; i++) {
        const idx = (from + i) % n;
        if (pred(this.players[idx])) return idx;
      }
      return -1;
    };
    this.dealerIdx = nextIdx(this.dealerIdx < 0 ? n - 1 : this.dealerIdx, (q) => q.inHand);
    const headsUp = eligible.length === 2;
    this.sbIdx = headsUp ? this.dealerIdx : nextIdx(this.dealerIdx, (q) => q.inHand);
    this.bbIdx = nextIdx(this.sbIdx, (q) => q.inHand);

    for (const q of this.players) if (q.inHand) { q.hole = []; for (let k = 0; k < this.holeN; k++) q.hole.push(this.deck.pop()); }

    const sbP = this.players[this.sbIdx];
    const bbP = this.players[this.bbIdx];
    this.postBlind(sbP, this.settings.sb);
    this.postBlind(bbP, this.settings.bb);
    if (this.curActs) { this.curActs.push({ s: 'preflop', t: `${sbP.name} จ่าย SB ${fmt(sbP.bet)}` }, { s: 'preflop', t: `${bbP.name} จ่าย BB ${fmt(bbP.bet)}` }); }
    sbP.lastAction = `SB ${fmt(sbP.bet)}`;
    bbP.lastAction = `BB ${fmt(bbP.bet)}`;
    this.currentBet = Math.max(sbP.bet, bbP.bet);
    this.minRaise = this.settings.bb;
    this.addLog(`— ตาที่ ${this.handNo} — ดีลเลอร์ ${this.players[this.dealerIdx].name}`);

    this.toActIdx = this.nextActor(this.bbIdx);
    // กรณีมีคนเดียว (หรือไม่มีใคร) ที่ยังเล่นต่อได้ ไม่ต้องเดิมพันต่อ
    this.afterBlinds();
    this.touch();
  }

  afterBlinds() {
    const actors = this.actors();
    const needAction = actors.some((q) => !(q.hasActed && q.bet === this.currentBet));
    const canBet = actors.length >= 2 || (actors.length === 1 && actors[0].bet < this.currentBet);
    if (!canBet || !needAction) { this.toActIdx = -1; this.endRound(); return; }
    this.scheduleTurn();
  }

  postBlind(p, amt) {
    const a = Math.min(amt, p.chips);
    p.chips -= a; p.bet += a; p.total += a;
    if (p.chips === 0) p.allIn = true;
  }

  // ---------- ตัวช่วย ----------
  contenders() { return this.players.filter((q) => q.inHand && !q.folded); }
  actors() { return this.players.filter((q) => q.inHand && !q.folded && !q.allIn); }
  nextActor(from) {
    const n = this.players.length;
    for (let i = 1; i <= n; i++) {
      const idx = (from + i) % n;
      const q = this.players[idx];
      if (q.inHand && !q.folded && !q.allIn) return idx;
    }
    return -1;
  }
  totalPot() { return this.players.reduce((s, q) => s + q.total, 0); }

  optionsFor(p) {
    const toCall = Math.max(0, this.currentBet - p.bet);
    const maxTo = p.bet + p.chips;
    const minTo = Math.min(this.currentBet + this.minRaise, maxTo);
    return {
      toCall: Math.min(toCall, p.chips),
      canCheck: toCall === 0,
      canRaise: p.chips > toCall,
      minRaiseTo: minTo,
      maxRaiseTo: maxTo,
      isBet: this.currentBet === 0,
    };
  }

  // ---------- การกระทำ ----------
  act(p, action) {
    if (this.phase !== 'hand') throw new UserError('ตอนนี้ยังไม่ใช่ช่วงเดิมพัน');
    if (this.players[this.toActIdx] !== p) throw new UserError('ยังไม่ถึงตาคุณ');
    const o = this.optionsFor(p);
    const type = action && action.type;

    if (type === 'fold') {
      this.applyFold(p);
    } else if (type === 'check') {
      if (!o.canCheck) throw new UserError('เช็คไม่ได้ ต้องคอลหรือโฟลด์');
      p.lastAction = 'เช็ค';
      p.hasActed = true;
      this.addLog(`${p.name} เช็ค`);
    } else if (type === 'call') {
      if (o.canCheck) throw new UserError('ไม่มีอะไรให้คอล');
      this.putIn(p, o.toCall);
      p.hasActed = true;
      p.lastAction = p.allIn ? 'ออลอิน' : `คอล ${fmt(o.toCall)}`;
      this.addLog(`${p.name} ${p.allIn ? 'ออลอิน' : 'คอล'} ${fmt(o.toCall)}`);
    } else if (type === 'raise' || type === 'allin') {
      if (!o.canRaise && type === 'raise') throw new UserError('ชิปไม่พอเรส');
      let to = type === 'allin' ? o.maxRaiseTo : Math.floor(Number(action.amount));
      if (!Number.isFinite(to)) throw new UserError('จำนวนไม่ถูกต้อง');
      if (to > o.maxRaiseTo) to = o.maxRaiseTo;
      if (to < o.minRaiseTo && to !== o.maxRaiseTo) throw new UserError(`ต้องเรสอย่างน้อยเป็น ${fmt(o.minRaiseTo)}`);
      if (to <= this.currentBet) {
        // ออลอินแต่ได้แค่คอล
        this.putIn(p, o.toCall);
        p.hasActed = true;
        p.lastAction = p.allIn ? 'ออลอิน' : `คอล ${fmt(o.toCall)}`;
        this.addLog(`${p.name} ${p.allIn ? 'ออลอิน' : 'คอล'} ${fmt(o.toCall)}`);
      } else {
        const wasBet = this.currentBet === 0;
        const raiseSize = to - this.currentBet;
        this.putIn(p, to - p.bet);
        if (raiseSize >= this.minRaise) this.minRaise = raiseSize;
        this.currentBet = to;
        for (const q of this.players) if (q !== p) q.hasActed = false; // เปิดให้ทุกคนตอบใหม่
        p.hasActed = true;
        p.lastAction = p.allIn ? `ออลอิน ${fmt(to)}` : `${wasBet ? 'เดิมพัน' : 'เรสเป็น'} ${fmt(to)}`;
        this.addLog(`${p.name} ${p.allIn ? 'ออลอิน' : wasBet ? 'เดิมพัน' : 'เรสเป็น'} ${fmt(to)}`);
      }
    } else {
      throw new UserError('การกระทำไม่ถูกต้อง');
    }
    this.afterAction();
  }

  putIn(p, amt) {
    amt = Math.min(amt, p.chips);
    p.chips -= amt; p.bet += amt; p.total += amt;
    if (p.chips === 0) p.allIn = true;
  }

  applyFold(p) {
    p.folded = true;
    p.hasActed = true;
    p.lastAction = 'โฟลด์';
    this.addLog(`${p.name} โฟลด์`);
  }

  afterAction() {
    if (this.phase !== 'hand') return;
    if (this.contenders().length === 1) { this.awardUncontested(); return; }
    const pending = (q) => !(q.hasActed && q.bet === this.currentBet);
    const n = this.players.length;
    let next = -1;
    for (let i = 1; i <= n; i++) {
      const idx = (this.toActIdx + i) % n;
      const q = this.players[idx];
      if (q.inHand && !q.folded && !q.allIn && pending(q)) { next = idx; break; }
    }
    if (next === -1) { this.endRound(); return; }
    this.toActIdx = next;
    this.scheduleTurn();
    this.touch();
  }

  endRound() {
    clearTimeout(this.turnTimer);
    this.turnDeadline = null;
    if (this.street === 'river') { this.showdown(); return; }

    // ไม่มีใครเดิมพันต่อได้แล้ว (ออลอิน): เปิดไพ่ในมือให้เห็นก่อน แล้วเปิดไพ่กลางทีละใบแบบเว้นจังหวะให้ลุ้น
    if (!this.runout && this.actors().length < 2) {
      this.runout = true;
      this.toActIdx = -1;
      this.markReveal(this.timing.runoutFirstDelay);
      this.touch();
      this.later(this.timing.runoutFirstDelay, () => this.endRound());
      return;
    }

    this.dealStreet();
    this.revealAt = null;
    if (this.runout) {
      // Flop→Turn และ Turn→River เว้นนานขึ้นให้ลุ้น (คูณจากค่าพื้นฐาน)
      const mul = this.street === 'flop' ? 1.8 : this.street === 'turn' ? 2.4 : 1;
      this.markReveal(this.timing.runoutDelay * mul);
      this.touch();
      this.later(this.timing.runoutDelay * mul, () => this.endRound());
      return;
    }
    this.toActIdx = this.nextActor(this.dealerIdx);
    this.scheduleTurn();
    this.touch();
  }

  // ออลอิน: บอกฝั่งหน้าเว็บว่ากำลังรอเปิดไพ่ใบถัดไปอีกกี่ ms (ใช้ทำหลอดโหลด)
  markReveal(ms) {
    const nx = STREETS[STREETS.indexOf(this.street) + 1];
    if (ms > 0 && nx && this.street !== 'river') { this.revealAt = Date.now() + ms; this.revealMs = ms; this.revealNext = nx; } else this.revealAt = null;
  }

  dealStreet() {
    this.street = STREETS[STREETS.indexOf(this.street) + 1];
    this.deck.pop(); // เผาไพ่
    const k = this.street === 'flop' ? 3 : 1;
    for (let i = 0; i < k; i++) this.community.push(this.deck.pop());
    for (const q of this.players) { q.bet = 0; q.hasActed = false; q.pre = null; if (!q.folded && !q.allIn) q.lastAction = ''; }
    this.currentBet = 0;
    this.minRaise = this.settings.bb;
    const label = { flop: 'Flop', turn: 'Turn', river: 'River' }[this.street];
    this.addLog(`${label}: ${this.community.map(cardText).join(' ')}`);
  }

  // หน่วงเวลาแล้วทำต่อ (ms <= 0 = ทำทันที ใช้ในเทสต์)
  later(ms, fn) {
    clearTimeout(this.runTimer);
    if (ms <= 0) fn(); else this.runTimer = setTimeout(fn, ms);
  }

  // ---------- จบตา ----------
  awardUncontested() {
    clearTimeout(this.turnTimer);
    this.turnDeadline = null;
    const w = this.contenders()[0];
    const pot = this.totalPot();
    w.chips += pot;
    this.addLog(`${w.name} ชนะ ${fmt(pot)} (ทุกคนโฟลด์)`);
    this.finishHand({
      showdown: false,
      pots: [{ amount: pot, winners: [w.id], eligible: [w.id] }],
      winners: [{ id: w.id, won: pot, handName: null }],
      hands: {},
    });
  }

  showdown() {
    clearTimeout(this.turnTimer);
    this.turnDeadline = null;
    const all = this.players.filter((q) => q.inHand);
    const cont = this.contenders();

    // คืนเงินส่วนที่ไม่มีใครคอล
    const sorted = [...all].sort((a, b) => b.total - a.total);
    if (sorted.length >= 2 && sorted[0].total > sorted[1].total) {
      const diff = sorted[0].total - sorted[1].total;
      sorted[0].chips += diff; sorted[0].total -= diff;
      this.addLog(`คืน ${fmt(diff)} ให้ ${sorted[0].name} (ไม่มีคนคอล)`);
    }

    const hands = {};
    for (const q of cont) {
      const ev = this.ev(q.hole, this.community);
      hands[q.id] = { hole: q.hole, name: ev.name, best: ev.best, score: ev.score };
    }

    const levels = [...new Set(cont.map((q) => q.total).filter((t) => t > 0))].sort((a, b) => a - b);
    const pots = [];
    let prev = 0;
    for (const L of levels) {
      let amount = 0;
      for (const q of all) amount += Math.max(0, Math.min(q.total, L) - prev);
      const eligible = cont.filter((q) => q.total >= L);
      if (amount > 0) pots.push({ amount, eligible: eligible.map((q) => q.id), winners: [] });
      prev = L;
    }
    // เงินส่วนเกินของคนที่โฟลด์ (ถ้ามี) ใส่เข้าPotสุดท้าย
    const top = levels[levels.length - 1] || 0;
    const extra = all.reduce((s, q) => s + Math.max(0, q.total - Math.max(top, 0)), 0);
    if (extra > 0 && pots.length) pots[pots.length - 1].amount += extra;

    const won = {};
    const n = this.players.length;
    for (const pot of pots) {
      let bestScore = -1;
      for (const id of pot.eligible) bestScore = Math.max(bestScore, hands[id].score);
      const ws = pot.eligible.filter((id) => hands[id].score === bestScore);
      // เรียงผู้ชนะจากซ้ายมือดีลเลอร์ เพื่อแจกเศษชิป
      ws.sort((a, b) => seatDist(this.players, this.dealerIdx, a, n) - seatDist(this.players, this.dealerIdx, b, n));
      const share = Math.floor(pot.amount / ws.length);
      let rem = pot.amount - share * ws.length;
      for (const id of ws) {
        const amt = share + (rem > 0 ? 1 : 0);
        if (rem > 0) rem--;
        won[id] = (won[id] || 0) + amt;
        this.playerById(id).chips += amt;
      }
      pot.winners = ws;
    }
    const winners = Object.entries(won).map(([id, w]) => ({ id, won: w, handName: hands[id].name }));
    for (const w of winners) this.addLog(`${this.playerById(w.id).name} ชนะ ${fmt(w.won)} ด้วย ${w.handName}`);
    this.finishHand({ showdown: true, pots, winners, hands });
  }

  finishHand(result) {
    clearTimeout(this.runTimer);
    this.runout = false;
    this.result = result;
    // คนที่ออกจากห้องตอนออลอิน: ไพ่สู้ครบแล้ว (ผลตา/Bounty ยังบันทึก) ค่อยให้ออกจริงตอนนี้
    for (const q of this.players.filter((x) => x.leaveAfterHand && !x.left)) { q.leaveAfterHand = false; this.leave(q, true); }
    this.recordKills(result);
    if (this.tour) this.tourAfterHand();
    this.recordHistory();
    this.recordHandSummary(result);
    this.phase = 'showdown';
    // ผู้เล่นที่ตั้งไว้ว่าจะโชว์ไพ่หลังจบตา (เช่น โฟลด์ไปแล้ว) เปิดไพ่ให้อัตโนมัติ
    for (const q of this.players) {
      if (q.autoShow && !q.shown && q.hole.length) { q.shown = true; this.addLog(`${q.name} โชว์ไพ่ ${q.hole.map(cardText).join(' ')}`); }
    }
    this.toActIdx = -1;
    this.turnDeadline = null;
    clearTimeout(this.nextTimer);
    if (this.tour && this.tour.over) {
      this.nextHandAt = null;
      this.nextTimer = setTimeout(() => this.endTournament(), this.timing.tourEndDelay);
    } else if (this.rebuyDecision) {
      this.nextHandAt = null; // รอผู้เล่นเลือกบายอิน (resolveDecision จะเริ่มตาต่อให้)
    } else {
      this.nextHandAt = Date.now() + this.timing.nextHandDelay;
      this.nextTimer = setTimeout(() => this.startHand(), this.timing.nextHandDelay);
    }
    this.touch();
  }

  // ---------- สับที่นั่งทุก 15 ตา: ทุกคนจั่วไพ่ A,2,3.. คนละใบ ใบสูงสุด = BB, สูงรองลงมา = SB, ใบ A = D ----------
  beginShuffle(list) {
    clearTimeout(this.nextTimer); clearTimeout(this.turnTimer); clearTimeout(this.runTimer);
    this.phase = 'shuffle';
    this.result = null; this.community = []; this.currentBet = 0; this.toActIdx = -1;
    this.turnDeadline = null; this.nextHandAt = null; this.runout = false; this.soleId = null;
    for (const q of this.players) { q.bet = 0; q.total = 0; q.hole = []; q.folded = false; q.allIn = false; q.inHand = false; q.hasActed = false; q.lastAction = ''; }
    const n = list.length;
    const vals = [...Array(n).keys()].map((i) => i + 1);
    for (let i = n - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [vals[i], vals[j]] = [vals[j], vals[i]]; }
    this.shuf = { n, vals, ids: list.map((q) => q.id), picks: {}, revealed: false, order: null, deadline: Date.now() + this.timing.shufPickTimeout, until: null };
    this.addLog(`🔀 ครบ ${this.handNo} ตา — จั่วไพ่สับที่นั่งใหม่`);
    for (const q of list) {
      if (q.isBot) { // บอทจั่วไพ่เองหลังหน่วงเล็กน้อยให้ดูเหมือนคนเลือก
        const sh = this.shuf, d = this.timing.botMin + Math.random() * Math.max(0, this.timing.botMax - this.timing.botMin);
        const t = setTimeout(() => { if (this.shuf !== sh || this.phase !== 'shuffle' || sh.revealed || q.id in sh.picks) return; this.autoPick(q); this.touch(); if (sh.ids.every((id) => id in sh.picks)) this.finishShuffle(); }, d);
        if (t.unref) t.unref();
        continue;
      }
      if (!q.connected || q.autoFold) this.autoPick(q);
    } // ออฟไลน์ หรือเปิด Auto Fold = จั่วไพ่สลับที่นั่งให้อัตโนมัติ
    this.nextTimer = setTimeout(() => this.finishShuffle(), this.timing.shufPickTimeout);
    this.touch();
    if (this.shuf.ids.every((id) => id in this.shuf.picks)) this.finishShuffle();
  }

  autoPick(q) {
    const sh = this.shuf;
    const free = [...Array(sh.n).keys()].filter((i) => !Object.values(sh.picks).includes(i));
    if (free.length) sh.picks[q.id] = free[crypto.randomInt(free.length)];
  }

  pickShuffle(p, slot) {
    const sh = this.shuf;
    if (this.phase !== 'shuffle' || !sh || sh.revealed) throw new UserError('ตอนนี้จั่วไพ่ไม่ได้');
    if (!sh.ids.includes(p.id)) throw new UserError('คุณไม่ได้อยู่ในรอบสับที่นั่ง');
    if (p.id in sh.picks) throw new UserError('คุณเลือกไพ่แล้ว');
    slot = Math.floor(Number(slot));
    if (!(slot >= 0 && slot < sh.n)) throw new UserError('เลือกไพ่ไม่ถูกต้อง');
    if (Object.values(sh.picks).includes(slot)) throw new UserError('ใบนี้มีคนเลือกแล้ว');
    sh.picks[p.id] = slot;
    this.touch();
    if (sh.ids.every((id) => id in sh.picks)) this.finishShuffle();
  }

  finishShuffle() {
    const sh = this.shuf;
    if (this.phase !== 'shuffle' || !sh || sh.revealed) return;
    clearTimeout(this.nextTimer);
    for (const id of sh.ids) if (!(id in sh.picks)) this.autoPick(this.playerById(id));
    const val = {}; for (const id of sh.ids) val[id] = sh.vals[sh.picks[id]];
    const asc = [...sh.ids].sort((a, b) => val[a] - val[b]);   // asc[0] = ไพ่ A
    const n = asc.length;
    // ตามเข็มนาฬิกา: SB(ไพ่ A), BB(ไพ่ 2) ไล่ขึ้นไปเรื่อยๆ จนไพ่สูงสุดเป็น D ท้ายสุดก่อนวนกลับมา SB
    // เล่น 2 คน: ไพ่ A = D/SB, อีกคน = BB
    const order = [...asc];
    sh.revealed = true; sh.order = order; sh.val = val;
    sh.until = Date.now() + this.timing.shufRevealDelay;
    const nm = (id) => this.playerById(id).name;
    this.addLog(`🔀 ผลจั่วไพ่: SB=${nm(order[0])}, BB=${nm(order[1])}, D=${nm(n === 2 ? order[0] : order[n - 1])}`);
    this.touch();
    this.nextTimer = setTimeout(() => this.applyShuffle(), this.timing.shufRevealDelay);
    if (this.timing.shufRevealDelay <= 0) { clearTimeout(this.nextTimer); this.applyShuffle(); }
  }

  applyShuffle() {
    const sh = this.shuf;
    if (!sh || !sh.revealed) return;
    const seated = sh.order.map((id) => this.playerById(id)).filter(Boolean);
    const rest = this.players.filter((q) => !seated.includes(q));
    this.players = [...seated, ...rest];
    // ปุ่ม D จะขยับไปข้างหน้า 1 ที่ตอนเริ่มตา: 3 คนขึ้นไป D = คนสุดท้ายของลำดับ (ไพ่สูงสุด) ส่วน 2 คน D = คนแรก (ไพ่ A)
    this.dealerIdx = seated.length >= 3 ? seated.length - 2 : this.players.length - 1;
    this.shufDoneFor = this.handNo;
    this.shuf = null;
    this.startHand();
  }

  // ลากสลับตำแหน่งไพ่ในมือ (ไพ่ที่โชว์หลังจบตาจะเรียงตามที่สลับไว้ล่าสุด) order = ลำดับ index ใหม่
  reorderHole(p, order) {
    if (!p.hole.length || (this.phase !== 'hand' && this.phase !== 'showdown')) return;
    if (!Array.isArray(order) || order.length !== p.hole.length) throw new UserError('ลำดับไพ่ไม่ถูกต้อง');
    const seen = new Set(order.map(Number));
    if (seen.size !== p.hole.length || [...seen].some((i) => !Number.isInteger(i) || i < 0 || i >= p.hole.length)) throw new UserError('ลำดับไพ่ไม่ถูกต้อง');
    p.hole = order.map((i) => p.hole[Number(i)]);
    this.touch();
  }

  // โชว์ไพ่หลังจบตา (ใครอยากโชว์ก็กดเอง)
  showCards(p) {
    if (this.phase !== 'showdown') throw new UserError('โชว์ไพ่ได้หลังจบตาเท่านั้น');
    if (!p.hole.length || p.shown) throw new UserError('ไม่มีไพ่ให้โชว์');
    p.shown = true;
    this.addLog(`${p.name} โชว์ไพ่ ${p.hole.map(cardText).join(' ')}`);
    this.touch();
  }

  // เปิด/ซ่อนไพ่ของตัวเองให้คนอื่นเห็น เฉพาะหลังจบตา (ระหว่างตาห้ามโชว์) เผื่ออยากโชว์แค่แปปเดียว
  setShow(p, on) {
    if (this.phase !== 'showdown' || !p.hole.length) throw new UserError('โชว์ไพ่ได้หลังจบตาเท่านั้น');
    on = !!on;
    if (p.shown === on) return;
    p.shown = on;
    if (on) this.addLog(`${p.name} โชว์ไพ่ ${p.hole.map(cardText).join(' ')}`);
    this.touch();
  }

  // ระหว่างลุ้นไพ่ (ออลอิน) ใครนำอยู่ตอนนี้
  leaders() {
    const cont = this.players.filter((q) => q.inHand && !q.folded);
    if (cont.length < 2) return [];
    const score = (q) => {
      const cards = [...q.hole, ...this.community];
      if (this.community.length >= 3) return this.ev(q.hole, this.community).score;
      const cnt = {}; for (const c of cards) cnt[c % 13] = (cnt[c % 13] || 0) + 1;
      const ranks = Object.keys(cnt).map(Number).sort((a, b) => (cnt[b] - cnt[a]) || (b - a));
      const top = cnt[ranks[0]];
      return top * 1e8 + ranks.reduce((s, r, i) => s + (r + 1) * Math.pow(15, 4 - i), 0);
    };
    const sc = cont.map((q) => [q.id, score(q)]);
    const best = Math.max(...sc.map((x) => x[1]));
    return sc.filter((x) => x[1] === best).map((x) => x[0]);
  }

  // % ชนะ + outs ระหว่างลุ้นไพ่ตอนออลอิน (ไพ่หงายแล้วเท่านั้น) — คำนวณทุกคนครั้งเดียวต่อสตรีท แต่ส่งให้เห็นเฉพาะของตัวเอง
  equityAll() {
    if (!(this.phase === 'hand' && this.runout)) return null;
    const live = this.players.filter((q) => q.inHand && !q.folded && q.hole.length === this.holeN);
    if (live.length < 2) return null;
    const key = live.map((q) => q.id).join() + '|' + this.community.join();
    if (this._eq && this._eq.key === key) return this._eq.map;
    const known = new Set([...this.community, ...live.flatMap((q) => q.hole)]);
    const deck = []; for (let c = 0; c < 52; c++) if (!known.has(c)) deck.push(c);
    const need = 5 - this.community.length;
    const win = Object.fromEntries(live.map((q) => [q.id, 0]));
    let total = 0;
    const tally = (extra) => {
      const board = this.community.concat(extra);
      let best = -1, ws = [];
      for (const q of live) {
        const sc = this.ev(q.hole, board).score;
        if (sc > best) { best = sc; ws = [q.id]; } else if (sc === best) ws.push(q.id);
      }
      for (const id of ws) win[id] += 1 / ws.length;
      total++;
    };
    if (need === 0) tally([]);
    else if (need === 1) for (const a of deck) tally([a]);
    else if (need === 2) { for (let i = 0; i < deck.length; i++) for (let j = i + 1; j < deck.length; j++) tally([deck[i], deck[j]]); }
    else {
      // ก่อนเปิดFlop: สุ่มตัวอย่าง (เลขโดยประมาณ)
      const d = deck.slice();
      for (let n = 0, N = this.holeN === 4 ? 700 : 2500; n < N; n++) {
        for (let i = 0; i < 5; i++) { const j = i + Math.floor(Math.random() * (d.length - i)); [d[i], d[j]] = [d[j], d[i]]; }
        tally(d.slice(0, 5));
      }
    }
    const lead = this.leaders();
    const map = {};
    for (const q of live) {
      const pct = Math.round((win[q.id] / total) * 100);
      const trailing = !lead.includes(q.id);
      let outs = [];
      if (trailing && need >= 1 && need <= 2 && this.community.length >= 3) {
        for (const a of deck) {
          const board = this.community.concat([a]);
          const mine = this.ev(q.hole, board).score;
          if (live.every((o) => o === q || this.ev(o.hole, board).score < mine)) outs.push(a);
        }
      }
      // คนที่นำอยู่: ไพ่ใบถัดไปที่ทำให้คนอื่นแซงเราได้
      let dangers = [];
      if (!trailing && need >= 1 && need <= 2 && this.community.length >= 3) {
        for (const a of deck) {
          const board = this.community.concat([a]);
          const mine = this.ev(q.hole, board).score;
          if (live.some((o) => o !== q && this.ev(o.hole, board).score > mine)) dangers.push(a);
        }
      }
      const bySort = (a, b) => (a % 13) - (b % 13) || Math.floor(a / 13) - Math.floor(b / 13);
      outs.sort(bySort); dangers.sort(bySort);
      map[q.id] = { pct, trailing, outs, dangers };
    }
    this._eq = { key, map };
    return map;
  }

  // ---------- ทัวร์นาเมนต์ ----------
  totalBuyIns() {
    const m = {};
    for (const f of this.tour.finishers) m[f.id] = f.buyIns;
    for (const q of this.players) { if (q.kicked) delete m[q.id]; else m[q.id] = 1 + q.rebuys; }
    return Object.values(m).reduce((a, b) => a + b, 0);
  }
  // Bounty: ค่าหัวต่อการกำจัด 1 คน = 20% ของบายอิน (ปัดหลัก 10) จ่ายให้ผู้กำจัดตอนจบ
  // เงินรางวัลอันดับ = (เงินรวม − Bounty ที่เกิดขึ้นแล้วทั้งหมด) แบ่ง 55/30/15% ปัดหลัก 10 (อันดับ 1 รับส่วนที่เหลือ)
  bountyPerHead() { return Math.round((this.settings.buyIn * 0.2) / 10) * 10; }
  prizeTable(pool, n = 3, bounty = 0) {
    const r10 = (x) => Math.round(x / 10) * 10;
    const rem = pool - bounty;
    const frz = !!this.settings.freezeout; // Freezeout 50/30/20 · Tournament 55/30/15
    const p2 = n >= 2 ? r10(rem * 0.3) : 0, p3 = n >= 3 ? r10(rem * (frz ? 0.2 : 0.15)) : 0;
    return [rem - p2 - p3, p2, p3].slice(0, Math.max(1, Math.min(3, n)));
  }
  // จำนวนหัวที่กำจัดได้ของทุกคน (รวมคนที่ตกรอบแล้ว)
  bountyRows() {
    const m = new Map();
    for (const f of this.tour.finishers) m.set(f.id, { id: f.id, name: f.name, kills: f.kills || 0 });
    for (const q of this.players) if (!q.kicked) m.set(q.id, { id: q.id, name: q.name, kills: q.kills || 0 });
    const each = this.bountyPerHead();
    return [...m.values()].map((x) => ({ ...x, amount: x.kills * each })).sort((a, b) => b.kills - a.kills);
  }
  payouts(pool, n = 3) {
    const rows = this.bountyRows();
    const total = rows.reduce((a, r) => a + r.amount, 0);
    return { each: this.bountyPerHead(), rows, total, prizes: this.prizeTable(pool, n, total) };
  }
  tourAlive() { return this.players.filter((q) => !q.left && !q.out); }
  // ผู้เล่นที่ชิปหมดยังนับว่าอยู่ในเกมจนกว่าจะตกรอบ → คนที่หมดชิปเป็นอันดับ 4 ยังบายอินได้ ปิดเมื่อเหลือ 3 คนสุดท้ายจริงๆ
  // ทัวร์นาเมนต์ที่เริ่มแล้ว ยังเปิดให้คนใหม่เข้าร่วมได้ จนกว่าบลายด์จะขึ้นครั้งแรก
  lateOpen() { return !!(this.tour && !this.settings.freezeout && this.tour.started && !this.tour.over && this.handNo < this.tour.every); }
  rebuyOpen() { return !this.settings.freezeout && this.tourAlive().length > 3; }
  // สิทธิ์บายอินของแต่ละคน: ตัดสินตอนชิปหมด (นับคนที่ยังอยู่ก่อนตัดคนตกรอบในตาเดียวกัน) แล้วคงสิทธิ์ตลอดช่วงรอบายอิน
  // ไม่งั้นถ้ามีคนหมดชิปพร้อมกัน คนที่ไม่มีสิทธิ์ตกรอบก่อน → เหลือ 3 คน → ปิดบายอินของอีกคนทันทีทั้งที่ระบบบอกว่ายังได้
  canRebuy(q) { return !this.settings.freezeout && !q.out && !q.left && (q.bustHand != null && q.rebuyOK != null ? !!q.rebuyOK : this.rebuyOpen()); }

  // ตกรอบ: ได้อันดับเท่าจำนวนคนที่ยังอยู่ (เรียงดีสุดก่อน) แล้วกลายเป็นผู้ชม
  tourEliminate(list, why) {
    const t = this.tour;
    // อันดับตามลำดับที่หมดชิปจริง: คนที่ยังมีชิปดีที่สุด → คนที่ชิปหมดทีหลังดีกว่าคนชิปหมดก่อน
    // (แม้คนที่หมดก่อนจะยังอยู่ในช่วงรอบายอิน/ไม่ได้ซื้อ ก็ยังอันดับต่ำกว่าคนที่หมดตามมา)
    // คนที่ออกจากห้อง/ออฟไลน์ทั้งที่ยังมีชิป = อันดับแย่สุดในกลุ่ม
    const U = [...new Set([...this.tourAlive(), ...list])];
    const inList = new Set(list);
    const cat = (q) => (!inList.has(q) && q.chips > 0 ? 0 : q.chips > 0 ? 2 : 1);
    const bh = (q) => q.bustHand ?? this.handNo;
    U.sort((x, y) => (cat(x) - cat(y)) || (cat(x) === 1 && ((bh(y) - bh(x)) || (y.handStartChips - x.handStartChips))) || 0);
    const total = t.finishers.length + U.length;
    const taken = new Set(t.finishers.map((f) => f.place));
    const free = []; for (let n = 1; n <= total; n++) if (!taken.has(n)) free.push(n);
    const slot = new Map(U.map((q, i) => [q, free[i] ?? (total - U.length + i + 1)]));
    const order = [...list].sort((x, y) => slot.get(x) - slot.get(y));
    const key = (q) => `${bh(q)}|${q.handStartChips}|${cat(q)}`;
    order.forEach((q) => {
      const same = order.filter((o) => key(o) === key(q));
      q.place = Math.min(...same.map((o) => slot.get(o)));
      q.tied = same.length > 1;
    });
    order.forEach((q) => {
      q.out = true; q.linger = true; // ค้างโชว์ที่นั่ง+ไพ่ไว้จนกว่าจะเริ่มตาใหม่
      q.voice = null; q.muted = false;
      t.finishers.push({ id: q.id, name: q.name, place: q.place, tied: !!q.tied, buyIns: 1 + q.rebuys, kills: q.kills, rebuys: q.rebuys, bust: bh(q), start: q.handStartChips, fixed: cat(q) === 2 });
    });
    // จัดอันดับใหม่ตามลำดับที่ชิปหมดจริง: คนที่ถูกให้อันดับไว้ตอนที่คนอื่นยังรอบายอิน แต่คนเหล่านั้นกลับมาเล่นแล้วหมดทีหลัง ต้องได้อันดับดีกว่า
    const re = t.finishers.filter((f) => !f.tied && !f.fixed && f.bust != null);
    const places = re.map((f) => f.place).sort((x, y) => x - y);
    [...re].sort((x, y) => (y.bust - x.bust) || (x.place - y.place)).forEach((f, i) => { f.place = places[i]; const pl = this.players.find((q) => q.id === f.id); if (pl) pl.place = f.place; });
    order.forEach((q) => this.addLog(`❌ ${q.name} ตกรอบ (${why}) · อันดับ ${q.place}${q.tied ? ' (ร่วม)' : ''}`));
  }

  // เจ้าของห้องลบผู้เล่น: ตัดออกจากรายชื่อ/บายอินทั้งหมด ไม่นับในเงินรางวัล และเลื่อนอันดับของคนที่ตกรอบก่อนหน้า
  tourRemove(p) {
    const t = this.tour;
    if (!t.started) return;
    const fi = t.finishers.findIndex((f) => f.id === p.id);
    const myPlace = fi >= 0 ? t.finishers[fi].place : null;
    if (fi >= 0) t.finishers.splice(fi, 1);
    for (const f of t.finishers) if (myPlace === null || f.place > myPlace) f.place--;
    for (const q of this.players) if (q !== p && q.out && q.place != null && (myPlace === null || q.place > myPlace)) q.place--;
    p.out = true; p.place = null;
    this.addLog(`🚫 ${p.name} ถูกเจ้าของห้องลบออก (บายอินไม่นับในเงินรางวัล)`);
  }

  // จบตา: คนชิปหมดต้องตัดสินว่ารอบายอินเพิ่มหรือตกรอบ
  tourAfterHand() {
    const t = this.tour;
    const bust = this.players.filter((q) => !q.left && !q.out && q.chips === 0);
    if (bust.length) {
      const open = this.rebuyOpen();
      const gone = [];
      for (const q of bust) {
        if (q.bustHand == null) { q.bustHand = this.handNo; q.rebuyOK = open; }
        if (!this.canRebuy(q) || q.rebuys >= t.maxRebuys) gone.push(q);
        else if (q.bustHand === this.handNo) this.addLog(`💸 ${q.name} ชิปหมด บายอินเพิ่มได้ภายใน ${this.winAt(this.handNo)} ตา`);
      }
      if (gone.length) this.tourEliminate(gone, this.settings.freezeout ? 'แพ้ตกรอบทันที' : open ? 'ใช้สิทธิ์บายอินครบแล้ว' : 'ปิดรับบายอินเพิ่ม');
    }
    if (!this.tourCheckWinner()) this.maybeBeginDecision();
  }

  // จัดอันดับของคนที่ตกรอบไปแล้วให้ต่อเนื่องหลังมีคนบายอินกลับมา (อันดับต้องเริ่มที่ จำนวนคนที่ยังอยู่ + 1 เสมอ)
  tourRerank() {
    const t = this.tour; if (!t || !t.finishers.length) return;
    const groups = new Map();
    for (const f of t.finishers) { if (f.place === 1) continue; if (!groups.has(f.place)) groups.set(f.place, []); groups.get(f.place).push(f); }
    let next = this.tourAlive().length + 1;
    for (const k of [...groups.keys()].sort((x, y) => x - y)) {
      const g = groups.get(k);
      for (const f of g) { f.place = next; const pl = this.players.find((q) => q.id === f.id); if (pl) pl.place = next; }
      next += g.length;
    }
  }
  // คนชิปหมดที่ยังมีสิทธิ์บายอิน (รอบายอินอยู่)
  // lastChance=true: นับคนที่สิทธิ์หมดพอดีตาที่เพิ่งจบด้วย (ให้ได้เข้า popup เลือกบายอินพร้อมคนอื่น) — เงื่อนไขเดียวกับที่ rebuy() ยังยอมให้บายอิน
  pendingRebuyers(lastChance) {
    const t = this.tour;
    if (!t || this.settings.freezeout) return [];
    return this.players.filter((q) => !q.left && !q.out && q.chips === 0 && q.bustHand != null && q.rebuys < t.maxRebuys && this.canRebuy(q) && (lastChance ? this.handNo : this.handNo + 1) <= q.bustHand + this.winAt(q.bustHand));
  }
  // คนมีชิปเหลือ ≤ 2 แต่ยังมีคนรอบายอิน → ผลการตัดสินใจกำหนดว่าจะเข้า Final Table หรือไม่ → หยุดเกมให้เลือก
  maybeBeginDecision() {
    const el = this.pendingRebuyers(true);
    if (!el.length || this.rebuyDecision) return;
    const funded = this.players.filter((q) => !q.left && !q.out && q.chips > 0).length;
    if (funded > 2) return;
    const ms = this.timing.decisionMs || 30000;
    this.rebuyDecision = { until: Date.now() + ms, total: ms, ids: el.map((q) => q.id) };
    this.addLog(`⏸ หยุดเกมรอ ${el.map((q) => q.name).join(', ')} เลือกบายอิน (${Math.round(ms / 1000)} วินาที)`);
    clearTimeout(this.decisionTimer);
    this.decisionTimer = setTimeout(() => this.resolveDecision(), ms);
  }
  // ผู้เล่นกด "ไม่บายอิน"
  declineRebuy(p) {
    const d = this.rebuyDecision;
    if (!d || !d.ids.includes(p.id)) throw new UserError('ตอนนี้ไม่ได้รอการเลือกบายอิน');
    d.ids = d.ids.filter((x) => x !== p.id);
    this.addLog(`${p.name} เลือกไม่บายอิน`);
    this.touch();
    if (!d.ids.length) this.resolveDecision();
  }
  // ทุกคนเลือกเสร็จ/หมดเวลา: คนที่ไม่บายอินตกรอบพร้อมกัน แล้วเริ่มตาต่อ
  resolveDecision() {
    const d = this.rebuyDecision;
    if (!d) return;
    clearTimeout(this.decisionTimer);
    this.rebuyDecision = null;
    const gone = this.players.filter((q) => !q.left && !q.out && q.chips === 0 && q.bustHand != null);
    if (gone.length) this.tourEliminate(gone, 'ไม่บายอิน');
    if (this.tourCheckWinner()) { this.touch(); return; }
    clearTimeout(this.nextTimer);
    const ms = this.timing.afterDecisionDelay ?? 3000;
    this.nextHandAt = Date.now() + ms;
    this.nextTimer = setTimeout(() => this.startHand(), ms);
    this.touch();
  }

  // เวลาบายอินเพิ่มหลังชิปหมด: 5 ตา แต่เมื่อบลายด์ขึ้นครบ 4 ครั้งแล้ว เหลือ 3 ตา (นับตามระดับบลายด์ ณ ตาที่ชิปหมด)
  winAt(hand) {
    const t = this.tour; if (!t) return 5;
    return Math.floor(Math.max(0, hand - 1) / t.every) >= 4 ? 3 : 5;
  }
  // เริ่มตาใหม่: คนที่ปล่อยเกินเวลาบายอินโดยไม่บายอิน = สละสิทธิ์
  tourForfeit() {
    const t = this.tour;
    const gone = this.players.filter((q) => !q.left && !q.out && q.chips === 0 && q.bustHand != null && this.handNo + 1 > q.bustHand + this.winAt(q.bustHand));
    if (gone.length) this.tourEliminate(gone, 'ไม่บายอินภายในเวลาที่กำหนด');
  }

  tourCheckWinner() {
    const t = this.tour;
    if (!t || !t.started || t.over) return !!(t && t.over);
    const alive = this.tourAlive();
    if (alive.length > 1) return false;
    t.over = true;
    const w = alive[0];
    if (w) { w.place = 1; t.finishers.push({ id: w.id, name: w.name, place: 1, buyIns: 1 + w.rebuys, kills: w.kills, rebuys: w.rebuys }); this.addLog(`🏆 ${w.name} ชนะทัวร์นาเมนต์!`); }
    clearTimeout(this.turnTimer);
    { clearTimeout(this.nextTimer); this.nextTimer = setTimeout(() => this.endTournament(), this.phase === 'hand' ? 0 : this.phase === 'showdown' ? this.timing.tourEndDelay : 500); }
    return true;
  }

  endTournament() {
    const t = this.tour;
    if (!t || this.phase === 'over') return;
    clearTimeout(this.nextTimer); clearTimeout(this.runTimer); clearTimeout(this.turnTimer);
    const rows = [...t.finishers].sort((a, b) => a.place - b.place);
    const buyIns = rows.reduce((s, r) => s + r.buyIns, 0);
    const pool = buyIns * this.settings.buyIn;
    const po = this.payouts(pool, rows.length), pt = po.prizes;
    // อันดับร่วม: รวมเงินรางวัลของอันดับที่ครอบครองแล้วแบ่งเท่าๆ กัน (เศษให้คนแรก)
    const rowPrize = new Map();
    for (const r of rows) {
      if (rowPrize.has(r.id)) continue;
      const grp = rows.filter((x) => x.place === r.place);
      const sum = grp.reduce((a, _, k) => a + (pt[r.place - 1 + k] || 0), 0);
      const each = Math.floor(sum / grp.length);
      grp.forEach((g, k) => rowPrize.set(g.id, each + (k === 0 ? sum - each * grp.length : 0)));
    }
    const bmap = new Map(po.rows.map((r) => [r.id, r.amount]));
    t.endedAt = Date.now();
    t.result = {
      freezeout: !!this.settings.freezeout, pool, buyIns, buyInAmount: this.settings.buyIn, chips: this.settings.startChips,
      hands: this.handNo, startedAt: t.startedAt, endedAt: t.endedAt, hasLog: !!(t.fullLog && t.fullLog.length),
      blinds: { sb: t.baseSB, bb: t.baseBB, every: t.every, lastSB: this.settings.sb, lastBB: this.settings.bb },
      bountyTotal: po.total, bountyEach: po.each,
      rows: rows.map((r) => ({ ...r, prize: rowPrize.get(r.id) || 0, bounty: bmap.get(r.id) || 0 })),
    };
    this.phase = 'over';
    this.nextHandAt = null; this.toActIdx = -1; this.runout = false;
    this.addLog('🏁 ทัวร์นาเมนต์จบแล้ว');
    this.emit('tourEnd', t.result, t.fullLog || []);
    this.touch();
  }

  // ---------- สถิติ ----------
  // ใครชิปเหลือ 0 หลังจบตา = ถูกกำจัด นับ 1 ครั้งให้ผู้ชนะของPotที่เขามีส่วนร่วมแต่แพ้
  recordKills(result) {
    if (!result || !result.showdown) return;
    for (const q of this.players) {
      if (!q.inHand || q.chips > 0) continue;
      const killers = new Set();
      for (const pot of result.pots) {
        if (pot.eligible.includes(q.id) && !pot.winners.includes(q.id)) pot.winners.forEach((id) => killers.add(id));
      }
      for (const id of killers) { const k = this.playerById(id); if (k && k !== q) k.kills++; }
      if (killers.size) this.addLog(`💀 ${q.name} ชิปหมด`);
    }
  }
  // จุดข้อมูลกราฟชิป: บันทึกตอนเริ่มเกมและทุกครั้งที่จบตา
  // สรุปผลแต่ละตา (ไว้โชว์ในแท็บประวัติ): ผู้ชนะ ไพ่ที่ชนะ ไพ่กลาง และกำไรของตานั้น
  recordHandSummary(result) {
    const winners = (result.winners || []).map((w) => {
      const q = this.playerById(w.id);
      const h = result.showdown && result.hands && result.hands[w.id];
      return { id: w.id, name: q ? q.name : '?', won: w.won, profit: q ? q.chips - q.handStartChips : w.won, handName: w.handName || (h && h.name) || '', hole: h ? h.hole : null, best: h && h.best ? h.best : null };
    });
    const wid = new Set(winners.map((w) => w.id));
    const others = result.showdown && result.hands ? Object.entries(result.hands).filter(([id]) => !wid.has(id)).map(([id, h]) => ({ id, name: (this.playerById(id) || {}).name || '?', handName: h.name, hole: h.hole })) : [];
    const entry = { h: this.handNo, board: [...this.community], showdown: !!result.showdown, winners, others };
    this.handLog.push(entry);
    if (this.tour && this.curActs) {
      const full = this.tour.fullLog || (this.tour.fullLog = []);
      full.push({ ...entry, sb: this.settings.sb, bb: this.settings.bb, seats: this.curSeats, acts: this.curActs });
      this.curActs = null;
      if (full.length > 3000) full.shift();
    }
    if (this.handLog.length > 60) this.handLog.shift();
  }
  recordHistory() {
    const c = {};
    for (const q of this.players) { if (q.left) continue; c[q.id] = q.chips; this.histNames[q.id] = q.name; if (q.chips > this.peakChips) this.peakChips = q.chips; }
    this.history.push({ h: this.handNo, c });
    if (this.history.length > 200) this.history.shift();
  }
  chartView() {
    const ids = Object.keys(this.histNames);
    const pts = this.history.slice(-60).map((pt) => [pt.h, ...ids.map((id) => (id in pt.c ? pt.c[id] : null))]);
    return { ids, names: ids.map((id) => this.histNames[id]), pts, peak: this.peakChips };
  }

  // ---------- ไทเมอร์ตาเล่น ----------
  scheduleTurn() {
    clearTimeout(this.turnTimer);
    this.turnDeadline = null;
    const p = this.players[this.toActIdx];
    if (this.phase !== 'hand' || !p) return;
    if (p.isBot) {
      const span = Math.max(0, this.timing.botMax - this.timing.botMin);
      const d = this.timing.botMin + Math.random() * span;
      this.turnTimer = setTimeout(() => {
        if (!this.humansOnline()) { this.scheduleTurn(); return; } // ไม่มีคนจริงอยู่ในห้อง: รอไว้ก่อน
        this.botAct(p);
      }, this.humansOnline() ? d : 5000);
      return;
    }
    if (p.pre || p.autoFold) { const d = this.timing.preDelay; if (d <= 0) { this.autoPre(p); return; } this.turnTimer = setTimeout(() => this.autoPre(p), d); return; }
    let ms = null;
    if (!p.connected) ms = this.settings.turnTime > 0
      ? Math.min(this.settings.turnTime * 1000, this.timing.offlineDelay)
      : this.timing.offlineDelay;
    else if (this.settings.turnTime > 0) ms = this.settings.turnTime * 1000;
    if (ms == null) return;
    this.turnDeadline = Date.now() + ms;
    this.turnTimer = setTimeout(() => this.autoAct(p), ms);
  }

  // เช็ค/โฟลด์ล่วงหน้า: พอถึงตา ถ้าเช็คได้ก็เช็ค ถ้ามีคนเดิมพันเพิ่มก็โฟลด์ (รีเซ็ตทุกถนน)
  autoPre(p) {
    if (this.phase !== 'hand' || this.players[this.toActIdx] !== p || !(p.pre || p.autoFold)) return;
    p.pre = null;
    this.autoAct(p); // เช็คถ้าเช็คได้ฟรี ไม่งั้นโฟลด์ (ใช้ทั้ง Auto Fold และ Check/Fold ล่วงหน้า)
  }
  // ตั้งล่วงหน้าว่าจะโชว์ไพ่หลังจบตา (ใช้ได้ระหว่างตา)
  setAutoShow(p, on) {
    if (this.phase !== 'hand' || !p.inHand) throw new UserError('ตั้งไม่ได้ตอนนี้');
    p.autoShow = !!on;
    this.touch();
  }
  // Auto Fold: สำหรับคนที่ติดธุระ — พอถึงตาก็เช็ค(ถ้าเช็คได้ฟรี)หรือโฟลด์ให้เองทุกตา คงสถานะไว้จนผู้เล่นกดปิดเอง
  setAutoFold(p, on) {
    if (p.out || p.left) throw new UserError('ตั้งไม่ได้ตอนนี้');
    p.autoFold = !!on;
    if (p.autoFold) this.addLog(`💤 ${p.name} เปิด Auto Fold`); else this.addLog(`${p.name} ปิด Auto Fold`);
    if (p.autoFold && this.phase === 'hand' && this.players[this.toActIdx] === p) this.scheduleTurn();
    if (p.autoFold && this.phase === 'shuffle' && this.shuf && !this.shuf.revealed && this.shuf.ids.includes(p.id) && !(p.id in this.shuf.picks)) {
      this.autoPick(p);
      if (this.shuf.ids.every((id) => id in this.shuf.picks)) this.finishShuffle();
    }
    this.touch();
  }
  setPre(p, on) {
    if (this.phase !== 'hand' || !p.inHand || p.folded || p.allIn) throw new UserError('ตั้งไม่ได้ตอนนี้');
    if (this.players[this.toActIdx] === p) throw new UserError('ถึงตาคุณแล้ว');
    p.pre = on ? 'checkfold' : null;
    this.touch();
  }

  autoAct(p) {
    if (this.phase !== 'hand' || this.players[this.toActIdx] !== p) return;
    const o = this.optionsFor(p);
    try { this.act(p, { type: o.canCheck ? 'check' : 'fold' }); } catch (e) { /* ignore */ }
  }

  // ---------- มุมมองของผู้เล่นแต่ละคน ----------
  viewFor(token) {
    const me = this.playerByToken(token);
    const spec = me ? null : this.spectatorByToken(token);
    // เปิดไพ่ในมือเมื่อถึง showdown หรือเมื่อออลอินและกำลังเปิดไพ่กลาง (ไม่มีใครเดิมพันต่อได้แล้ว)
    const reveal = ((this.phase === 'showdown' || this.phase === 'over') && this.result && this.result.showdown) || (this.phase === 'hand' && this.runout);
    const cur = this.players[this.toActIdx];
    const eqm = this.equityAll();
    const players = this.players.map((q, i) => {
      const shown = q === me || (reveal && q.inHand && !q.folded) || q.shown;
      return {
        id: q.id, name: q.name, chips: q.chips, bet: q.bet, total: q.total,
        folded: q.folded, allIn: q.allIn, inHand: q.inHand, connected: q.connected, left: q.left,
        isDealer: this.phase !== 'lobby' && i === this.dealerIdx,
        isHost: q.id === this.hostId, isBot: !!q.isBot, shown: q.shown, linger: !!(q.out && q.linger && !q.left),
        isSB: (this.phase === 'hand' || this.phase === 'showdown' || this.phase === 'over') && i === this.sbIdx,
        isBB: (this.phase === 'hand' || this.phase === 'showdown' || this.phase === 'over') && i === this.bbIdx,
        kills: q.kills, out: q.out, place: q.place,
        rebuysLeft: this.tour ? Math.max(0, this.tour.maxRebuys - q.rebuys) : null,
        canRebuy: this.tour ? this.canRebuy(q) : null,
        rebuyBy: this.tour && q.bustHand != null && !q.out ? q.bustHand + this.winAt(q.bustHand) + 1 : null,
        lastAction: q.lastAction,
        eqPct: eqm && eqm[q.id] ? eqm[q.id].pct : null,
        rebuys: q.rebuys,
        hole: shown ? q.hole : (q.inHand && !q.folded && this.phase !== 'lobby' ? Array(this.holeN).fill(null) : []),
      };
    });
    const view = {
      v: ++this.seq,
      code: this.code,
      settings: this.settings,
      phase: this.phase,
      handNo: this.handNo,
      street: this.street,
      community: this.community,
      pot: this.totalPot(),
      currentBet: this.currentBet,
      toAct: cur ? cur.id : null,
      turnDeadline: this.turnDeadline,
      nextHandAt: this.nextHandAt,
      hostId: this.hostId,
      runout: this.runout,
      reveal: this.phase === 'hand' && this.runout && this.revealAt ? { left: Math.max(0, this.revealAt - Date.now()), ms: this.revealMs, next: this.revealNext } : null,
      lead: this.phase === 'hand' && this.runout ? this.leaders() : [],
      eq: (() => { return eqm && me && eqm[me.id] ? eqm[me.id] : null; })(),
      shuffle: this.shufView(),
      soleId: this.phase === 'waiting' ? this.soleId : null,
      players,
      you: me ? (me.out ? { id: me.id, spectator: true, out: true, place: me.place } : { id: me.id, handName: this.myHandName(me), pre: me.pre, autoShow: !!me.autoShow, autoFold: !!me.autoFold }) : (spec ? { id: spec.id, spectator: true } : null),
      spectators: this.spectators.map((s) => s.name),
      chairs: [0, 1, 2, 3, 4, 5, 6].map((n) => { const x = this.chairSitters().find((y) => y.chair === n); return x ? { id: x.id, name: x.name } : null; }),
      specList: this.spectators.map((x) => ({ id: x.id, name: x.name, online: x.connected, voice: x.voice, muted: x.muted })),
      voice: [...this.players.filter((q) => !q.left), ...this.spectators]
        .filter((m) => m.voice)
        .map((m) => ({ id: m.id, name: m.name, mode: m.voice, muted: m.muted })),
      chart: this.chartView(),
      tourney: this.tourneyView(),
      result: (this.phase === 'showdown' || this.phase === 'over') ? this.publicResult() : null,
      log: this.log.slice(-40),
      hands: this.handLog.slice(-30),
      chat: this.chat.slice(-20),
      serverNow: Date.now(),
    };
    if (me && cur === me && this.phase === 'hand') view.options = this.optionsFor(me);
    return view;
  }

  shufView() {
    const sh = this.shuf;
    if (!sh) return null;
    const taken = {}; for (const [id, slot] of Object.entries(sh.picks)) taken[slot] = id;
    const out = { n: sh.n, ids: sh.ids, taken, revealed: sh.revealed, deadline: sh.deadline, until: sh.until, vals: null, order: null, val: null };
    if (sh.revealed) { out.vals = sh.vals; out.order = sh.order; out.val = sh.val; }
    return out;
  }

  tourneyView() {
    const t = this.tour;
    if (!t) return null;
    const lvl = Math.floor(Math.max(0, this.handNo - 1) / t.every);
    const nextHand = (lvl + 1) * t.every + 1;
    return {
      started: t.started, over: t.over, freezeout: !!this.settings.freezeout, lateOpen: this.lateOpen(), every: t.every, buyIn: this.settings.buyIn, maxRebuys: t.maxRebuys, window: this.winAt(this.handNo),
      rebuyOpen: this.rebuyOpen(), decision: this.rebuyDecision ? { until: this.rebuyDecision.until, total: this.rebuyDecision.total, ids: [...this.rebuyDecision.ids], names: this.rebuyDecision.ids.map((id) => (this.playerById(id) || {}).name) } : null,
      finalTable: !!(t.started && (t.over || (this.tourAlive().length <= 3 && !this.rebuyDecision && !this.pendingRebuyers().length))),
      nextLevelHand: nextHand, nextSB: t.baseSB * 2 ** (lvl + 1), nextBB: t.baseBB * 2 ** (lvl + 1),
      pool: this.settings.buyIn * this.totalBuyIns(),
      no: t.no, ...(() => { const po = this.payouts(this.settings.buyIn * this.totalBuyIns()); return { prizes: po.prizes, bountyEach: po.each, bountyTotal: po.total, bounties: po.rows.map((r) => ({ name: r.name, kills: r.kills, amount: r.amount })) }; })(),
      roster: (() => { const m = new Map(); for (const f of t.finishers) m.set(f.id, { id: f.id, name: f.name, buyIns: f.buyIns, rebuys: f.rebuys, out: true, place: f.place, left: true });
        for (const q of this.players) if (!q.kicked) m.set(q.id, { id: q.id, name: q.name, buyIns: 1 + q.rebuys, rebuys: q.rebuys, out: !!q.out, place: q.place, left: !!q.left });
        return [...m.values()]; })(),
      alive: this.tourAlive().length, result: t.result, startedAt: t.startedAt,
    };
  }

  myHandName(me) {
    if (this.phase === 'lobby' || !me.inHand || me.folded || this.community.length < 3) return null;
    return this.ev(me.hole, this.community).name;
  }

  publicResult() {
    const r = this.result;
    if (!r) return null;
    const hands = {};
    if (r.showdown) for (const [id, h] of Object.entries(r.hands)) hands[id] = { name: h.name, best: h.best };
    return { showdown: r.showdown, pots: r.pots, winners: r.winners, hands };
  }

  addLog(text) {
    this.log.push(text);
    if (this.curActs) this.curActs.push({ s: this.street, t: text });
    if (this.log.length > 120) this.log.shift();
  }

  touch() {
    this.lastActive = Date.now();
    this.emit('change');
  }

  destroy() {
    clearTimeout(this.turnTimer);
    clearTimeout(this.nextTimer);
    clearTimeout(this.runTimer);
    clearTimeout(this.decisionTimer);
    this.spectators.forEach((s) => clearTimeout(s.dropTimer));
    this.removeAllListeners();
  }
}

function seatDist(players, dealerIdx, id, n) {
  const i = players.findIndex((q) => q.id === id);
  return (i - dealerIdx + n) % n || n;
}

function clampInt(v, lo, hi, dflt) {
  v = Math.floor(Number(v));
  if (!Number.isFinite(v)) return dflt;
  return Math.max(lo, Math.min(hi, v));
}

const SUITS = ['♠', '♥', '♦', '♣'];
const RANKS = '23456789TJQKA';
function cardText(c) { return RANKS[c % 13] .replace('T', '10') + SUITS[Math.floor(c / 13)]; }

class UserError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

module.exports = { Room, UserError, MAX_PLAYERS };
