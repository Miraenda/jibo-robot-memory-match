'use strict';
/*
 * Robot Memory Match — a 5x1 skill for Jibo.
 * Port of the Muse Charm Space game of the same name: same illustrated
 * cards (36 robots + Ferdi), same levels, scoring, tries and sounds.
 * The screen is drawn with PIXI (Jibo's face renderer) on a 1280x720 view.
 */
const path = require('path');
const jibo = require('jibo');
const { BeSkill } = require('@be/be-framework');
/* Jibo's PIXI is a runtime global; read it in open(), when the face
   renderer is up — not at module load (per the working skill examples). */
let PIXI = null;

/* ================= Roster (same 36 robots + Ferdi as the Charm game) ================= */
const ROBOTS = [
  {id:'aibi', name:'Aibi'}, {id:'beni', name:'Beni'}, {id:'buita', name:'Buita · Pebble'},
  {id:'codie', name:'Code27 Codie'}, {id:'doly', name:'Doly'}, {id:'spot1', name:'Echo Spot v1'},
  {id:'spot4', name:'Echo Spot v4'}, {id:'eilik', name:'Eilik'}, {id:'eiliko', name:'Eiliko'},
  {id:'elliq', name:'ElliQ'}, {id:'emo', name:'EMO'}, {id:'fuzozo', name:'Fuzozo'},
  {id:'gogobot', name:'Gogobot D1'}, {id:'jibo', name:'Jibo'}, {id:'niko', name:'Niko · Kuma'},
  {id:'kebbi', name:'Kebbi'}, {id:'looi', name:'LOOI'}, {id:'loona', name:'Loona'},
  {id:'deskmate', name:'Loona Deskmate'}, {id:'miko3', name:'Miko 3'}, {id:'mikomini', name:'Miko Mini'},
  {id:'misa', name:'Misa'}, {id:'moflin', name:'Moflin'}, {id:'moxie', name:'Moxie'},
  {id:'ortomi', name:'Ortomi Umi'}, {id:'pophie', name:'Pophie'}, {id:'ropet', name:'Ropet'},
  {id:'unee', name:'Unee · Lumi'}, {id:'yonbo', name:'Yonbo'}, {id:'show5', name:'Echo Show 5'},
  {id:'emotobot', name:'Emotobot'}, {id:'butterbot', name:'Butter Bot'}, {id:'mirumi', name:'Mirumi'},
  {id:'aibo', name:'Sony aibo'}, {id:'talkipal', name:'TalkiPAL'}, {id:'woobo', name:'Woobo'}
];
const FERDI = {id:'ferdi', name:'Ferdi'};

/* ================= Game constants (identical to the Charm version) ================= */
const PAIRS_PER_ROUND = 6;      // 5 robots + Ferdi
const POINTS_MATCH = 100;
const POINTS_FERDI = 350;       // 100 base + 250 bonus
const MAX_LEVEL = 10;
const LEVEL_TIMES = [90, 75, 60, 50, 45, 40, 35, 30, 25, 20]; // seconds, levels 1-10
const HEART_COLORS = ['heart-e75480', 'heart-f2789f', 'heart-gold', 'heart-e75480', 'heart-f6a8b8'];

/* ================= Colours ================= */
const PURPLE = 0x6A1B9A, PURPLE_DEEP = 0x43105F, GOLD = 0xC9A227, GOLD_DEEP = 0x3A2A00;
const CREAM = 0xFAF0D7, PAPER = 0xFFF9EC, INK = 0x2E2140, INK_SOFT = 0x5C4A7A;
const PINK = 0xE75480, CARD_BORDER = 0xE8D5A8, CHIP_BORDER = 0xEAD9FB, RED = 0xE23B3B;
const LILAC = 0xEAD9FB, LILAC_DIM = 0xD9C2F2, SPLASH_TRACK = 0x2E1145;
const GREEN = 0x2E9E4F, GREEN_DEEP = 0x1E7A38;
const FONT_HEAD = 'Proxima Nova Soft', FONT_BODY = 'Proxima Nova';

/* ================= Sound: real audio files, played as media =================
   These sounds used to be synthesized live with Web Audio. That worked
   in a desktop browser but produced silence on Jibo -- every sound,
   every time, across three builds that tried to coax the Web Audio
   context awake (timers, taps, a Start button). So the sounds are now
   small WAV files inside the skill (sounds/, rendered by
   build/make-sounds.py from the same designs the synths played) and
   are played with plain Audio elements -- the media path, the way
   other Jibo skills play their sounds. */
let muted = false;
let soundUri = null; /* set by the skill in open(): (rel) => this.res(rel) */
const soundCache = {};
const SOUND_NAMES = ['flip', 'match', 'ferdi', 'intro', 'tick', 'level', 'win', 'lose', 'cheer', 'purr', 'trombone'];
function loadSound(name) {
  let a = soundCache[name];
  if (!a) {
    a = new Audio(soundUri('sounds/' + name + '.wav'));
    soundCache[name] = a;
  }
  return a;
}
function preloadSounds() {
  if (!soundUri) return;
  SOUND_NAMES.forEach(function (n) {
    try { const a = loadSound(n); if (a.load) a.load(); } catch (e) {}
  });
}
function playSound(name) {
  if (muted || !soundUri) return;
  try {
    const a = loadSound(name);
    try { a.currentTime = 0; } catch (e) {}
    const p = a.play();
    if (p && p.catch) p.catch(function () {});
  } catch (e) {}
}
function stopAllSounds() {
  SOUND_NAMES.forEach(function (n) {
    const a = soundCache[n];
    if (a) { try { a.pause(); } catch (e) {} }
  });
}
function sndFlip() { playSound('flip'); }
function sndMatch() { playSound('match'); }
function sndFerdi() { playSound('ferdi'); }
function sndCheer() { playSound('cheer'); }
function sndPurr() { playSound('purr'); }
function sndWin() { playSound('win'); }
function sndTick() { playSound('tick'); }
function sndLose() { playSound('lose'); }
function sndSadTrombone() { playSound('trombone'); }
function sndLevel() { playSound('level'); }
function sndIntro() { playSound('intro'); }

/* ================= Small helpers ================= */
function fmtTime(totalSec) {
  const s = Math.max(0, Math.round(totalSec));
  return Math.floor(s / 60) + ':' + ('0' + (s % 60)).slice(-2);
}
function easeOutBack(p) { const c = 1.70158; const q = p - 1; return 1 + (c + 1) * q * q * q + c * q * q; }
function makeText(str, size, color, opts) {
  opts = opts || {};
  const style = { fontFamily: opts.font || FONT_HEAD, fontSize: size, fill: color,
    fontWeight: opts.weight || 'bold', align: opts.align || 'center' };
  if (opts.wrap) { style.wordWrap = true; style.wordWrapWidth = opts.wrap; }
  if (opts.lineHeight) style.lineHeight = opts.lineHeight;
  const t = new PIXI.Text(str, style);
  t.anchor.set(0.5, 0.5);
  return t;
}
function roundRect(g, x, y, w, h, r) { g.drawRoundedRect(x, y, w, h, r); return g; }

/* ================= The skill ================= */
const W = 1280, H = 720;
const CARD_W = 206, CARD_H = 210, BOARD_X = 28, BOARD_Y = 28, GAP_X = 16, GAP_Y = 15;
/* Right-side stats column (approved layout): one white panel holding every
   stat, Restart/Quit pills underneath it, sound control at the bottom. */
const PANEL_X = 944, PANEL_Y = 28, PANEL_W = 308, PANEL_H = 474, PANEL_CX = PANEL_X + PANEL_W / 2;
const TIMEBAR_X = PANEL_X + 34, TIMEBAR_Y = 222, TIMEBAR_W = PANEL_W - 68;

class RobotMemoryMatch extends BeSkill {
  constructor() {
    super(...arguments);
    this.closed = false;
    this.textures = {};
    this.cards = [];
    this.timeouts = [];
    this.timerId = null;
    this.tickId = null;
    /* game state (mirrors the Charm version) */
    this.level = 1; this.triesLeft = 3; this.score = 0; this.levelStartScore = 0;
    this.pairsFound = 0; this.moves = 0; this.ferdiMatched = false;
    this.timeLimit = LEVEL_TIMES[0]; this.timeLeft = this.timeLimit; this.elapsed = 0;
    this.timerStarted = false; this.roundOver = false; this.lockBoard = false;
    this.firstCard = null; this.gameGen = 0; this.dealSeq = 0; this.atStart = true;
    this.overlayAction = null;
    this.overlayQuitBtn = null;
    this.splashSeq = 0; this.splashAnim = null; this.splashFill = null; this.splashCrew = [];
    this.splashBackdrop = false;
    this.playBtn = null; this.faqBtn = null; this.faqBackBtn = null; this.faqLayer = null;
    this.hearts = [];
    this.endAnim = null; this.endCrew = []; this.endHearts = [];
    this.endAgainBtn = null; this.endQuitBtn = null;
    this.loseAnim = null; this.loseCrew = [];
    this.loseAgainBtn = null; this.loseQuitBtn = null;
  }

  res(rel) {
    try { return jibo.utils.PathUtils.getAssetUri(rel, this.assetPack); }
    catch (e) { return 'file://' + path.join(__dirname, rel); }
  }

  later(fn, ms) { const id = setTimeout(fn, ms); this.timeouts.push(id); return id; }

  open(result) {
    const self = this;
    this.closed = false;
    if (this.view) return; /* already open (framework refresh) */
    PIXI = global.PIXI;
    const views = jibo.face && jibo.face.views;
    if (!views || !views.createView || !views.changeView || !PIXI) {
      this.exit({ noElementsOfSurprise: true });
      return;
    }
    this.view = views.createView('View', {
      viewConfig: { type: 'View', id: 'robot-memory-match', category: 'gui', ignoreSwipeDown: true, transitionStageOnly: true },
      componentConfigs: []
    });
    if (!this.view) { this.exit({ noElementsOfSurprise: true }); return; }
    this.view.addAction(views.ActionData.CALLBACK, { callback: function () {
      self.exit({ noElementsOfSurprise: true });
    } }, true, false, views.GESTURE.SWIPE_DOWN);
    views.changeView({ addView: this.view, transitionOpen: views.TRANSITION.IN, transitionClose: views.TRANSITION.OUT },
      function () {},
      function () {},
      function () {
        if (self.closed) return;
        self.buildStage();
        soundUri = function (rel) { return self.res(rel); };
        preloadSounds();
        /* The splash comes first and strictly only the splash
           (Miraenda's rule): the page behind the canvas starts as the
           splash's own purple gradient, buildStage put the splash
           backdrop up, and the ONLY art that loads now is the splash's
           own crew. None of the game's card art loads until the splash
           has finished and is gone — see showSplash. */
        self.later(function () {
          if (self.closed) return;
          self.loadSplashTextures(function () {
            if (self.closed) return;
            self.stopGame();
            self.showSplash();
            self.tickId = setInterval(function () { self.tick(); }, 25);
          });
        }, 800);
      });
  }

  close(done) {
    this.closed = true;
    if (this.timerId) { clearInterval(this.timerId); this.timerId = null; }
    if (this.tickId) { clearInterval(this.tickId); this.tickId = null; }
    this.timeouts.forEach(function (id) { clearTimeout(id); });
    this.timeouts = [];
    stopAllSounds();
    const finish = function () { done(); };
    this.view = null;
    try {
      jibo.face.views.changeView({ removeAll: true, leaveEmpty: true }, finish, finish);
    } catch (e) { finish(); }
  }

  loadTextures(done) {
    const self = this;
    const loader = new PIXI.loaders.Loader();
    const ids = ROBOTS.map(function (r) { return r.id; }).concat([FERDI.id]);
    ids.forEach(function (id) { loader.add(id, self.res('cards/' + id + '.png')); });
    loader.add('back', self.res('cards/back.png'));
    ['heart-e75480', 'heart-f2789f', 'heart-gold', 'heart-f6a8b8', 'heart-empty'].forEach(function (h) {
      loader.add(h, self.res('cards/' + h + '.png'));
    });
    loader.load(function (l, resources) {
      Object.keys(resources).forEach(function (k) { self.textures[k] = resources[k].texture; });
      done();
    });
  }

  /* Phase one of loading: ONLY the five crew pictures the splash itself
     shows. The game's card art is a separate, later load (loadTextures),
     called only once the splash has finished and is gone. */
  loadSplashTextures(done) {
    const self = this;
    const loader = new PIXI.loaders.Loader();
    ['emo', 'loona', 'jibo', 'ferdi', 'aibo'].forEach(function (id) {
      loader.add(id, self.res('cards/' + id + '.png'));
    });
    loader.load(function (l, resources) {
      Object.keys(resources).forEach(function (k) { self.textures[k] = resources[k].texture; });
      done();
    });
  }

  /* ---------- stage construction ---------- */
  buildStage() {
    const stage = this.view.stage;
    /* background: cream with soft purple/gold glows, like the Charm page */
    const bg = new PIXI.Graphics();
    bg.beginFill(CREAM); bg.drawRect(0, 0, W, H); bg.endFill();
    bg.beginFill(PURPLE, 0.07); bg.drawCircle(120, 40, 300); bg.endFill();
    bg.beginFill(GOLD, 0.10); bg.drawCircle(1180, 660, 320); bg.endFill();
    bg.beginFill(PURPLE, 0.05); bg.drawCircle(1150, 60, 200); bg.endFill();
    stage.addChild(bg);

    this.buildSidePanel(stage);

    this.boardLayer = new PIXI.Container();
    stage.addChild(this.boardLayer);
    this.heartsLayer = new PIXI.Container();
    stage.addChild(this.heartsLayer);
    this.buildPopup(stage);
    this.overlayLayer = new PIXI.Container();
    this.overlayLayer.visible = false;
    stage.addChild(this.overlayLayer);
    this.splashLayer = new PIXI.Container();
    this.splashLayer.visible = false;
    stage.addChild(this.splashLayer);
    this.endLayer = new PIXI.Container();
    this.endLayer.visible = false;
    stage.addChild(this.endLayer);
    this.loseLayer = new PIXI.Container();
    this.loseLayer.visible = false;
    stage.addChild(this.loseLayer);
    /* the FAQ rules screen sits above everything else while it is open */
    this.faqLayer = new PIXI.Container();
    this.faqLayer.visible = false;
    stage.addChild(this.faqLayer);
    /* The splash backdrop goes up the moment the stage is built, before
       the card art has loaded, so the first thing seen when the skill
       opens is the splash — never the game board. */
    this.buildSplashBackdrop();
    this.splashLayer.visible = true;
  }

  buildSidePanel(stage) {
    const self = this;
    /* one white rounded panel holding every stat that used to sit across
       the top, so the board gets the whole left of the screen */
    const panel = new PIXI.Graphics();
    panel.lineStyle(2, CHIP_BORDER, 1); panel.beginFill(0xFFFFFF);
    roundRect(panel, PANEL_X, PANEL_Y, PANEL_W, PANEL_H, 20); panel.endFill();
    stage.addChild(panel);

    const stat = function (label, labelY, valueY) {
      const lab = makeText(label, 20, INK_SOFT, { font: FONT_BODY, weight: 'bold' });
      lab.position.set(PANEL_CX, labelY);
      stage.addChild(lab);
      const val = makeText('', 44, PURPLE_DEEP);
      val.position.set(PANEL_CX, valueY);
      stage.addChild(val);
      return val;
    };
    this.levelValue = stat('LEVEL', 62, 100);
    this.timeValue = stat('TIME LEFT', 150, 188);
    this.scoreValue = stat('SCORE', 262, 300);
    this.pairsValue = stat('PAIRS', 352, 390);

    /* time bar, inside the panel under the TIME LEFT value */
    const barBg = new PIXI.Graphics();
    barBg.beginFill(0xF0E2C4); roundRect(barBg, TIMEBAR_X, TIMEBAR_Y, TIMEBAR_W, 14, 7); barBg.endFill();
    stage.addChild(barBg);
    this.timeFill = new PIXI.Graphics();
    stage.addChild(this.timeFill);

    /* tries left, as heart sprites under their label */
    const triesLab = makeText('TRIES LEFT', 20, INK_SOFT, { font: FONT_BODY, weight: 'bold' });
    triesLab.position.set(PANEL_CX, 440);
    stage.addChild(triesLab);
    this.tryHearts = [];
    for (let i = 0; i < 3; i++) {
      const s = new PIXI.Sprite(this.textures['heart-e75480'] || PIXI.Texture.EMPTY);
      s.width = 38; s.height = 38; s.anchor.set(0.5, 0.5);
      s.position.set(PANEL_CX + (i - 1) * 48, 475);
      stage.addChild(s);
      this.tryHearts.push(s);
    }

    /* board controls under the panel: Restart, Quit (every level), mute */
    this.restartBtn = this.makePill(280, 56, PURPLE, 0xFFFFFF, 'Restart', function () { self.restartLevel(); });
    this.restartBtn.container.position.set(PANEL_CX, 546);
    stage.addChild(this.restartBtn.container);
    this.quitBtn = this.makePill(280, 56, 0xFFFFFF, PURPLE_DEEP, 'Quit', function () { self.quitSkill(); });
    this.quitBtn.container.position.set(PANEL_CX, 614);
    stage.addChild(this.quitBtn.container);
    this.buildMute(stage);
  }

  buildMute(stage) {
    const self = this;
    const c = new PIXI.Container();
    c.position.set(1222, 682);
    const g = new PIXI.Graphics();
    g.lineStyle(2, CHIP_BORDER, 1); g.beginFill(0xFFFFFF);
    g.drawCircle(0, 0, 26); g.endFill();
    c.addChild(g);
    const drawSpeaker = function (graph, withWaves) {
      graph.beginFill(PURPLE_DEEP);
      graph.drawRect(-11, -4.5, 6, 9);
      graph.drawPolygon([-5, -8, 5, -15, 5, 15, -5, 8]);
      graph.endFill();
      if (withWaves) {
        graph.lineStyle(2.4, PURPLE_DEEP, 1);
        graph.arc(6, 0, 7, -0.9, 0.9);
        graph.arc(6, 0, 12, -0.9, 0.9);
      } else {
        graph.lineStyle(3, RED, 1);
        graph.moveTo(4, -9); graph.lineTo(15, 9);
        graph.moveTo(15, -9); graph.lineTo(4, 9);
      }
    };
    this.spkOn = new PIXI.Graphics(); drawSpeaker(this.spkOn, true);
    this.spkOff = new PIXI.Graphics(); drawSpeaker(this.spkOff, false);
    this.spkOff.visible = false;
    c.addChild(this.spkOn); c.addChild(this.spkOff);
    c.interactive = true; c.buttonMode = true;
    c.hitArea = new PIXI.Rectangle(-27, -27, 54, 54);
    c.on('pointertap', function () { self.toggleMute(); });
    this.muteBtn = c;
    stage.addChild(c);
    this.soundLabel = makeText('Sound on', 20, INK_SOFT, { font: FONT_BODY, weight: 'normal' });
    this.soundLabel.anchor.set(0, 0.5);
    this.soundLabel.position.set(958, 682);
    stage.addChild(this.soundLabel);
  }

  toggleMute() {
    muted = !muted;
    this.spkOn.visible = !muted;
    this.spkOff.visible = muted;
    if (this.soundLabel) this.soundLabel.text = muted ? 'Sound off' : 'Sound on';
    if (muted) stopAllSounds();
    else sndFlip();
  }

  makePill(w, h, fill, textColor, label, onTap) {
    const c = new PIXI.Container();
    const shadow = new PIXI.Graphics();
    shadow.beginFill(0xB08D2E, fill === GOLD ? 1 : 0);
    if (fill === GOLD) { roundRect(shadow, -w / 2, -h / 2 + 4, w, h, h / 2); }
    shadow.endFill();
    const face = new PIXI.Graphics();
    if (fill === 0xFFFFFF) face.lineStyle(2, 0xD9C2F2, 1);
    face.beginFill(fill); roundRect(face, -w / 2, -h / 2, w, h, h / 2); face.endFill();
    const txt = makeText(label, 24, textColor);
    c.addChild(shadow); c.addChild(face); c.addChild(txt);
    c.interactive = true; c.buttonMode = true;
    c.hitArea = new PIXI.Rectangle(-w / 2, -h / 2, w, h);
    c.on('pointerdown', function () { c.scale.set(0.95, 0.95); });
    c.on('pointerup', function () { c.scale.set(1, 1); });
    c.on('pointerupoutside', function () { c.scale.set(1, 1); });
    c.on('pointertap', function () { onTap(); });
    return { container: c, text: txt, face: face, shadow: shadow,
      setLabel: function (s) { txt.text = s; } };
  }

  /* a square icon button, used on the splash: the green play button in
     the lower left and the gold FAQ button in the lower right. The
     caller adds its own icon (a triangle, a "?") to the container. */
  makeSquareBtn(size, fill, edge, onTap) {
    const c = new PIXI.Container();
    const face = new PIXI.Graphics();
    face.lineStyle(3, edge, 1);
    face.beginFill(fill); roundRect(face, -size / 2, -size / 2, size, size, 18); face.endFill();
    c.addChild(face);
    c.interactive = true; c.buttonMode = true;
    c.hitArea = new PIXI.Rectangle(-size / 2, -size / 2, size, size);
    c.on('pointerdown', function () { c.scale.set(0.95, 0.95); });
    c.on('pointerup', function () { c.scale.set(1, 1); });
    c.on('pointerupoutside', function () { c.scale.set(1, 1); });
    c.on('pointertap', function () { onTap(); });
    return { container: c, face: face };
  }

  buildPopup(stage) {
    const p = new PIXI.Container();
    p.position.set(640, 330);
    p.visible = false;
    const g = new PIXI.Graphics();
    g.lineStyle(3, PINK, 1); g.beginFill(PAPER);
    roundRect(g, -280, -62, 560, 124, 22); g.endFill();
    p.addChild(g);
    const t1 = makeText('Ferdi Bonus! +250', 40, 0xB03060);
    t1.position.set(0, -22);
    const t2 = makeText('Mista Ruler of the House approves', 24, INK_SOFT, { font: FONT_BODY, weight: 'normal' });
    t2.position.set(0, 26);
    p.addChild(t1); p.addChild(t2);
    this.bonusPop = p;
    this.bonusPopT = null;
    stage.addChild(p);
  }

  /* ---------- game flow (ported from the Charm version) ---------- */
  clearContainer(c) {
    while (c.children.length) {
      const ch = c.children[0];
      c.removeChild(ch);
      ch.destroy({ children: true });
    }
  }

  stopGame() {
    this.gameGen++; this.dealSeq++;
    this.stopTimer();
    this.timerStarted = false;
    this.roundOver = true; this.lockBoard = true; this.firstCard = null;
    /* no audio suspend here: stopGame runs at startup, and switching
       the sound off here left the whole game silent if it never got
       switched back on — the context is only suspended in close() */
    this.cards = [];
    this.clearContainer(this.boardLayer);
    this.clearHearts();
    this.bonusPop.visible = false; this.bonusPopT = null;
    this.hideOverlay();
    this.hideSplash();
    this.level = 1; this.score = 0; this.levelStartScore = 0; this.triesLeft = 3;
    this.moves = 0; this.pairsFound = 0; this.ferdiMatched = false;
    this.timeLimit = LEVEL_TIMES[0]; this.timeLeft = this.timeLimit; this.elapsed = 0;
    this.atStart = true;
    this.updateStats();
  }

  /* Quit leaves the game entirely, it does not go back to the start
     screen: BeSkill.exit() is the framework's way out — BEam's
     skill-registry wires the skill's 'exit' event to be.exit, which
     closes this skill and returns Jibo to his idle eye. It is the same
     call the swipe-down handler in open() uses. The start screen is
     only what a launch shows. */
  quitSkill() { this.exit({ noElementsOfSurprise: true }); }

  /* A new run: score back to zero and tries back to 3 — this is the
     only place tries refill. */
  fullRestart() { this.score = 0; this.levelStartScore = 0; this.triesLeft = 3; this.startLevel(1); }

  /* Restart: a fresh go at the level you're already on — dealBoard
     returns the score to what it was when this level began, but tries
     are lives for the whole run, so a lost try stays lost. */
  restartLevel() {
    if (this.atStart) return;
    this.dealBoard();
  }

  startLevel(lv) {
    if (lv > MAX_LEVEL) { this.showFinish(); return; }
    this.level = lv; this.levelStartScore = this.score;
    this.dealBoard();
  }

  dealBoard() {
    this.gameGen++;
    const gen = ++this.dealSeq;
    const self = this;
    this.stopTimer();
    this.timerStarted = false; this.roundOver = false;
    this.moves = 0; this.pairsFound = 0; this.ferdiMatched = false;
    this.firstCard = null; this.lockBoard = false;
    this.timeLimit = LEVEL_TIMES[this.level - 1];
    this.timeLeft = this.timeLimit; this.elapsed = 0;
    this.score = this.levelStartScore;
    this.hideOverlay();
    this.clearHearts();
    this.bonusPop.visible = false; this.bonusPopT = null;
    this.clearContainer(this.boardLayer);
    this.cards = [];
    const pool = ROBOTS.slice();
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const t = pool[i]; pool[i] = pool[j]; pool[j] = t;
    }
    const picks = pool.slice(0, PAIRS_PER_ROUND - 1);
    picks.push(FERDI);
    let deck = [];
    picks.forEach(function (r) { deck.push(r, r); });
    for (let i = deck.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const t = deck[i]; deck[i] = deck[j]; deck[j] = t;
    }
    this.firstCard = null;
    this.roundOver = false;
    this.lockBoard = true;
    deck.forEach(function (r, i) {
      const card = self.makeCard(r, i);
      self.cards.push(card);
      self.boardLayer.addChild(card.group);
    });
    /* intro: face-down cards flip out one by one, backs only */
    const now = Date.now();
    this.cards.forEach(function (c, i) {
      c.dealAnim = { start: now + i * 70, dur: 500 };
      c.group.alpha = 0;
    });
    sndIntro();
    this.later(function () {
      if (gen === self.dealSeq && !self.roundOver) self.lockBoard = false;
    }, deck.length * 70 + 560);
    this.updateStats();
  }

  makeCard(data, idx) {
    const self = this;
    const col = idx % 4, row = Math.floor(idx / 4);
    const cx = BOARD_X + col * (CARD_W + GAP_X) + CARD_W / 2;
    const cy = BOARD_Y + row * (CARD_H + GAP_Y) + CARD_H / 2;
    const group = new PIXI.Container();
    group.position.set(cx, cy);
    const body = new PIXI.Container();
    body.position.set(-CARD_W / 2, -CARD_H / 2);
    group.addChild(body);
    const sh = new PIXI.Graphics();
    sh.beginFill(0x2E2140, 0.16); roundRect(sh, 3, 6, CARD_W, CARD_H, 14); sh.endFill();
    body.addChild(sh);
    const inner = new PIXI.Container();
    inner.pivot.set(CARD_W / 2, CARD_H / 2);
    inner.position.set(CARD_W / 2, CARD_H / 2);
    body.addChild(inner);
    const backSprite = new PIXI.Sprite(this.textures.back);
    backSprite.width = CARD_W - 4; backSprite.height = CARD_H - 4;
    backSprite.position.set(2, 2);
    inner.addChild(backSprite);
    const front = new PIXI.Container();
    front.visible = false;
    const faceG = new PIXI.Graphics();
    faceG.beginFill(PAPER); roundRect(faceG, 0, 0, CARD_W, CARD_H, 14); faceG.endFill();
    front.addChild(faceG);
    const borderG = new PIXI.Graphics();
    front.addChild(borderG);
    const art = new PIXI.Sprite(this.textures[data.id]);
    art.width = 168; art.height = 168;
    art.position.set((CARD_W - 168) / 2, 6);
    front.addChild(art);
    const nameT = makeText(data.name, 22, PURPLE_DEEP);
    nameT.position.set(CARD_W / 2, CARD_H - 16);
    if (nameT.width > CARD_W - 12) { const s = (CARD_W - 12) / nameT.width; nameT.scale.set(s, s); }
    front.addChild(nameT);
    inner.addChild(front);
    group.interactive = true; group.buttonMode = true;
    group.hitArea = new PIXI.Rectangle(-CARD_W / 2, -CARD_H / 2, CARD_W, CARD_H);
    const card = { data: data, group: group, inner: inner, backSprite: backSprite, front: front,
      borderG: borderG, flipped: false, matched: false, flipAnim: null, dealAnim: null,
      popAnim: null, baseY: cy };
    group.on('pointertap', function () { self.onCardTap(card); });
    this.drawCardBorder(card, CARD_BORDER);
    return card;
  }

  drawCardBorder(card, color) {
    const g = card.borderG;
    g.clear();
    g.lineStyle(3, color, 1);
    roundRect(g, 1.5, 1.5, CARD_W - 3, CARD_H - 3, 13);
  }

  flipCard(card, toFront) {
    card.flipAnim = { start: Date.now(), dur: 380, toFront: toFront, swapped: false };
  }

  startTimer() {
    if (this.timerStarted || this.roundOver) return;
    this.timerStarted = true;
    const self = this;
    this.timerId = setInterval(function () {
      self.elapsed++;
      self.timeLeft--;
      if (self.timeLeft <= 5 && self.timeLeft > 0) sndTick();
      self.renderTime();
      if (self.timeLeft <= 0) self.onTimeUp();
    }, 1000);
    this.renderTime();
  }

  stopTimer() {
    if (this.timerId) { clearInterval(this.timerId); this.timerId = null; }
  }

  renderTime() {
    if (!this.timeValue) return;
    this.timeValue.text = fmtTime(this.timeLeft);
    const low = this.timerStarted && this.timeLeft <= 10;
    this.timeValue.style.fill = low ? RED : PURPLE_DEEP;
    const pct = this.timeLimit ? Math.max(0, this.timeLeft / this.timeLimit) : 0;
    const g = this.timeFill;
    g.clear();
    g.beginFill(low ? RED : GOLD);
    if (pct > 0) roundRect(g, TIMEBAR_X, TIMEBAR_Y, Math.max(12, TIMEBAR_W * pct), 14, 7);
    g.endFill();
  }

  updateStats() {
    this.levelValue.text = String(this.level);
    this.scoreValue.text = String(this.score);
    this.pairsValue.text = this.pairsFound + ' of ' + PAIRS_PER_ROUND;
    const self = this;
    this.tryHearts.forEach(function (s, i) {
      s.texture = self.textures[i < self.triesLeft ? 'heart-e75480' : 'heart-empty'] || PIXI.Texture.EMPTY;
    });
    this.updateChrome();
    this.renderTime();
  }

  updateChrome() {
    const show = !this.atStart;
    this.restartBtn.container.visible = show;
    this.muteBtn.visible = show;
    if (this.soundLabel) this.soundLabel.visible = show;
    this.quitBtn.container.visible = show;
  }

  onCardTap(card) {
    if (this.atStart || this.roundOver || this.lockBoard || card.matched || card.flipped || card.flipAnim) return;
    this.startTimer();
    card.flipped = true;
    this.flipCard(card, true);
    sndFlip();
    if (!this.firstCard) { this.firstCard = card; return; }
    const first = this.firstCard;
    this.firstCard = null;
    this.moves++;
    this.updateStats();
    if (first.data.id === card.data.id) {
      first.matched = card.matched = true;
      this.pairsFound++;
      const isFerdi = card.data.id === FERDI.id;
      this.score += isFerdi ? POINTS_FERDI : POINTS_MATCH;
      if (isFerdi) { this.ferdiMatched = true; sndFerdi(); this.showFerdiBonus(); }
      else sndMatch();
      const self = this;
      this.later(function () {
        self.drawCardBorder(first, isFerdi ? PINK : GOLD);
        self.drawCardBorder(card, isFerdi ? PINK : GOLD);
        first.popAnim = { start: Date.now(), dur: 350 };
        card.popAnim = { start: Date.now(), dur: 350 };
      }, 390);
      this.updateStats();
      if (this.pairsFound === PAIRS_PER_ROUND) this.onLevelComplete();
    } else {
      this.lockBoard = true;
      const gen = this.gameGen;
      const self = this;
      this.later(function () {
        if (gen !== self.gameGen) return;
        first.flipped = card.flipped = false;
        self.flipCard(first, false);
        self.flipCard(card, false);
        self.lockBoard = false;
      }, 850);
    }
  }

  onTimeUp() {
    if (this.roundOver) return;
    this.roundOver = true;
    this.stopTimer();
    this.lockBoard = true;
    this.timeLeft = 0;
    this.renderTime();
    this.triesLeft--;
    if (this.triesLeft > 0) {
      sndLose();
      this.score = this.levelStartScore;
      this.showOverlay({
        title: "Time's up!",
        score: this.score + ' points',
        stats: 'Level ' + this.level + ' · Found ' + this.pairsFound + ' of ' + PAIRS_PER_ROUND + ' pairs · Moves ' + this.moves,
        ferdi: 'Time ran out on Level ' + this.level + ', so you lose a try. You have ' +
          this.triesLeft + (this.triesLeft === 1 ? ' try' : ' tries') +
          " left for the whole game — lost tries don't come back between levels. Points from this try don't count.",
        btn: 'Try Level ' + this.level + ' again', action: 'retry', quit: false
      });
    } else {
      this.score = this.levelStartScore;
      this.showLoseSplash();
    }
    this.updateStats();
  }

  onLevelComplete() {
    this.roundOver = true;
    this.stopTimer();
    const gen = this.gameGen;
    const self = this;
    if (this.level >= MAX_LEVEL) {
      this.later(function () { if (gen === self.gameGen) self.showFinish(); }, 650);
      this.updateStats();
      return;
    }
    const nextTime = LEVEL_TIMES[this.level];
    this.later(function () {
      if (gen !== self.gameGen) return;
      self.showOverlay({
        title: 'Level ' + self.level + ' complete!',
        score: self.score + ' points',
        stats: 'Moves ' + self.moves + ' · Time used ' + fmtTime(self.elapsed) + ' · ' +
          fmtTime(self.timeLeft) + ' to spare · Pairs ' + self.pairsFound + ' of ' + PAIRS_PER_ROUND,
        ferdi: (self.ferdiMatched ? 'Ferdi bonus earned — hearts and +250 included. ' : '') +
          'Next: Level ' + (self.level + 1) + ' gives you ' + nextTime + ' seconds. You have ' +
          self.triesLeft + (self.triesLeft === 1 ? ' try' : ' tries') + ' left — they carry over, no refill.',
        btn: 'Start Level ' + (self.level + 1), action: 'next', quit: true
      });
      sndWin();
    }, 650);
    this.updateStats();
  }

  showFinish() {
    this.showEndSplash();
  }
  /* The win screen is a full splash screen, not a window (Miraenda's
     design, approved from the animated preview): the game's name, the
     win title and final score, then the crew parade — the robots walk
     in from the right and stop in a line, Jibo HOPS because he has no
     legs, Ferdi walks in LAST — hearts once everyone is lined up, and
     Play again / Quit. Sounds: a hooray, with Ferdi purring under it. */
  showEndSplash() {
    const self = this;
    const L = this.endLayer;
    this.clearContainer(L);
    const bands = 36, bandH = H / bands;
    const g = new PIXI.Graphics();
    for (let i = 0; i < bands; i++) {
      const t = i / (bands - 1);
      const r = Math.round(0x6A + (0x43 - 0x6A) * t);
      const gg = Math.round(0x1B + (0x10 - 0x1B) * t);
      const b = Math.round(0x9A + (0x5F - 0x9A) * t);
      g.beginFill((r << 16) | (gg << 8) | b);
      g.drawRect(0, i * bandH, W, bandH + 1);
      g.endFill();
    }
    L.addChild(g);
    const name = makeText('Robot Memory Match', 58, CREAM);
    name.position.set(640, 108);
    L.addChild(name);
    const title = makeText('You finished all 10 levels!', 44, GOLD);
    title.position.set(640, 172);
    L.addChild(title);
    const score = makeText('Final score: ' + this.score + ' points', 30, LILAC, { font: FONT_BODY, weight: 'normal' });
    score.position.set(640, 224);
    L.addChild(score);
    const crewSpec = [['emo', 110, 279, 0, 'walk'], ['loona', 110, 407, 500, 'walk'],
      ['jibo', 180, 535, 1000, 'hop'], ['aibo', 110, 733, 1500, 'walk'], ['ferdi', 140, 861, 2000, 'walk']];
    this.endCrew = [];
    crewSpec.forEach(function (c) {
      const sp = new PIXI.Sprite(self.textures['back']);
      sp.width = c[1]; sp.height = c[1];
      sp.anchor.set(0, 1);
      sp.position.set(1310, 478);
      sp.visible = false;
      L.addChild(sp);
      /* they come in as card backs and flip to reveal themselves
         (Miraenda's design): EMO and Loona start flipping where the
         Play again button begins on the right (card centre at x=675);
         Jibo onward flip just before they stop in their position */
      const travel = (1310 - c[2]) / 0.43;
      const flipStart = (c[0] === 'emo' || c[0] === 'loona')
        ? (1310 + c[1] / 2 - 675) / 0.43 : travel - 550;
      self.endCrew.push({ sprite: sp, name: c[0], size: c[1], spot: c[2], delay: c[3], motion: c[4], flipStart: flipStart });
    });
    const again = this.makePill(250, 56, GOLD, GOLD_DEEP, 'Play again', function () { self.hideEndSplash(); self.fullRestart(); });
    again.container.position.set(550, 576);
    L.addChild(again.container);
    this.endAgainBtn = again;
    const quit = this.makePill(150, 56, 0xFFFFFF, PURPLE_DEEP, 'Quit', function () { self.quitSkill(); });
    quit.container.position.set(780, 576);
    L.addChild(quit.container);
    this.endQuitBtn = quit;
    const ferdi = makeText((this.ferdiMatched ? 'Ferdi bonus earned on the last level too. ' : '') +
      'Jibo, Ferdi and the whole gang are celebrating!', 22, 0xF096BE, { font: FONT_BODY, weight: 'normal' });
    ferdi.position.set(640, 652);
    L.addChild(ferdi);
    L.visible = true;
    this.boardLayer.interactiveChildren = false;
    this.endHearts = [];
    this.endAnim = { start: Date.now(), heartsDone: false };
    sndCheer();
    sndPurr();
  }
  hideEndSplash() {
    this.endLayer.visible = false;
    this.endAnim = null;
    this.endCrew = [];
    this.endHearts = [];
    this.boardLayer.interactiveChildren = true;
  }
  spawnEndHearts() {
    const now = Date.now();
    for (let i = 0; i < 14; i++) {
      const tex = this.textures[HEART_COLORS[i % HEART_COLORS.length]];
      if (!tex) continue;
      const s = new PIXI.Sprite(tex);
      const size = 22 + Math.random() * 26;
      s.width = size; s.height = size;
      s.anchor.set(0.5, 0.5);
      const x0 = 640 + (Math.random() * 2 - 1) * 400;
      s.position.set(x0, 745);
      s.alpha = 0;
      this.endLayer.addChild(s);
      this.endHearts.push({ sprite: s, x0: x0, start: now, delay: Math.random() * 450,
        dur: 1700, wob: Math.random() * 6.28 });
    }
  }

  /* The lose screen is a full splash too (Miraenda's design, approved
     from the animated preview): ORANGE gradient so it can never be
     mistaken for the purple win screen, the game's name, 'Game over',
     the final score and the level reached, then the crew walks out to
     the left — face-first at first, flipping to their card backs as
     they go, Ferdi last — while a sad trombone plays. */
  showLoseSplash() {
    const self = this;
    const L = this.loseLayer;
    this.clearContainer(L);
    const bands = 36, bandH = H / bands;
    const g = new PIXI.Graphics();
    for (let i = 0; i < bands; i++) {
      const t = i / (bands - 1);
      const r = Math.round(0xF0 + (0xB2 - 0xF0) * t);
      const gg = Math.round(0x8A + (0x4A - 0x8A) * t);
      const b = Math.round(0x24 + (0x0A - 0x24) * t);
      g.beginFill((r << 16) | (gg << 8) | b);
      g.drawRect(0, i * bandH, W, bandH + 1);
      g.endFill();
    }
    L.addChild(g);
    const name = makeText('Robot Memory Match', 58, CREAM);
    name.position.set(640, 108);
    L.addChild(name);
    const title = makeText('Game over', 44, 0x502404);
    title.position.set(640, 172);
    L.addChild(title);
    const score = makeText('Final score: ' + this.score + ' points · You reached Level ' + this.level, 26, 0xFFE8C8, { font: FONT_BODY, weight: 'normal' });
    score.position.set(640, 224);
    L.addChild(score);
    const crewSpec = [['emo', 110, 279, 600, 'walk'], ['loona', 110, 407, 1000, 'walk'],
      ['jibo', 180, 535, 1400, 'hop'], ['aibo', 110, 733, 1800, 'walk'], ['ferdi', 140, 861, 2200, 'walk']];
    this.loseCrew = [];
    crewSpec.forEach(function (c) {
      const sp = new PIXI.Sprite(self.textures[c[0]]);
      sp.width = c[1]; sp.height = c[1];
      sp.anchor.set(0, 1);
      sp.position.set(c[2], 478);
      L.addChild(sp);
      self.loseCrew.push({ sprite: sp, name: c[0], size: c[1], spot: c[2], delay: c[3], motion: c[4] });
    });
    const again = this.makePill(250, 56, CREAM, 0x502404, 'Play again', function () { self.hideLoseSplash(); self.fullRestart(); });
    again.container.position.set(550, 576);
    L.addChild(again.container);
    this.loseAgainBtn = again;
    const quit = this.makePill(150, 56, 0xFFFFFF, PURPLE_DEEP, 'Quit', function () { self.quitSkill(); });
    quit.container.position.set(780, 576);
    L.addChild(quit.container);
    this.loseQuitBtn = quit;
    const line = makeText('All 3 tries are gone, so this run is over', 22, 0xFFDCB4, { font: FONT_BODY, weight: 'normal' });
    line.position.set(640, 652);
    L.addChild(line);
    L.visible = true;
    this.boardLayer.interactiveChildren = false;
    this.loseAnim = { start: Date.now() };
    sndSadTrombone();
  }
  hideLoseSplash() {
    this.loseLayer.visible = false;
    this.loseAnim = null;
    this.loseCrew = [];
    this.boardLayer.interactiveChildren = true;
  }

  showFerdiBonus() {
    this.showHearts();
    this.bonusPop.visible = true;
    this.bonusPopT = { start: Date.now() };
  }

  showHearts() {
    const now = Date.now();
    for (let i = 0; i < 16; i++) {
      const tex = this.textures[HEART_COLORS[i % HEART_COLORS.length]];
      if (!tex) continue;
      const s = new PIXI.Sprite(tex);
      const size = 22 + Math.random() * 30;
      s.width = size; s.height = size;
      s.anchor.set(0.5, 0.5);
      const x0 = 640 + (Math.random() * 2 - 1) * 430;
      s.position.set(x0, 745);
      s.alpha = 0;
      this.heartsLayer.addChild(s);
      this.hearts.push({ sprite: s, x0: x0, start: now, delay: Math.random() * 450,
        dur: 1600, wob: Math.random() * 6.28 });
    }
  }

  clearHearts() {
    this.hearts.forEach(function (h) {
      if (h.sprite.parent) h.sprite.parent.removeChild(h.sprite);
      h.sprite.destroy();
    });
    this.hearts = [];
  }

  /* ---------- overlays ---------- */
  hideOverlay() {
    if (!this.overlayLayer) return;
    this.overlayLayer.visible = false;
    this.clearContainer(this.overlayLayer);
    if (this.boardLayer) this.boardLayer.interactiveChildren = true;
  }

  /* Splash screen (approved by Miraenda from the mockup, Dec 19, 2026;
     layout revised by her Dec 20, 2026): purple gradient, the crew, the
     title and a loading bar that fills gold while the splash loads and
     turns green once it is fully loaded. The splash then waits: a green
     square play button in the lower left starts the game, and a gold
     square FAQ button in the lower right opens the rules. There is no
     centred Start pill and the splash never starts by itself. Everything
     is sized for Jibo's 1280x720 screen with wide margins, so no text
     is cut off. */
  /* Everything on the splash that does not need the card art: gradient,
     title, lines, loading-bar track and fill. Built at stage build so it
     is on screen from the very first frame, before loading finishes. */
  buildSplashBackdrop() {
    const L = this.splashLayer;
    this.clearContainer(L);
    /* purple gradient backdrop, drawn as horizontal bands */
    const bands = 36, bandH = H / bands;
    const g = new PIXI.Graphics();
    for (let i = 0; i < bands; i++) {
      const t = i / (bands - 1);
      const r = Math.round(0x6A + (0x43 - 0x6A) * t);
      const gg = Math.round(0x1B + (0x10 - 0x1B) * t);
      const b = Math.round(0x9A + (0x5F - 0x9A) * t);
      g.beginFill((r << 16) | (gg << 8) | b);
      g.drawRect(0, i * bandH, W, bandH + 1);
      g.endFill();
    }
    L.addChild(g);
    const title = makeText('Robot Memory Match', 76, CREAM);
    title.position.set(640, 400);
    L.addChild(title);
    const sub = makeText('Find all 6 pairs before time runs out', 31, LILAC, { font: FONT_BODY, weight: 'normal' });
    sub.position.set(640, 456);
    L.addChild(sub);
    const note = makeText('Level 1 gives you 90 seconds', 27, LILAC_DIM, { font: FONT_BODY, weight: 'normal' });
    note.position.set(640, 494);
    L.addChild(note);
    const track = new PIXI.Graphics();
    track.beginFill(SPLASH_TRACK); roundRect(track, 380, 536, 520, 16, 8); track.endFill();
    L.addChild(track);
    this.splashFill = new PIXI.Graphics();
    L.addChild(this.splashFill);
    const ready = makeText('Getting your robots ready…', 24, LILAC, { font: FONT_BODY, weight: 'normal' });
    ready.position.set(640, 584);
    L.addChild(ready);
    this.splashBackdrop = true;
  }

  showSplash() {
    const self = this;
    const seq = ++this.splashSeq;
    const L = this.splashLayer;
    if (!this.splashBackdrop) this.buildSplashBackdrop();
    /* crew row: EMO, Loona, Jibo (hero), Ferdi, aibo — the card art */
    const crew = [['emo', 110], ['loona', 110], ['jibo', 196], ['ferdi', 146], ['aibo', 110]];
    let totalW = 0;
    crew.forEach(function (c) { totalW += c[1]; });
    totalW += (crew.length - 1) * 16;
    let cx = (W - totalW) / 2;
    this.splashCrew = [];
    crew.forEach(function (c, i) {
      const sp = new PIXI.Sprite(self.textures[c[0]]);
      sp.width = c[1]; sp.height = c[1];
      sp.anchor.set(0, 1);
      sp.position.set(cx, 318);
      L.addChild(sp);
      self.splashCrew.push({ sprite: sp, baseY: 318, phase: i * 1.1 });
      cx += c[1] + 16;
    });
    L.visible = true;
    /* The page's own built-in splash (index.html, pure HTML/CSS) has been
       the face of the skill from the very first paint; now that this
       splash — the same screen with the crew — is up, take it down. */
    try {
      if (typeof document !== 'undefined') {
        const el = document.getElementById('splash');
        if (el && el.parentNode) el.parentNode.removeChild(el);
      }
    } catch (e) {}
    this.splashAnim = { start: Date.now(), dur: 2200 };
    /* No auto-start (Miraenda's call, Dec 20): the splash waits for a
       tap on its green play button in the lower left. That tap is also
       what switches the sound on — Jibo only lets sound start from a
       tap, and every sound died while the splash started the game by
       itself on a timer. The game's art still loads only after the
       splash is gone, exactly as before — the tap is what triggers
       it now. */
    const play = this.makeSquareBtn(84, GREEN, GREEN_DEEP, function () { self.onStartTap(seq); });
    const tri = new PIXI.Graphics();
    tri.beginFill(0xFFFFFF);
    tri.drawPolygon([-13, -19, -13, 19, 21, 0]);
    tri.endFill();
    play.container.addChild(tri);
    play.container.position.set(92, 628);
    L.addChild(play.container);
    this.playBtn = play;
    /* the gold FAQ button in the lower right opens the rules over
       the splash; the rules are the Space version's "How to play"
       list, with no list of the cards — players find those by playing */
    const faq = this.makeSquareBtn(84, GOLD, GOLD_DEEP, function () { self.showFaq(seq); });
    const qm = makeText('?', 52, PURPLE_DEEP);
    faq.container.addChild(qm);
    faq.container.position.set(1188, 628);
    L.addChild(faq.container);
    this.faqBtn = faq;
  }

  /* the rules screen, over the splash: the "How to play" list from
     the Space version of the game. No roster, no list of the cards. */
  showFaq(seq) {
    if (seq !== this.splashSeq || this.closed || !this.atStart) return;
    const self = this;
    const L = this.faqLayer;
    this.clearContainer(L);
    const dim = new PIXI.Graphics();
    dim.beginFill(PURPLE_DEEP, 0.97); dim.drawRect(0, 0, W, H); dim.endFill();
    L.addChild(dim);
    /* cream panel behind the rules text only — the title above it
       and the Back button below it stay on the purple */
    const panel = new PIXI.Graphics();
    panel.beginFill(CREAM); roundRect(panel, 124, 84, 1032, 540, 20); panel.endFill();
    L.addChild(panel);
    const title = makeText('How to play', 44, CREAM);
    title.position.set(640, 56);
    L.addChild(title);
    /* each rule with the number of wrapped lines it takes at this
       size, so the list can be spaced without measuring text */
    const rules = [
      ['Tap a card to flip it over, then tap a second card. The countdown starts on your first flip.', 2],
      ['If they match, they stay face up — 100 points a pair.', 1],
      ['Each level deals 6 pairs: 5 robots drawn at random from the full collection, plus 1 pair of Ferdi.', 2],
      ['Match the Ferdi pair for a +250 bonus and a shower of hearts. No match, no bonus.', 2],
      ['10 levels in all, and they get faster: Level 1 gives you 90 seconds, Level 2 gives 75, then 60, 50, 45, 40, 35, 30, 25, and only 20 seconds on Level 10.', 2],
      ['You can lose: if time runs out before you find all 6 pairs, you lose a life. You get 3 lives for the whole game, carrying over from level to level with no refills. Lose all 3 and the game is over.', 3],
      ['Clear a level to advance, and your score carries over. Clear Level 10 and you win.', 2]
    ];
    /* black text on the cream panel, left-justified, with a big
       filled dot for each rule instead of a text bullet */
    const dots = new PIXI.Graphics();
    dots.beginFill(0x000000);
    let y = 104;
    rules.forEach(function (r) {
      const h = r[1] * 29;
      dots.drawCircle(162, y + 15, 7);
      const t = makeText(r[0], 23, 0x000000, { font: FONT_BODY, weight: 'normal', wrap: 940, lineHeight: 29, align: 'left' });
      t.anchor.set(0, 0.5);
      t.position.set(186, y + h / 2);
      L.addChild(t);
      y += h + 12;
    });
    dots.endFill();
    L.addChild(dots);
    const back = this.makePill(200, 52, CREAM, PURPLE_DEEP, 'Back', function () { self.hideFaq(); });
    back.container.position.set(640, 654);
    L.addChild(back.container);
    this.faqBackBtn = back;
    L.visible = true;
  }

  hideFaq() {
    if (!this.faqLayer) return;
    this.faqLayer.visible = false;
    this.clearContainer(this.faqLayer);
    this.faqBackBtn = null;
  }

  onStartTap(seq) {
    if (seq !== this.splashSeq || this.closed || !this.atStart) return;
    this.hideSplash();
    const self = this;
    /* the splash is totally gone — only now do the game's assets
       load, and Level 1 deals only once they are in */
    this.loadTextures(function () {
      if (self.closed) return;
      self.atStart = false;
      self.fullRestart();
    });
  }

  hideSplash() {
    this.splashSeq++;
    this.hideFaq();
    this.playBtn = null;
    this.faqBtn = null;
    this.splashAnim = null;
    this.splashFill = null;
    this.splashCrew = [];
    this.splashBackdrop = false;
    if (this.splashLayer) {
      this.splashLayer.visible = false;
      this.clearContainer(this.splashLayer);
    }
  }

  showOverlay(o) {
    const self = this;
    this.overlayAction = o.action;
    const L = this.overlayLayer;
    this.clearContainer(L);
    const dim = new PIXI.Graphics();
    dim.beginFill(0x2A1240, 0.55); dim.drawRect(0, 0, W, H); dim.endFill();
    L.addChild(dim);
    const panelW = o.crew ? 780 : 700;
    const panelH = o.start ? 330 : (o.crew ? 510 : 410);
    const panel = new PIXI.Container();
    panel.position.set(640, 360);
    const pg = new PIXI.Graphics();
    pg.lineStyle(3, GOLD, 1); pg.beginFill(PAPER);
    roundRect(pg, -panelW / 2, -panelH / 2, panelW, panelH, 26); pg.endFill();
    panel.addChild(pg);
    let y = -panelH / 2 + 56;
    const title = makeText(o.title, 44, PURPLE_DEEP);
    title.position.set(0, y);
    panel.addChild(title);
    y += 60;
    if (o.start) {
      const body = makeText(o.body, 24, INK_SOFT, { font: FONT_BODY, weight: 'normal', lineHeight: 34 });
      body.position.set(0, y + 16);
      panel.addChild(body);
      y += 96;
    } else {
      if (o.crew) {
        const crew = [['emo', 84], ['loona', 84], ['jibo', 150], ['ferdi', 116], ['aibo', 84]];
        let totalW = 0;
        crew.forEach(function (c) { totalW += c[1]; });
        totalW += (crew.length - 1) * 8;
        let cx = -totalW / 2;
        const base = y + 78;
        crew.forEach(function (c) {
          const sp = new PIXI.Sprite(self.textures[c[0]]);
          sp.width = c[1]; sp.height = c[1];
          sp.anchor.set(0, 1);
          sp.position.set(cx, base);
          panel.addChild(sp);
          cx += c[1] + 8;
        });
        y += 168;
      }
      const score = makeText(o.score, 54, PURPLE);
      score.position.set(0, y);
      panel.addChild(score);
      y += 50;
      const stats = makeText(o.stats, 21, INK_SOFT, { font: FONT_BODY, weight: 'normal', wrap: panelW - 90 });
      stats.position.set(0, y);
      panel.addChild(stats);
      y += 40;
      if (o.ferdi) {
        const f = makeText(o.ferdi, 21, 0xB03060, { font: FONT_BODY, weight: 'normal', wrap: panelW - 90, lineHeight: 27 });
        f.position.set(0, y + 16);
        panel.addChild(f);
        y += 76;
      }
    }
    const btnY = panelH / 2 - 56;
    const primary = this.makePill(330, 56, GOLD, GOLD_DEEP, o.btn, function () { self.onOverlayPrimary(); });
    primary.container.position.set(o.quit ? -95 : 0, btnY);
    panel.addChild(primary.container);
    this.overlayQuitBtn = null;
    if (o.quit) {
      const q = this.makePill(150, 56, 0xFFFFFF, PURPLE_DEEP, 'Quit', function () { self.quitSkill(); });
      q.container.position.set(185, btnY);
      panel.addChild(q.container);
      this.overlayQuitBtn = q;
    }
    L.addChild(panel);
    L.visible = true;
    this.boardLayer.interactiveChildren = false;
  }

  onOverlayPrimary() {
    const a = this.overlayAction;
    this.hideOverlay();
    if (a === 'next') {
      this.levelStartScore = this.score;
      this.startLevel(this.level + 1);
    } else if (a === 'retry') {
      this.dealBoard(); /* same level, tries keep their remaining count */
    } else if (a === 'restart') {
      this.fullRestart();
    }
  }

  /* ---------- animation tick (elapsed-time based) ---------- */
  tick() {
    const now = Date.now();
    for (let i = 0; i < this.cards.length; i++) {
      const card = this.cards[i];
      if (card.dealAnim) {
        const d = card.dealAnim;
        if (now < d.start) { card.group.alpha = 0; }
        else {
          const p = Math.min(1, (now - d.start) / d.dur);
          const e = easeOutBack(p);
          card.group.alpha = Math.min(1, p * 2);
          card.group.position.y = card.baseY - 30 * (1 - e);
          card.inner.scale.set(Math.max(0.01, e), 0.65 + 0.35 * e);
          if (p >= 1) { card.dealAnim = null; card.group.alpha = 1; card.group.position.y = card.baseY; card.inner.scale.set(1, 1); }
        }
      }
      if (card.flipAnim) {
        const f = card.flipAnim;
        const p = Math.min(1, (now - f.start) / f.dur);
        if (p >= 1) {
          card.inner.scale.x = 1;
          card.front.visible = f.toFront;
          card.backSprite.visible = !f.toFront;
          card.flipAnim = null;
        } else if (p < 0.5) {
          card.inner.scale.x = 1 - p * 2;
        } else {
          if (!f.swapped) {
            f.swapped = true;
            card.front.visible = f.toFront;
            card.backSprite.visible = !f.toFront;
          }
          card.inner.scale.x = p * 2 - 1;
        }
      }
      if (card.popAnim) {
        const pp = Math.min(1, (now - card.popAnim.start) / card.popAnim.dur);
        const s = 1 + 0.07 * Math.sin(Math.PI * pp);
        card.group.scale.set(s, s);
        if (pp >= 1) { card.popAnim = null; card.group.scale.set(1, 1); }
      }
    }
    /* Ferdi hearts shower */
    if (this.hearts.length) {
      const alive = [];
      for (let i = 0; i < this.hearts.length; i++) {
        const h = this.hearts[i];
        const t = now - h.start - h.delay;
        if (t < 0) { alive.push(h); continue; }
        const p = t / h.dur;
        if (p >= 1) { h.sprite.destroy(); continue; }
        h.sprite.position.y = 745 - 500 * p;
        h.sprite.position.x = h.x0 + Math.sin(p * 5 + h.wob) * 14;
        h.sprite.rotation = Math.sin(p * 5 + h.wob) * 0.2;
        h.sprite.alpha = p < 0.15 ? p / 0.15 : 1 - Math.max(0, (p - 0.75) / 0.25);
        alive.push(h);
      }
      this.hearts = alive;
    }
    /* Ferdi bonus popup envelope */
    if (this.bonusPopT) {
      const t = (now - this.bonusPopT.start) / 2400;
      if (t >= 1) { this.bonusPop.visible = false; this.bonusPopT = null; }
      else {
        let s;
        if (t < 0.12) s = 0.6 + (t / 0.12) * 0.46;
        else if (t < 0.2) s = 1.06 - ((t - 0.12) / 0.08) * 0.06;
        else s = 1;
        this.bonusPop.scale.set(s, s);
        this.bonusPop.alpha = t > 0.8 ? 1 - (t - 0.8) / 0.2 : 1;
        this.bonusPop.position.y = 330 - (t > 0.8 ? ((t - 0.8) / 0.2) * 26 : 0);
      }
    }
    /* splash screen: the bar fills gold while the splash loads and
       turns green, full width, once loading is done — the splash
       itself stays up until the play button is tapped */
    if (this.splashAnim && this.splashFill) {
      const p = Math.min(1, (now - this.splashAnim.start) / this.splashAnim.dur);
      const fg = this.splashFill;
      fg.clear();
      if (p >= 1) {
        fg.beginFill(GREEN);
        roundRect(fg, 380, 536, 520, 16, 8);
      } else {
        fg.beginFill(GOLD);
        roundRect(fg, 380, 536, Math.max(16, 520 * p), 16, 8);
      }
      fg.endFill();
      this.splashCrew.forEach(function (c) {
        c.sprite.position.y = c.baseY + Math.sin(now / 450 + c.phase) * 5;
      });
    }
    /* end splash: the crew comes in from the right as card backs and
       flips to reveal itself on the way; Jibo hops; hearts once
       everyone is revealed and in place */
    if (this.endAnim) {
      const et = now - this.endAnim.start;
      let allIn = true;
      const backTex = this.textures['back'];
      const fronts = this.textures;
      this.endCrew.forEach(function (c) {
        const lt = et - c.delay;
        if (lt < 0) { allIn = false; return; }
        c.sprite.visible = true;
        const x = Math.max(c.spot, 1310 - 430 * (lt / 1000));
        let lift = 0;
        if (x > c.spot) {
          lift = c.motion === 'hop' ? Math.max(0, Math.sin(lt / 1000 * 7)) * 26
            : Math.abs(Math.sin(lt / 1000 * 10)) * 5;
        }
        if (!(x <= c.spot && lt >= c.flipStart + 350)) allIn = false;
        const cx = x + c.size / 2;
        if (lt < c.flipStart) {
          c.sprite.texture = backTex;
          c.sprite.width = c.size;
          c.sprite.position.set(x, 478 - lift);
        } else if (lt < c.flipStart + 350) {
          const p = (lt - c.flipStart) / 350;
          const sx = Math.abs(Math.cos(p * Math.PI));
          c.sprite.texture = p < 0.5 ? backTex : fronts[c.name];
          c.sprite.width = Math.max(1, c.size * sx);
          c.sprite.position.set(cx - c.sprite.width / 2, 478 - lift);
        } else {
          c.sprite.texture = fronts[c.name];
          c.sprite.width = c.size;
          c.sprite.position.set(x, 478 - lift);
        }
      });
      if (allIn && !this.endAnim.heartsDone) {
        this.endAnim.heartsDone = true;
        this.spawnEndHearts();
      }
      if (this.endHearts.length) {
        const aliveE = [];
        for (let i = 0; i < this.endHearts.length; i++) {
          const h = this.endHearts[i];
          const t = now - h.start - h.delay;
          if (t < 0) { aliveE.push(h); continue; }
          const p = t / h.dur;
          if (p >= 1) { h.sprite.destroy(); continue; }
          h.sprite.position.y = 745 - 500 * p;
          h.sprite.position.x = h.x0 + Math.sin(p * 5 + h.wob) * 14;
          h.sprite.rotation = Math.sin(p * 5 + h.wob) * 0.2;
          h.sprite.alpha = p < 0.15 ? p / 0.15 : 1 - Math.max(0, (p - 0.75) / 0.25);
          aliveE.push(h);
        }
        this.endHearts = aliveE;
      }
    }
    /* lose splash: the crew walks out to the left — you see them
       first, then each flips to its card back as it goes; Ferdi last */
    if (this.loseAnim) {
      const lt0 = now - this.loseAnim.start;
      const backTexL = this.textures['back'];
      const frontsL = this.textures;
      this.loseCrew.forEach(function (c) {
        const lt = lt0 - c.delay;
        if (lt < 0) { c.sprite.position.set(c.spot, 478); return; }
        const x = c.spot - 430 * (lt / 1000);
        if (x < -230) { c.sprite.visible = false; return; }
        c.sprite.visible = true;
        const lift = c.motion === 'hop' ? Math.max(0, Math.sin(lt / 1000 * 7)) * 26
          : Math.abs(Math.sin(lt / 1000 * 10)) * 5;
        const cx = x + c.size / 2;
        if (lt < 450) {
          c.sprite.texture = frontsL[c.name];
          c.sprite.width = c.size;
          c.sprite.position.set(x, 478 - lift);
        } else if (lt < 800) {
          const p = (lt - 450) / 350;
          const sx = Math.abs(Math.cos(p * Math.PI));
          c.sprite.texture = p < 0.5 ? frontsL[c.name] : backTexL;
          c.sprite.width = Math.max(1, c.size * sx);
          c.sprite.position.set(cx - c.sprite.width / 2, 478 - lift);
        } else {
          c.sprite.texture = backTexL;
          c.sprite.width = c.size;
          c.sprite.position.set(x, 478 - lift);
        }
      });
    }
  }
}

module.exports = RobotMemoryMatch;
