import * as T from './vendor/emojitap/index.js';   // the real library, built from dist/ by scripts/build-site.mjs (see CREDITS.md)
import { mountProcess } from './js/process.js';
import { BRAND, mountWordmark, setIdentity } from './js/brand.js';

// ---------------------------------------------------------------------------
// REPLACE IN ONE PLACE: the GitHub path every repository link on this page points to.
const REPO_SLUG = 'oficiallyAkshay/emojitap';
// FLIP IN ONE PLACE: true shows every repository link (Repository, GitHub, Issues, licence). Keep false while the repository is private; they answer 404.
const REPO_PUBLIC = false;
// PLACEHOLDER until the owner chooses (MIT is the recommendation). Shown wherever the licence is named.
const LICENSE_NAME = 'MIT';
// The large-model lane of the race: one cheap, popular model at its public price. Estimated, never called; the column head says so.
const LLM = { latencyMs: 700, inPerM: 1, outPerM: 5, outTokens: 12 };
// ---------------------------------------------------------------------------

const params = new URLSearchParams(location.search);
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches || params.has('calm');
if (calm) document.documentElement.classList.add('calm');
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
document.body.classList.remove('no-js');
mountWordmark(document); setIdentity();
for (const a of $$('a[href*="OWNER/emojitap"]')) a.href = a.href.replace('OWNER/emojitap', REPO_SLUG);
for (const n of $$('[data-license]')) n.textContent = LICENSE_NAME;
if (REPO_PUBLIC) for (const n of $$('[data-repo-link]')) n.hidden = false;

// The demo's data. While it is over 3 s late, or when it fails, each demo area shows one plain line in place of its frame (style.css .demo-off).
const DATA_SLOW_MS = 3000;
function demoState(cls, words) {
  document.body.classList.remove('demo-wait', 'demo-fail');
  if (!cls) return;
  for (const s of $$('.demo-off span')) s.textContent = words;
  document.body.classList.add(cls);
}
async function loadData() {
  const slow = setTimeout(() => demoState('demo-wait', 'The demo is slow to load.'), DATA_SLOW_MS);
  try {
    const r = await fetch('data/emojitap-data.json');
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const data = await r.json();
    demoState(null);
    return data;
  } catch {
    demoState('demo-fail', 'The demo could not load.');
    return new Promise(() => {});   // nothing below can run without the data: this module stops here
  } finally { clearTimeout(slow); }
}
const D = await loadData();
const decider = T.keywords({ keywords: D.keywords });
const slackOne = { surface: D.slack, slots: 1 };
const funCfg = { ...slackOne, mode: 'fun', decider, vocab: D.vocab, exclude: D.exclude };
const g = n => D.glyphs[n] || D.githubGlyphs[n] || '';
const STATES = ['queued', 'running', 'waiting_on_you', 'waiting_on_others', 'blocked', 'stopped', 'failed', 'done'];
const LABELS = { queued: 'queued', running: 'working', waiting_on_you: 'needs you', waiting_on_others: 'waiting', blocked: 'blocked', stopped: 'stopped', failed: 'failed', done: 'done' };
const OPTS = T.funOptions(D.slack, D.vocab, { exclude: D.exclude });
const short = (t, n = 64) => t.length > n ? t.slice(0, n - 1) + '...' : t;

// ---------------------------------------------------------------------------
// Emoji: the platform's own emoji font, as text. Nothing is redrawn.
function fill(node, key) { node.dataset.e = key; node.textContent = g(key); return node; }
const mkE = (key, cls = 'e') => fill(el('span', cls), key);

// ---------------------------------------------------------------------------
// The real picker
async function pickOnly(ev) { const t0 = performance.now(); const ops = await T.react(ev, [], funCfg); return { name: ops.add[0] || null, ms: performance.now() - t0 }; }
const fmtMs = ms => ms < .1 ? '<0.1 ms' : ms < 10 ? ms.toFixed(1) + ' ms' : ms < 1000 ? Math.round(ms) + ' ms' : (ms / 1000).toFixed(1) + ' s';
const usd = v => '$' + (v < 1 ? v.toFixed(4) : v.toFixed(2));
function matchedWord(name, text) {
  const low = (text || '').toLowerCase();
  return (D.keywords[name] || []).find(w => new RegExp('\\b' + w.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b').test(low)) || '';
}


// ---------------------------------------------------------------------------
// State of the page: the pick on show. The ground is flat; only the content moves.
const state = { name: null, text: '' };
let H = innerHeight;


// ---------------------------------------------------------------------------
// show(): the one place a pick lands on the hero. The emoji swaps in one frame, never animated.
const slotEl = $('#slot');
fill(slotEl, 'thinking_face'); slotEl.classList.add('dim');
// No pick: an empty slot and the words, never an emoji that reads as a pick.
function showNoMatch() {
  state.name = null; state.text = '';
  delete slotEl.dataset.e; slotEl.textContent = ''; slotEl.classList.remove('dim'); slotEl.classList.add('none');
  document.title = BRAND; mName.textContent = 'no match';
  clearTimeout(liveT); $('#live').textContent = 'No match';
}
function show(name, o = {}) {
  const glyph = g(name); if (!glyph) return;
  state.name = name; state.text = o.text ?? '';
  fill(slotEl, name); slotEl.classList.remove('dim', 'none');
  document.title = `${glyph} ${BRAND}`;
  if (o.user) { hostPick(o.text || name, name); hostHold = performance.now() + 4500; }
}

// ---------------------------------------------------------------------------
// Picker (hero)
const input = $('#in'); input.placeholder = 'Type or paste anything here.'; const mName = $('#m-name'), mPick = $('#m-pick');
let liveT = 0;
// An empty box: the faded waiting face, no pick, and no spoken status.
function showWaiting() {
  state.name = null; state.text = '';
  fill(slotEl, 'thinking_face'); slotEl.classList.remove('none'); slotEl.classList.add('dim');
  document.title = BRAND; mName.textContent = 'waiting'; mPick.textContent = '';
  clearTimeout(liveT); $('#live').textContent = '';
}
async function readInput(text, kind, stamp, force) {
  text = text.trim();
  if (!text) { showWaiting(); return; }
  const r = await pickOnly(kind ? { text, kind } : { text });
  if (text !== input.value.trim()) return;   // the box changed while this pick ran: a newer read owns the panel
  mPick.textContent = fmtMs(r.ms);
  if (!r.name) { if (!typing) showNoMatch(); return; }   // the self-typing demo passes through word fragments
  mName.textContent = r.name.replace(/_/g, ' ');
  show(r.name, { text, stamp: stamp ?? performance.now(), user: true });
  proc.set({ text, name: r.name, ms: r.ms, force });
  clearTimeout(liveT); liveT = setTimeout(() => { $('#live').textContent = `Picked ${r.name.replace(/_/g, ' ')} ${g(r.name)}`; }, 500);
}
input.addEventListener('input', e => { cancelAuto(); readInput(input.value, null, e.timeStamp || performance.now()); });
input.addEventListener('keydown', () => cancelAuto());
const SAMPLES = [
  { tag: 'PR title', text: 'Fixing a bug in the export button' },
  { tag: 'Log line', text: 'Flaky test: retrying the integration suite' },
  { tag: 'Tool call', text: 'Bash npm', kind: 'shell:npm' },
  { tag: 'Message', text: 'Pausing for coffee while the suite finishes' },
];
for (const s of SAMPLES) { const b = el('button', 'chip'); b.type = 'button'; b.append(el('i', '', s.tag), s.text);
  b.addEventListener('click', e => { cancelAuto(); input.value = s.text; readInput(s.text, s.kind, e.timeStamp); }); $('#samples').append(b); }
let autoTimer = 0, typing = false, autoFilled = false;
function cancelAuto() { typing = false; autoFilled = false; clearTimeout(autoTimer); }
// A focus on the box stops the demo typing and clears the demo text, so the reader types into an empty box.
input.addEventListener('focus', () => { if (!autoFilled) return; cancelAuto(); input.value = ''; readInput(''); });
function autoType(text) {
  autoFilled = true;
  if (calm) { input.value = text; readInput(text, null, performance.now()); return; }
  typing = true; let i = 0;
  const step = () => { if (!typing) return; i++; input.value = text.slice(0, i); readInput(input.value, null, performance.now()); if (i < text.length) autoTimer = setTimeout(step, 65); else typing = false; };
  step();
}


// ---------------------------------------------------------------------------
// Agent run (each emoji is the picker's answer for exactly the sentence beside it)
const AGENT = [
  'Reading the failing checkout test file, then the code it calls.',
  'Search the repository for the retry helper.',
  'Test the checkout flow to reproduce the failure.',
  'Thinking about why only the slower machines hit the failure.',
  'Found the bug in the helper.',
  'Writing a regression test for the helper.',
  'Pausing for coffee while the suite finishes.',
  'Send an email to the reviewer with the summary.',
  'Message the author of the helper about the change.',
  'Idea: let the helper learn how long it needs.',
  'Celebrate: the merge went through and the suite passes.',
];
const STEP_STATE = ['queued', 'running', 'running', 'running', 'failed', 'running', 'running', 'waiting_on_you', 'waiting_on_others', 'running', 'done'];
const agentPicks = [];
const drows = $('#drows'), goBtn = $('#race-go');
let buildMs = 0, racing = false, raceRaf = 0, raceTok = 0, raceSeen = false;
async function buildRun() {
  for (let i = 0; i < AGENT.length; i++) {
    const r = await pickOnly({ text: AGENT[i] }); agentPicks.push(r.name); buildMs += r.ms;
    const li = el('li', 'dr'); const t = el('div', 't'); t.append(el('span', 'n', String(i + 1).padStart(2, '0')), AGENT[i]);
    const ga = el('span', 'g a'), gb = el('span', 'g b wait');
    if (r.name) { ga.append(mkE(r.name)); gb.append(mkE(r.name)); ga.setAttribute('role', 'img'); ga.setAttribute('aria-label', r.name.replace(/_/g, ' ')); }
    li.append(t, ga, gb); drows.append(li);
  }
}
// Race: this page's picker (measured) against an estimated large-model call per pick. It starts by itself when scrolled into view.
const optChars = OPTS.join(', ').length, inTok = text => Math.ceil((optChars + text.length + 330) / 4);
const callCost = text => inTok(text) * LLM.inPerM / 1e6 + LLM.outTokens * LLM.outPerM / 1e6;
const gbs = () => $$('.g.b', drows), gas = () => $$('.g.a', drows);
const laneB = upto => gbs().forEach((g_, i) => g_.classList.toggle('wait', i >= upto));
const laneA = upto => gas().forEach((g_, i) => g_.classList.toggle('wait', i >= upto));
function raceReset() { raceTok++; cancelAnimationFrame(raceRaf); racing = false; laneA(0); laneB(0); $('#clk-a').textContent = '0.0 ms'; $('#cost-a').textContent = usd(0); $('#clk-b').textContent = '0.0 s'; $('#cost-b').textContent = usd(0); }
async function raceRun() {
  raceReset(); const my = raceTok; raceSeen = true; const ms = [];
  for (const t of AGENT) { const r = await pickOnly({ text: t }); ms.push(r.ms); }
  if (my !== raceTok) return;
  const sum = n => ms.slice(0, n).reduce((a, b) => a + b, 0);
  const total = AGENT.length * LLM.latencyMs, totalCost = AGENT.reduce((s_, t) => s_ + callCost(t), 0);
  const finish = () => { laneA(AGENT.length); laneB(AGENT.length); $('#clk-a').textContent = fmtMs(sum(AGENT.length)); $('#cost-a').textContent = usd(0); $('#clk-b').textContent = (total / 1000).toFixed(1) + ' s'; $('#cost-b').textContent = usd(totalCost); racing = false; };
  if (calm) { finish(); return; }
  racing = true; const t0 = performance.now();
  const tick = () => { if (!racing || my !== raceTok) return; const e = performance.now() - t0; if (e >= total) { finish(); return; }
    const doneB = Math.floor(e / LLM.latencyMs), started = Math.min(AGENT.length, doneB + 1), doneA = Math.min(AGENT.length, Math.floor(e / 50) + 1);
    laneA(doneA); laneB(doneB); $('#clk-a').textContent = fmtMs(sum(doneA)); $('#cost-a').textContent = usd(0);
    $('#clk-b').textContent = (e / 1000).toFixed(1) + ' s'; $('#cost-b').textContent = usd(AGENT.slice(0, started).reduce((s_, t) => s_ + callCost(t), 0)); raceRaf = requestAnimationFrame(tick); };
  tick();
}
new IntersectionObserver(en => { if (en[0].isIntersecting && !raceSeen) raceRun(); }, { threshold: .35 }).observe($('.duel'));
goBtn.addEventListener('click', raceRun);

// ---------------------------------------------------------------------------
// Process: the loops, for the text in the picker
const proc = mountProcess({ vocab: D.vocab, subOf: D.sub, mkE, calm, fmtMs, onInfo: (i, n) => { $('#m-sr').textContent = `"${short(i.text || 'chosen by hand', 80)}": bucket ${D.sub[i.name]} of 72, ${Math.min(n, 255)} candidates in the shortlist, ${i.name.replace(/_/g, ' ')} picked.`; } });

// Example inputs beside Replay: re-run the whole sequence on a different input, again and again
const lpS = $('#lp-samples'); let lpLast = SAMPLES[1];
const lpRun = smp => { lpLast = smp; cancelAuto(); input.value = smp.text; readInput(smp.text, smp.kind, performance.now(), true); $$('.chip', lpS).forEach(c => c.setAttribute('aria-pressed', String(c.dataset.t === smp.text))); };
for (const smp of SAMPLES) { const b = el('button', 'chip'); b.type = 'button'; b.dataset.t = smp.text; b.append(smp.text); b.addEventListener('click', () => lpRun(smp)); lpS.append(b); }
$('#lp-replay').addEventListener('click', () => lpRun(lpLast));

// ---------------------------------------------------------------------------
// Where it lands: what the tool really does on each host, driven by the same run, one state about every 1.5 s.
// Slack: ONE message; its status reaction pops out and the next pops in on the same message.
// Claude Code and Claude Desktop: whole lines that fade and rise in and out, the way the real apps update;
// the step's emoji prefixes the hook text and sits in the title and status line, as the library does.
const VERB = ['Reading', 'Searching', 'Testing', 'Thinking', 'Searching', 'Writing', 'Waiting', 'Sending', 'Messaging', 'Thinking', 'Done'];
const TOOL = ['Read(checkout.test.ts)', 'Grep(retryHelper)', 'Bash(npm test)', 'Task(slower machines)', 'Grep(retryHelper)', 'Write(helper.test.ts)', 'Bash(sleep 30)', 'Bash(mail reviewer)', 'Bash(notify author)', 'Task(plan)', 'Bash(git merge)'];
let hostI = 0, hostHold = 0, hostVisible = false, hostTimer = 0, slackStatus = null, funName = null, tok = 0, pickTimer = 0, curStep = 0;
const rxS = $('#sl-rx'), ccLive = $('#cc-live'), dkLive = $('#dk-live');
const timers = new Set();
const later = (fn, ms) => { const id = setTimeout(() => { timers.delete(id); fn(); }, ms); timers.add(id); return id; };
const pill = (cls, key, n = '1') => { const p = el('span', cls); p.append(mkE(key), n); return p; };
const popIn = (parent, node) => { node.classList.add('pop'); parent.append(node); };
function popOut(node) { if (!node || !node.isConnected) return; if (calm) { node.remove(); return; } node.classList.add('pop-out'); later(() => node.remove(), 140); }
const want = { s: undefined, f: undefined }, swapTok = { s: 0, f: 0 };
function swapChip(parent, slot, key, make) {
  if (want[slot] === key) return; want[slot] = key;
  const cur = parent.querySelector(`[data-slot="${slot}"]`); if (cur) popOut(cur);
  const my = ++swapTok[slot];
  const add = () => { if (my !== swapTok[slot] || !key) return; parent.querySelectorAll(`[data-slot="${slot}"]`).forEach(n => n.remove()); const p = make(key); p.dataset.slot = slot; popIn(parent, p); };
  if (cur && !calm) later(add, 150); else add();
}
const setSlack = (status, fun) => { swapChip(rxS, 's', status, k => pill('sl-pill', k)); swapChip(rxS, 'f', fun, k => pill('sl-pill fun', k)); };
// replace a host's live lines as a whole: the old group fades down and out, the new one rises in
function swapGroup(box, node) {
  [...box.children].forEach(o => { if (calm) o.remove(); else { o.classList.add('out'); later(() => o.remove(), 170); } });
  if (!calm) node.classList.add('in'); box.append(node);
}
const ln = (cls, name, text, pre = '') => { const p = el('p', cls); if (pre) p.append(pre); if (name) p.append(mkE(name)); p.append(text); return p; };
const RESULT = ['Read 142 lines', 'Found 3 matches', 'Ran 4 tests, 1 failed', 'Thinking', 'Found 2 matches', 'Wrote 28 lines', 'Waiting on the suite', 'Message queued', 'Message queued', 'Thinking', 'Merged'];
function liveLines(i, name, text, st) {
  const cc = el('div', 'grp'), dk = el('div', 'grp');
  cc.append(ln('cc-tool', null, TOOL[i], '\u25cf '), ln('cc-res', null, RESULT[i], '\u23bf  '));
  if (st === 'done') cc.append(ln('cc-rep', name, ' The helper now waits for the order.', '\u25cf '));
  else { const t = el('p', 'cc-think'); const sp = el('span', 'cc-spin', SPIN[i % SPIN.length]); t.append(sp, ' ', mkE(name), ` ${VERB[i]}\u2026 `); t.append(el('i', '', `(${3 + i * 2}s \u00b7 \u2193 ${120 + i * 37} tokens \u00b7 esc to interrupt)`)); cc.append(t); }
  dk.append(el('p', 'dk-tool', TOOL[i].replace(/\(.*/, '') + ' \u00b7 ' + RESULT[i].toLowerCase()), ln('dk-step', name, ' ' + short(text, 70)));
  if (st === 'done') dk.append(ln('dk-step', name, ' The helper now waits for the order.'));
  swapGroup(ccLive, cc); swapGroup(dkLive, dk);
}
const SPIN = ['\u00b7', '\u2722', '\u2733', '\u2736', '\u273b', '\u273d'];
if (!calm) { let f = 0; setInterval(() => { f++; $$('.cc-spin').forEach(n => { n.textContent = SPIN[f % SPIN.length]; }); }, 110); }
function hostReset() {
  tok++; timers.forEach(clearTimeout); timers.clear(); slackStatus = null; funName = null; want.s = want.f = undefined; swapTok.s++; swapTok.f++;
  rxS.textContent = ''; ccLive.textContent = ''; dkLive.textContent = '';
}
function hostState(st, text, name, i = curStep) {
  curStep = i; slackStatus = D.slack.status[st] ?? null;
  if (['done', 'failed', 'stopped'].includes(st)) funName = null;
  setSlack(slackStatus, funName);
  const tg = D.terminal.status[st], label = LABELS[st];
  const tt = $('#tt-title'); tt.textContent = ''; tt.append(mkE(tg), ' ' + label);
  const ts = $('#tt-status'); ts.textContent = ''; ts.append(mkE(tg), label + ' · checkout-tests · main');
  liveLines(i, name, text, st);
}
function hostPick(text, name) {
  funName = name; setSlack(slackStatus, funName);
  clearTimeout(pickTimer); pickTimer = setTimeout(() => liveLines(curStep, name, text, ''), 350);
}
function hostTick() {
  clearTimeout(hostTimer); if (!hostVisible || document.hidden || calm) return;
  if (performance.now() > hostHold) { const i = hostI++ % AGENT.length; if (i === 0) hostReset(); hostState(STEP_STATE[i], AGENT[i], agentPicks[i] || 'thinking_face', i); }
  hostTimer = setTimeout(hostTick, 1500);
}
new IntersectionObserver(en => { hostVisible = en[0].isIntersecting; hostTick(); }, { threshold: .2 }).observe($('.mocks'));
document.addEventListener('visibilitychange', hostTick);
hostReset();

// ---------------------------------------------------------------------------
// Scroll (smooth) and progress. The ground is flat: nothing else reacts to scroll.
const gs = window.gsap; let lenis = null;
if (gs && !calm && window.Lenis) { lenis = new window.Lenis({ lerp: .12, smoothWheel: true }); gs.ticker.add(t => lenis.raf(t * 1000)); gs.ticker.lagSmoothing(0); }
if (gs && !calm) gs.from('.stand, .picker', { opacity: 0, y: 14, duration: .4, ease: 'power3.out', stagger: .06 });
const progress = $('#progress');
addEventListener('scroll', () => { const max = document.documentElement.scrollHeight - H; progress.style.transform = `scaleX(${max > 0 ? Math.min(1, scrollY / max) : 0})`; }, { passive: true });
addEventListener('resize', () => { H = innerHeight; });
window.__stage = { mode: 'flat', reduced: calm, scene: 'none', stats: { frames: 0, fps: 0, ms: 0, scale: 1 } };

// ---------------------------------------------------------------------------
// Start
await buildRun(); raceReset();
proc.set({ text: AGENT[2], name: agentPicks[2], ms: 0 });
if (calm) { hostReset(); AGENT.forEach((t, i) => hostState(STEP_STATE[i], t, agentPicks[i] || 'thinking_face', i)); }
// Text typed while the data loaded gets its pick now; an empty box gets the demo.
if (input.value.trim()) readInput(input.value, null, performance.now());
else setTimeout(() => { if (!input.value) autoType('Flaky test: retrying the integration suite'); }, calm ? 0 : 700);
window.__emojitap = { show, state, pickOnly, proc, hostState };
