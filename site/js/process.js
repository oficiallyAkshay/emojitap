// The process as separate stages, each its own labelled step, for a real input:
//   A  Buckets   the 72 buckets show, the chosen one lands          (a model question with the fast model)
//   B  Shortlist the candidates inside that bucket gather            (local, no model call)
//   C  The pick  everything else falls away, one emoji remains       (a model question with the fast model)
//   D  Summary   total time, model calls and cost; the keyword decider on this page makes none
// Visual first, no counting numbers. Plays by itself when it scrolls into view; each header replays from that stage.
// Stage figures are an EXAMPLE for the fast model (the repo records none): 15 ms and $0.00042 per question. The keyword
// decider's time is measured live in the page.
const EX = { ms: 15, usd: 0.00042 };
const dollars = v => '$' + v.toFixed(5).replace(/0+$/, '').replace(/\.$/, '.0');

export function mountProcess({ vocab, subOf, mkE, calm, fmtMs, onInfo }) {
  const $ = id => document.getElementById(id);
  const cats = []; for (const n of vocab) { const s = subOf[n] || 'other'; if (!cats.includes(s)) cats.push(s); }
  const members = new Map(cats.map(c => [c, []])); for (const n of vocab) members.get(subOf[n] || 'other').push(n);
  const bodyA = $('lb-a'), bodyB = $('lb-b'), bodyC = $('lb-c');
  const heads = { a: $('lh-a'), b: $('lh-b'), c: $('lh-c') }, panels = { a: $('lp-a'), b: $('lp-b'), c: $('lp-c'), d: $('lp-d') };
  const chip = { a: $('lc-a'), b: $('lc-b'), c: $('lc-c') }, sub = { a: $('ln-a'), b: $('ln-b'), c: $('ln-c') };
  let info = null, token = 0, visible = false, played = false, timers = [];
  // Each tile is a small glyph with its name as its accessible name; a tap (or the pointer) shows the name in the line under the grid.
  const HINT = 'Tap a tile to see its name';
  const named = (t, n) => { t.dataset.n = n; t.title = n; t.setAttribute('role', 'img'); t.setAttribute('aria-label', n); return t; };
  const tipOf = body => { const p = document.createElement('p'); p.className = 'lp-tip'; p.setAttribute('aria-hidden', 'true'); p.textContent = HINT; body.after(p);
    const show = e => { const t = e.target.closest('[data-n]'); if (t && body.contains(t)) p.textContent = t.dataset.n; };
    body.addEventListener('click', show); body.addEventListener('pointerover', show); return p; };
  const tip = { a: tipOf(bodyA), b: tipOf(bodyB) };
  const chips = cats.map(c => { const s = document.createElement('span'); s.className = 'bk'; s.append(mkE(members.get(c)[0])); return named(s, c); });
  bodyA.append(...chips);
  const later = (fn, ms) => { const id = setTimeout(fn, ms); timers.push(id); return id; };
  const active = k => { for (const [x, p] of Object.entries(panels)) p.classList.toggle('on', x === k); };
  const setChip = (k, t) => { chip[k].textContent = t; chip[k].classList.toggle('empty', !t); };
  const ciOf = () => cats.indexOf(subOf[info.name] || 'other');
  const list = () => members.get(subOf[info.name] || 'other').slice(0, 255);
  const exLine = `example: ${EX.ms} ms, ${dollars(EX.usd)}`;   // an example figure, never a measured one: the chip says so

  function reset(from) {
    timers.forEach(clearTimeout); timers = []; token++;
    if (from === 'a') { chips.forEach(c => c.className = 'bk'); setChip('a', ''); sub.a.textContent = ''; tip.a.textContent = HINT; }
    if (from === 'a' || from === 'b') { bodyB.textContent = ''; setChip('b', ''); sub.b.textContent = ''; tip.b.textContent = HINT; }
    bodyC.textContent = ''; setChip('c', ''); sub.c.textContent = ''; sum(false);
  }
  function landA() { const ci = ciOf(); chips.forEach((c, i) => c.className = 'bk' + (i === ci ? ' lock' : ' off')); setChip('a', exLine); sub.a.textContent = cats[ci]; tip.a.textContent = `${cats[ci]} (chosen). ${HINT}.`; }
  function landB() {
    const ml = list(); bodyB.textContent = '';
    for (const n of ml) { const t = document.createElement('span'); t.className = 'tl' + (n === info.name ? ' pick' : ''); t.append(mkE(n)); bodyB.append(named(t, n.replace(/_/g, ' '))); }
    tip.b.textContent = `${info.name.replace(/_/g, ' ')} (picked). ${HINT}.`; setChip('b', 'no model call'); sub.b.textContent = `${ml.length} candidate${ml.length === 1 ? '' : 's'}`; return ml;
  }
  function landC() {
    bodyC.textContent = ''; const big = document.createElement('div'); big.className = 'pk'; const e = named(mkE(info.name, 'e big'), info.name.replace(/_/g, ' ')); big.append(e); bodyC.append(big);
    setChip('c', exLine); sub.c.textContent = info.name.replace(/_/g, ' ');
  }
  function sum(on) {
    $('d-fast').classList.toggle('wait', !on); $('d-kw').classList.toggle('wait', !on);
    $('d-fast-ms').textContent = on ? `${EX.ms * 2} ms` : '-'; $('d-fast-calls').textContent = on ? '2 model calls' : '-'; $('d-fast-usd').textContent = on ? dollars(EX.usd * 2) : '-';
    $('d-kw-ms').textContent = on ? fmtMs(info.ms || 0) : '-'; $('d-kw-calls').textContent = on ? '0 model calls' : '-'; $('d-kw-usd').textContent = on ? '$0' : '-';
  }
  function play(from = 'a') {
    if (!info) return; reset(from); const my = token;
    if (calm) { landA(); landB(); landC(); sum(true); active(null); return; }
    const go = (ms, fn) => later(() => { if (my === token) fn(); }, ms);
    if (from === 'a') { active('a'); go(650, () => { landA(); active('b'); }); go(1050, () => { const n = landB().length; [...bodyB.children].forEach((t, i) => { t.style.animationDelay = Math.min(300, i * 2) + 'ms'; t.classList.add('in'); }); });
      go(1900, () => { active('c'); landC(); }); go(2500, () => { active('d'); sum(true); }); }
    else if (from === 'b') { landA(); active('b'); const n = landB(); [...bodyB.children].forEach(t => t.classList.add('in')); go(800, () => { active('c'); landC(); }); go(1400, () => { active('d'); sum(true); }); }
    else { landA(); landB(); [...bodyB.children].forEach(t => t.classList.add('in')); active('c'); landC(); go(600, () => { active('d'); sum(true); }); }
  }

  for (const [k, h] of Object.entries(heads)) h.addEventListener('click', () => { played = true; play(k); });
  new IntersectionObserver(en => { visible = en[0].isIntersecting; if (visible && !played && info) { played = true; play('a'); } }, { threshold: .12 }).observe($('loops'));

  return {
    set(i) { if (i.force) { info = i; if (onInfo) onInfo(i, members.get(subOf[i.name] || 'other').length); clearTimeout(this._d); played = true; play('a'); return; }
      const changed = !info || info.name !== i.name || info.text !== i.text; info = i; if (onInfo) onInfo(i, members.get(subOf[i.name] || 'other').length);
      if (calm) { play('a'); } else if (!played && visible) { played = true; play('a'); } else if (changed && visible && played) { clearTimeout(this._d); this._d = setTimeout(() => play('a'), 500); } },
  };
}
