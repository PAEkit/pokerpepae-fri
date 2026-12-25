/* ตัวเลือกเพลงพื้นหลัง (สร้างเสียงสดในเครื่อง ไม่ใช้ไฟล์เพลง) — เพิ่มเพลงใหม่ได้โดยเติมรายการในอาร์เรย์นี้
   bpm = จังหวะต่อนาที (1 step = โน้ตเขบ็ต 1 ตัว) · step(n, t, h) เรียกทุก step
   h.note(freq, t, dur, type, vol, attack, lowpass) · h.hat(t, vol) · h.kick(t) · h.mtof(midi) · h.state (เก็บค่าชั่วคราว) */
(function () {
  const pick = (a) => a[Math.floor(Math.random() * a.length)];
  const walk = (h, len, steps) => { h.state.mi = Math.max(0, Math.min(len - 1, (h.state.mi == null ? 3 : h.state.mi) + pick(steps))); return h.state.mi; };

  // 1) บอสซ่า — จังหวะสบายๆ สดใส
  const BCH = [
    { r: 48, t: [60, 64, 67, 71] }, { r: 45, t: [57, 60, 64, 67] }, { r: 50, t: [57, 60, 62, 65] }, { r: 43, t: [59, 62, 65, 67] },
    { r: 41, t: [57, 60, 64, 67] }, { r: 52, t: [55, 59, 62, 67] }, { r: 50, t: [57, 60, 62, 65] }, { r: 43, t: [59, 62, 65, 67] },
  ];
  const BSC = [69, 72, 74, 76, 79, 81, 84, 86];
  const bossa = (n, t, h) => {
    const c = BCH[Math.floor(n / 8) % BCH.length], k = n % 8;
    if (k === 0) { h.note(h.mtof(c.r), t, 0.7, 'sine', 0.26, 0.01, 600); h.kick(t); }
    if (k === 3) h.note(h.mtof(c.r + 7), t, 0.45, 'sine', 0.18, 0.01, 600);
    if (k === 4) h.kick(t);
    if (k === 6) h.note(h.mtof(c.r + 12), t, 0.4, 'sine', 0.12, 0.01, 700);
    if (k === 2 || k === 5 || k === 7) c.t.forEach((m) => h.note(h.mtof(m), t + (k === 5 ? 0.03 : 0), 0.3, 'triangle', 0.05, 0.005, 2400));
    h.hat(t, k % 2 ? 0.05 : 0.03);
    if (Math.random() < (k % 2 ? 0.35 : 0.6)) {
      const i = walk(h, BSC.length, [-2, -1, -1, 0, 1, 1, 2]);
      h.note(h.mtof(BSC[i]), t, 0.5, 'triangle', 0.085, 0.005, 3400);
      if (Math.random() < 0.25) h.note(h.mtof(BSC[i] + 12), t + 0.02, 0.35, 'sine', 0.03, 0.005, 4000);
    }
  };

  // 2) ชิลล์ — ช้าๆ นุ่มๆ ฟังเพลินตอนรอ
  const LCH = [{ r: 41, t: [57, 60, 64, 67] }, { r: 40, t: [55, 59, 62, 67] }, { r: 38, t: [57, 60, 62, 65] }, { r: 36, t: [55, 59, 64, 67] }];
  const LSC = [67, 69, 72, 74, 76, 79, 81];
  const chill = (n, t, h) => {
    const c = LCH[Math.floor(n / 8) % LCH.length], k = n % 8;
    if (k === 0) { c.t.forEach((m) => h.note(h.mtof(m - 12), t, 3.4, 'sine', 0.07, 0.6, 1100)); h.note(h.mtof(c.r), t, 1.2, 'sine', 0.26, 0.02, 500); h.kick(t); }
    if (k === 5) { h.note(h.mtof(c.r + 7), t, 0.8, 'sine', 0.16, 0.02, 500); h.kick(t); }
    if (k === 2 || k === 6) h.hat(t, 0.025);
    if (Math.random() < 0.3) { const i = walk(h, LSC.length, [-2, -1, 0, 1, 2]); h.note(h.mtof(LSC[i]), t, 1.1, 'sine', 0.1, 0.01, 2500); }
  };

  // 3) สนุกสนาน — จังหวะเร็ว คอร์ดสดใส
  const HCH = [{ r: 48, t: [60, 64, 67, 72] }, { r: 43, t: [59, 62, 67, 71] }, { r: 45, t: [57, 60, 64, 69] }, { r: 41, t: [57, 60, 65, 69] }];
  const happy = (n, t, h) => {
    const c = HCH[Math.floor(n / 8) % HCH.length], k = n % 8;
    if (k % 2 === 0) { h.note(h.mtof(c.r + (k % 4 === 0 ? 0 : 12)), t, 0.22, 'triangle', 0.2, 0.005, 800); }
    if (k === 0 || k === 4) h.kick(t);
    h.hat(t, k % 2 ? 0.05 : 0.03);
    const arp = [0, 1, 2, 3, 2, 1, 2, 3][k];
    h.note(h.mtof(c.t[arp] + 12), t, 0.2, 'triangle', 0.07, 0.004, 3200);
    if (k === 6 && Math.random() < 0.5) h.note(h.mtof(c.t[3] + 24), t + 0.04, 0.3, 'sine', 0.04, 0.004, 4000);
  };

  // 4) กล่องดนตรี — เบาๆ ใสๆ ไม่มีกลอง
  const MCH = [[72, 76, 79, 84], [69, 72, 76, 81], [65, 69, 72, 77], [67, 71, 74, 79]];
  const music = (n, t, h) => {
    const c = MCH[Math.floor(n / 8) % MCH.length], k = n % 8;
    if (k === 0) h.note(h.mtof(c[0] - 24), t, 2.2, 'sine', 0.13, 0.02, 600);
    const arp = [0, 1, 2, 3, 2, 1, 3, 2][k];
    if (Math.random() < 0.85) h.note(h.mtof(c[arp]), t, 0.9, 'sine', 0.09, 0.003, 4200);
    if (k === 3 && Math.random() < 0.4) h.note(h.mtof(c[3] + 12), t + 0.05, 0.7, 'sine', 0.04, 0.003, 5000);
  };


  // 3) คริสมาสต์ — กล่องดนตรี Jingle Bells (เพลงสาธารณสมบัติ) เบาๆ นุ่มๆ วนซ้ำ ~40 วินาที
  // ทำนอง: [step เริ่มในห้อง(0-7), โน้ต MIDI, ความยาว step]  1 ห้อง = 8 step
  const E5 = 76, F5 = 77, G5 = 79, C5 = 72, D5 = 74;
  const XA = [ // ห้อง 1-6 (ซ้ำกันทั้งสองรอบ)
    [[0, E5, 2], [2, E5, 2], [4, E5, 4]], [[0, E5, 2], [2, E5, 2], [4, E5, 4]],
    [[0, E5, 2], [2, G5, 2], [4, C5, 3], [7, D5, 1]], [[0, E5, 8]],
    [[0, F5, 2], [2, F5, 2], [4, F5, 3], [7, F5, 1]], [[0, F5, 2], [2, E5, 2], [4, E5, 2], [6, E5, 1], [7, E5, 1]],
  ];
  const XM = XA.concat([
    [[0, E5, 2], [2, D5, 2], [4, D5, 2], [6, E5, 2]], [[0, D5, 4], [4, G5, 4]], // ห้อง 7-8 รอบแรก
  ], XA, [
    [[0, G5, 2], [2, G5, 2], [4, F5, 2], [6, D5, 2]], [[0, C5, 8]], // ห้อง 15-16 รอบสอง (จบประโยค)
  ]);
  const XCH = [[48, 60, 64, 67], [48, 60, 64, 67], [48, 60, 64, 67], [48, 60, 64, 67], [41, 60, 65, 69], [48, 60, 64, 67], [43, 59, 62, 67], [43, 59, 62, 67]];
  const xchord = (bar) => { const b = bar % 8; return XCH[b]; };
  const xmas = (n, t, h) => {
    const bar = Math.floor(n / 8) % 18, k = n % 8;
    if (bar >= 16) { // 2 ห้องท้าย: คอร์ดค้างนุ่มๆ ให้หายใจ
      if (bar === 16 && k === 0) [48, 64, 67, 72].forEach((m, i) => h.note(h.mtof(m), t + i * 0.09, 3.6, 'sine', 0.07, 0.01, 2600));
      if (bar === 16 && k === 4) h.note(h.mtof(84), t, 1.6, 'sine', 0.035, 0.005, 5000);
      return;
    }
    const ch = xchord(bar);
    const mel = XM[bar];
    for (let i = 0; i < mel.length; i++) {
      const m = mel[i];
      if (m[0] === k) {
        const d = Math.min(1.6, 0.35 + m[2] * 0.2);
        h.note(h.mtof(m[1]), t, d, 'triangle', 0.13, 0.004, 4200); // กล่องดนตรี
        h.note(h.mtof(m[1] + 12), t, d * 0.6, 'sine', 0.035, 0.003, 6000); // ประกายระฆัง
      }
    }
    if (k === 0) h.note(h.mtof(ch[0] - 12 + 12), t, 1.0, 'sine', 0.16, 0.01, 700); // เบส
    if (k === 4) h.note(h.mtof(ch[0] + 7 - 12 + 12), t, 0.7, 'sine', 0.1, 0.01, 700);
    if (k === 2 || k === 6) ch.slice(1).forEach((m, i) => h.note(h.mtof(m), t + i * 0.025, 0.45, 'sine', 0.045, 0.006, 2400)); // คอร์ดเบาๆ
    if (k % 2 === 0) h.hat(t, 0.03); // กระดิ่งเลื่อนหิมะแผ่วๆ
  };

  window.BGM_TRACKS = [
    { id: 'music', name: 'กล่องดนตรี', bpm: 92, step: music },
    { id: 'xmas', name: '🎄 Christmas Jazz', bpm: 96, step: () => {}, file: '/sounds/xmas-jazz.mp3' }, // เพลงไฟล์จริง (วนซ้ำ) · xmas ซินธ์เก่า (Jingle Bells) เก็บไว้ในโค้ดด้านบนไม่ได้ใช้
  ];
})();
