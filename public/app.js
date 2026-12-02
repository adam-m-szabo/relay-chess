/* Relay Chess: one move each, passed between strangers. */
{
const $ = s => document.getElementById(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const THINK = 1300;
const GLY = {k:'♚',q:'♛',r:'♜',b:'♝',n:'♞',p:'♟'};
const PNAME = {k:'king',q:'queen',r:'rook',b:'bishop',n:'knight',p:'pawn'};
const LAB = {best:['Best','var(--best)'],good:['Good','var(--good)'],inaccuracy:['Inaccuracy','var(--inac)'],blunder:['Blunder','var(--blun)']};
const FILES = 'abcdefgh';
/* Pieces: an original geometric set drawn as SVG on a 100×100 grid. Each piece is shifted
   (dy) so its outline is centred exactly in the square. "body" parts are filled, "cut" parts
   are detail lines, "eye" is the knight's eye. */
const BASE = '<rect class="body" x="25" y="75" width="50" height="9" rx="3"/>';
const COLLAR = (x, y, w) => `<rect class="body" x="${x}" y="${y}" width="${w}" height="6" rx="3"/>`;
const PIECES = {
  p: {dy: -6.5, d: '<path class="body" d="M35 75C37 66 42 60 43 56H57C58 60 63 66 65 75Z"/><circle class="body" cx="50" cy="40" r="11"/>' + COLLAR(39, 51, 22) + BASE},
  r: {dy: -4.5, d: '<path class="body" d="M33 75L36 48H64L67 75Z"/><path class="body" d="M30 45V25H39V31H45.5V25H54.5V31H61V25H70V45Z"/>' + COLLAR(31, 44, 38) + BASE},
  b: {dy: 1, d: '<path class="body" d="M37 75C40 68 44 63 44 59H56C56 63 60 68 63 75Z"/><circle class="body" cx="50" cy="19.5" r="4.5"/><path class="body" d="M50 21C59 28 64 36 64 43C64 51 58 55 50 55C42 55 36 51 36 43C36 36 41 28 50 21Z"/><path class="cut" d="M55 31L47 41"/>' + COLLAR(38, 54, 24) + BASE},
  n: {dy: -0.5, d: '<path class="body" d="M35 75C34 64 38 57 45 51C39 51.5 33 53 29.5 50C26.5 47.5 27 43 30 40.5L43 29C44 23 47.5 18.5 52 17L55 22.5C66 25 73 35 73 50C73 60 70 68 67 75Z"/><circle class="eye" cx="48.5" cy="33" r="2.6"/><path class="cut" d="M61 29C65.5 35 67.5 42 67.5 50"/>' + BASE},
  q: {dy: -2, d: '<path class="body" d="M35 75L41 54H59L65 75Z"/><path class="body" d="M36 54L30 31L41 43L44.5 26L50 41L55.5 26L59 43L70 31L64 54Z"/><circle class="body" cx="30" cy="29" r="3.6"/><circle class="body" cx="44.5" cy="24" r="3.6"/><circle class="body" cx="55.5" cy="24" r="3.6"/><circle class="body" cx="70" cy="29" r="3.6"/>' + COLLAR(36, 51, 28) + BASE},
  k: {dy: 0.5, d: '<path class="body" d="M35 75L41 54H59L65 75Z"/><path class="body" d="M37 54C31 46 32 35 41 35C45.5 35 48.5 38.5 50 42C51.5 38.5 54.5 35 59 35C68 35 69 46 63 54Z"/><path class="body" d="M47.5 15h5v6h6v5h-6v9h-5v-9h-6v-5h6Z"/>' + COLLAR(36, 51, 28) + BASE},
};
function pieceSvg(type, color) {
  const P = PIECES[type];
  return `<svg class="pc ${color}" viewBox="0 0 100 100" aria-hidden="true"><g transform="translate(50 50) scale(1.16) translate(-50 ${P.dy - 50})">${P.d}</g></svg>`;
}

let sb = null, uid = null, mode = 'solo';
let cur = null, chess = null, orient = 'w', sel = null, pending = null, locked = false, pre = null, busy = false;

const blankProf = () => ({moves:0,accSum:0,counts:{best:0,good:0,inaccuracy:0,blunder:0},games:{},recent:[]});
/* solo: three games kept on this device; the engine plays the "other players" */
const SOLO_KEY = 'relaychess-solo-v1';
let solo = {games:[], i:0, prof:blankProf()};
try { const s = JSON.parse(localStorage.getItem(SOLO_KEY) || 'null'); if (s && Array.isArray(s.games)) solo = {...solo, ...s, prof:{...blankProf(), ...s.prof}}; } catch (e) {}
const saveSolo = () => { try { localStorage.setItem(SOLO_KEY, JSON.stringify(solo)); } catch (e) {} };
const meId = () => mode === 'solo' ? 'me' : uid;

const uo = u => { const o = {from:u.slice(0,2), to:u.slice(2,4)}; if (u[4]) o.promotion = u[4]; return o; };
const build = ms => { const c = new Chess(); for (const u of ms) { if (!c.move(uo(u))) throw new Error('Illegal move in game: ' + u); } return c; };
let noteKey = '';
const note = (t, key = '') => { const n = $('note'); n.hidden = !t; n.textContent = t || ''; noteKey = t ? key : ''; };

/* ---------- engine (Stockfish 10, asm.js, in a worker) ---------- */
const SF = ['https://cdnjs.cloudflare.com/ajax/libs/stockfish.js/10.0.2/stockfish.js','https://cdn.jsdelivr.net/npm/stockfish.js@10.0.2/stockfish.js'];
const eng = {w:null, on:null, q:Promise.resolve(), ready:null, failed:false};
function startEngine() {
  eng.ready = new Promise((res, rej) => {
    try {
      const src = `try{importScripts(${JSON.stringify(SF[0])})}catch(e){try{importScripts(${JSON.stringify(SF[1])})}catch(e2){postMessage('__fail')}}`;
      const w = new Worker(URL.createObjectURL(new Blob([src], {type:'text/javascript'})));
      eng.w = w; const t = setTimeout(() => rej(new Error('timeout')), 45000);
      w.onmessage = e => { const l = String(e.data); if (l === '__fail') { clearTimeout(t); rej(new Error('load')); } else if (l === 'uciok') { clearTimeout(t); w.postMessage('isready'); res(); } else if (eng.on) eng.on(l); };
      w.onerror = e => { clearTimeout(t); rej(e); };
      w.postMessage('uci');
    } catch (e) { rej(e); }
  });
  eng.ready.catch(() => { eng.failed = true; note('The analysis engine could not load in this browser, so moves can be played but not rated.'); });
}
function analyze(fen, ms, skill = 20) {
  const job = eng.q.then(() => eng.ready).then(() => new Promise(res => {
    eng.w.postMessage('setoption name Skill Level value ' + skill);
    const info = {cp:0, mate:null, pv:[]};
    eng.on = l => {
      if (l.startsWith('info') && l.includes(' pv ')) {
        const m = l.match(/score (cp|mate) (-?\d+)/);
        if (m) { if (m[1] === 'cp') { info.cp = +m[2]; info.mate = null; } else info.mate = +m[2]; }
        info.pv = l.split(' pv ')[1].trim().split(/\s+/);
      } else if (l.startsWith('bestmove')) {
        eng.on = null; const b = l.split(/\s+/)[1];
        res({...info, best: b && b !== '(none)' ? b : info.pv[0]});
      }
    };
    eng.w.postMessage('position fen ' + fen);
    eng.w.postMessage('go movetime ' + ms);
  }));
  eng.q = job.catch(() => {});
  return job;
}
const cpOf = a => a.mate != null ? (a.mate > 0 ? 1000 : -1000) : Math.max(-1000, Math.min(1000, a.cp));
const winPct = cp => 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
const fmt = cp => Math.abs(cp) >= 1000 ? (cp > 0 ? 'winning (mate)' : 'losing (mate)') : (cp >= 0 ? '+' : '−') + Math.abs(cp / 100).toFixed(1);
function pvSan(fen, pv, n) { const c = new Chess(fen), out = []; for (const u of (pv || []).slice(0, n)) { const m = c.move(uo(u)); if (!m) break; out.push(m.san); } return out; }

/* ---------- board ---------- */
function render() {
  const b = $('board');
  const show = pending ? (() => { const c = new Chess(chess.fen()); c.move(uo(pending.from + pending.to + (pending.promotion || ''))); return c; })() : chess;
  const last = pending ? [pending.from, pending.to] : (cur && cur.moves.length ? [cur.moves.at(-1).slice(0,2), cur.moves.at(-1).slice(2,4)] : []);
  const tg = new Map();
  if (sel && !pending) for (const m of chess.moves({square:sel, verbose:true})) tg.set(m.to, !!m.captured);
  let chk = null;
  if (show.in_check()) { for (const f of FILES) for (let r = 1; r <= 8; r++) { const p = show.get(f + r); if (p && p.type === 'k' && p.color === show.turn()) chk = f + r; } }
  let h = '';
  for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) {
    const r = orient === 'w' ? 8 - i : i + 1, f = orient === 'w' ? FILES[j] : FILES[7 - j], sq = f + r;
    const p = show.get(sq), light = (FILES.indexOf(f) + r) % 2 === 0;
    let cls = 'sq ' + (light ? 'l' : 'd');
    if (last.includes(sq)) cls += ' last'; if (sq === sel) cls += ' sel'; if (sq === chk) cls += ' chk';
    if (tg.has(sq)) cls += ' tgt' + (tg.get(sq) ? ' cap' : '');
    const lab = p ? `${p.color === 'w' ? 'White' : 'Black'} ${PNAME[p.type]} on ${sq}` : sq;
    h += `<button type="button" class="${cls}" data-sq="${sq}" aria-label="${lab}">` +
      (p ? pieceSvg(p.type, p.color) : '') +
      (i === 7 ? `<span class="co f">${f}</span>` : '') + (j === 0 ? `<span class="co r">${r}</span>` : '') + `</button>`;
  }
  b.innerHTML = h;
}
$('board').addEventListener('click', e => {
  const t = e.target.closest('.sq'); if (!t || !chess || locked || pending || busy) return;
  const sq = t.dataset.sq, p = chess.get(sq);
  if (sel) {
    const ms = chess.moves({square:sel, verbose:true}).filter(m => m.to === sq);
    if (ms.length) {
      if (ms.some(m => m.promotion)) return askPromo(sel, sq, chess.turn());
      pending = {from:sel, to:sq}; sel = null; render(); showAct(); return;
    }
  }
  sel = p && p.color === chess.turn() && sel !== sq ? sq : null; render(); showAct();
});
/* ---------- planning marks: right-click arrows and circles, like chess.com ---------- */
const marks = {arrows: new Map(), rings: new Map()};
let drag = null;
function sqFromPoint(x, y) {
  const r = $('board').getBoundingClientRect(), inner = r.width - 4;
  const fx = (x - r.left - 2) / inner, fy = (y - r.top - 2) / inner;
  if (!(fx >= 0 && fx < 1 && fy >= 0 && fy < 1)) return null;
  const j = Math.floor(fx * 8), i = Math.floor(fy * 8);
  return (orient === 'w' ? FILES[j] : FILES[7 - j]) + (orient === 'w' ? 8 - i : i + 1);
}
function sqCenter(sq) {
  const f = FILES.indexOf(sq[0]), r = +sq[1];
  return [(orient === 'w' ? f : 7 - f) * 100 + 50, (orient === 'w' ? 8 - r : r - 1) * 100 + 50];
}
const markColor = e => e.shiftKey ? 2 : (e.ctrlKey || e.metaKey) ? 3 : e.altKey ? 4 : 1;
function arrowSvg(from, to, col, preview) {
  const [x1, y1] = sqCenter(from), [x2, y2] = sqCenter(to);
  const dx = x2 - x1, dy = y2 - y1, adx = Math.abs(dx), ady = Math.abs(dy);
  const knight = (adx === 100 && ady === 200) || (adx === 200 && ady === 100);
  const pts = knight ? [[x1, y1], ady > adx ? [x1, y2] : [x2, y1], [x2, y2]] : [[x1, y1], [x2, y2]];
  const unit = (a, b) => { const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / L, (b[1] - a[1]) / L]; };
  const [sx, sy] = unit(pts[0], pts[1]), [ux, uy] = unit(pts[pts.length - 2], pts[pts.length - 1]);
  const W = 17, HL = 38, HW = 44;
  const tip = [x2 - ux * 8, y2 - uy * 8], base = [tip[0] - ux * HL, tip[1] - uy * HL];
  const start = [x1 + sx * 22, y1 + sy * 22];
  const line = [start, ...pts.slice(1, -1), base].map((q, i) => (i ? 'L' : 'M') + q[0].toFixed(1) + ' ' + q[1].toFixed(1)).join('');
  const px = -uy * HW / 2, py = ux * HW / 2;
  return `<g class="arrow${preview ? ' preview' : ''}" style="color:var(--mark-${col})"><path d="${line}" fill="none" stroke="currentColor" stroke-width="${W}" stroke-linejoin="round"/>` +
    `<path d="M${tip[0].toFixed(1)} ${tip[1].toFixed(1)}L${(base[0] + px).toFixed(1)} ${(base[1] + py).toFixed(1)}L${(base[0] - px).toFixed(1)} ${(base[1] - py).toFixed(1)}Z" fill="currentColor"/></g>`;
}
function drawMarks() {
  let h = '';
  for (const [sq, col] of marks.rings) { const [x, y] = sqCenter(sq); h += `<circle class="ring" cx="${x}" cy="${y}" r="45" style="stroke:var(--mark-${col})"/>`; }
  for (const [k, col] of marks.arrows) h += arrowSvg(k.slice(0, 2), k.slice(2, 4), col, false);
  if (drag && drag.to !== drag.from) h += arrowSvg(drag.from, drag.to, drag.col, true);
  $('marks').innerHTML = h;
}
function clearMarks() { marks.arrows.clear(); marks.rings.clear(); drag = null; drawMarks(); }
const toggleMark = (map, key, col) => { if (map.get(key) === col) map.delete(key); else map.set(key, col); };
{
  const bd = $('board');
  bd.addEventListener('contextmenu', e => e.preventDefault());
  bd.addEventListener('pointerdown', e => {
    if (e.pointerType !== 'mouse') return;
    if (e.button === 2) {
      const sq = sqFromPoint(e.clientX, e.clientY); if (!sq) return;
      drag = {from: sq, to: sq, col: markColor(e)};
      try { bd.setPointerCapture(e.pointerId); } catch (err) {}
    } else if (e.button === 0 && (marks.arrows.size || marks.rings.size)) clearMarks();
  });
  bd.addEventListener('pointermove', e => {
    if (!drag) return;
    const sq = sqFromPoint(e.clientX, e.clientY);
    if (sq && sq !== drag.to) { drag.to = sq; drawMarks(); }
  });
  const finish = e => {
    if (!drag || e.button !== 2) return;
    const {from, to, col} = drag; drag = null;
    if (from === to) toggleMark(marks.rings, from, col); else toggleMark(marks.arrows, from + to, col);
    drawMarks();
  };
  bd.addEventListener('pointerup', finish);
  bd.addEventListener('pointercancel', () => { drag = null; drawMarks(); });
}
function askPromo(from, to, c) {
  const box = $('promoBtns');
  box.innerHTML = ['q','r','b','n'].map(t => `<button type="button" data-p="${t}" aria-label="Promote to ${PNAME[t]}">${pieceSvg(t, c)}</button>`).join('');
  $('promo').hidden = false;
  box.onclick = e => { const b = e.target.closest('button'); if (!b) return; $('promo').hidden = true; pending = {from, to, promotion:b.dataset.p}; sel = null; render(); showAct(); };
}
function showAct() {
  const a = $('act');
  a.hidden = locked;
  if (locked) { a.innerHTML = ''; return; }
  if (pending) {
    const san = new Chess(chess.fen()).move(uo(pending.from + pending.to + (pending.promotion || ''))).san;
    a.innerHTML = `<button id="go" class="btn" type="button">Play ${esc(san)}</button><button id="undo" class="btn ghost" type="button">Change</button>`;
    $('go').onclick = submit; $('undo').onclick = () => { pending = null; render(); showAct(); };
  } else a.innerHTML = `<span class="hint">${sel ? 'Now tap the square to move to.' : `Tap a ${chess.turn() === 'w' ? 'white' : 'black'} piece to move it.`}</span>`;
}
function showMeta() {
  const t = chess.turn(), n = mode === 'solo' ? cur.by.length : new Set(cur.by).size;
  $('meta').innerHTML = `<span class="turn"><span class="dot ${t}"></span><b>${t === 'w' ? 'White' : 'Black'} to play</b></span>` +
    `<span>Game ${esc(String(cur.id).slice(-4).toUpperCase())} · move ${Math.floor(cur.moves.length / 2) + 1} · ${n} ${n === 1 ? 'player' : 'players'} so far</span>`;
  const sans = cur.sans || [];
  $('histE').hidden = sans.length > 0;
  $('hist').innerHTML = sans.map((s, i) => `<li class="${cur.by[i] === meId() ? 'me' : ''}">${i % 2 === 0 ? `<span class="n">${i / 2 + 1}.</span>` : ''}${esc(s)}</li>`).join('');
  if (cur.botNote) $('meta').insertAdjacentHTML('beforeend', `<span class="sub">${esc(cur.botNote)}</span>`);
  const h = $('hist'); h.scrollTop = h.scrollHeight;
}
function loadGame(id, g) {
  cur = {id, moves:[...(g.moves || [])], sans:[...(g.sans || [])], by:[...(g.by || [])], botNote:g.botNote || ''};
  chess = build(cur.moves); orient = chess.turn(); sel = null; pending = null; locked = false;
  clearMarks();
  $('res').hidden = true; render(); showMeta(); showAct();
  pre = eng.failed ? null : analyze(chess.fen(), THINK); pre && pre.catch(() => {});
}

/* ---------- relay: the database hands out positions ---------- */
async function nextPosition() {
  $('meta').innerHTML = '<span><span class="spin"></span>Finding you a position…</span>';
  $('act').innerHTML = ''; $('act').hidden = false;
  if (noteKey === 'relay') note('');
  if (mode === 'solo') return soloNext();
  try {
    const {data, error} = await sb.rpc('claim_position');
    if (error) throw error;
    loadGame(data.id, {moves:data.moves, sans:data.sans, by:data.movers});
  } catch (e) {
    console.error(e);
    note('Couldn’t reach the shared games right now. Check your connection and try again, or switch to Solo.', 'relay');
    $('act').innerHTML = '<button id="retry" class="btn" type="button">Try again</button>'; $('retry').onclick = nextPosition;
  }
}

/* ---------- solo: the engine stands in for the other players ---------- */
const newSolo = () => ({id:'s' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), moves:[], sans:[], by:[]});
function soloFinish(g) { const o = outcome(build(g.moves)); if (o.status === 'over' && solo.prof.games[g.id]) solo.prof.games[g.id].r = o.result; return o.status === 'over'; }
async function soloNext() {
  busy = true;
  const slot = solo.i % 3; solo.i++;
  let g = solo.games[slot];
  try { if (!g || build(g.moves).game_over()) g = solo.games[slot] = newSolo(); } catch (e) { g = solo.games[slot] = newSolo(); }
  const n = g.moves.length === 0 && Math.random() < .5 ? 0 : 1 + Math.floor(Math.random() * 3);
  let played = 0;
  for (let k = 0; k < n; k++) {
    const c = build(g.moves); if (c.game_over()) break;
    $('meta').innerHTML = `<span><span class="spin"></span>Other players are moving (${k + 1} of ${n})…</span>`;
    let u;
    if (eng.failed) { const ms = c.moves({verbose:true}); const m = ms[Math.floor(Math.random() * ms.length)]; u = m.from + m.to + (m.promotion || ''); }
    else { const sk = [1, 4, 8, 12, 16, 20][Math.floor(Math.random() * 6)]; try { u = (await analyze(c.fen(), 250, sk)).best; } catch (e) {} }
    const m = u && c.move(uo(u)); if (!m) break;
    g.moves.push(u); g.sans.push(m.san); g.by.push('bot'); played++;
  }
  if (soloFinish(g)) { g = solo.games[slot] = newSolo(); played = 0; }
  g.botNote = played ? `${played} other ${played === 1 ? 'player has' : 'players have'} moved here since you last saw this game.` : (g.moves.length ? '' : 'A fresh game: you make the first move.');
  saveSolo(); busy = false; loadGame(g.id, g);
}
function outcome(c) {
  if (!c.game_over()) return {status:'active', result:null, reason:null};
  if (c.in_checkmate()) return {status:'over', result:c.turn() === 'w' ? '0-1' : '1-0', reason:'checkmate'};
  const reason = c.in_stalemate() ? 'stalemate' : c.insufficient_material() ? 'insufficient material' : c.in_threefold_repetition() ? 'threefold repetition' : 'the 50-move rule';
  return {status:'over', result:'1/2-1/2', reason};
}
async function commit(u, san) {
  if (mode === 'solo') {
    cur.moves.push(u); cur.sans.push(san); cur.by.push('me'); cur.botNote = '';
    const g = solo.games.find(x => x && x.id === cur.id);
    if (g) { g.moves = [...cur.moves]; g.sans = [...cur.sans]; g.by = [...cur.by]; g.botNote = ''; }
    saveSolo(); return true;
  }
  const o = outcome(build([...cur.moves, u]));
  const {data, error} = await sb.rpc('submit_move', {p_game:cur.id, p_ply:cur.moves.length, p_uci:u, p_san:san, p_status:o.status, p_result:o.result, p_reason:o.reason});
  if (error) { console.error(error); return false; }
  const g = Array.isArray(data) ? data[0] : data;
  if (!g || !g.id) return false;
  cur.moves = g.moves; cur.sans = g.sans; cur.by = g.movers; return true;
}

/* ---------- submitting and rating a move ---------- */
async function submit() {
  if (!pending) return;
  const md = mode, u = pending.from + pending.to + (pending.promotion || '');
  const fenB = chess.fen(), color = chess.turn(), nLegal = chess.moves().length, ply = cur.moves.length;
  const mv = chess.move(uo(u)); pending = null; locked = true; showAct(); render();
  $('intro').hidden = true;
  const res = $('res'); res.hidden = false; res.style.borderColor = 'var(--rule)';
  if (matchMedia('(max-width: 880px)').matches) requestAnimationFrame(() => res.scrollIntoView({behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'nearest'}));
  $('chip').textContent = 'Rating…'; $('chip').style.background = 'var(--mute)'; $('pct').innerHTML = '<span class="spin"></span>';
  $('facts').textContent = ''; $('why').textContent = 'Passing the board on and checking your move…'; $('end').hidden = true; $('next').disabled = true;
  let ok = false; try { ok = await commit(u, mv.san); } catch (e) { ok = false; }
  $('next').onclick = nextPosition;
  if (!ok) {
    $('chip').textContent = 'Not saved'; $('pct').textContent = '';
    $('why').textContent = 'This position was no longer yours (it may have expired and been passed on), so your move wasn’t added. Here’s a fresh one.';
    $('next').disabled = false; return;
  }
  showMeta();
  const o = outcome(chess);
  if (o.status === 'over') { $('end').hidden = false; $('end').textContent = o.reason === 'checkmate' ? `Your move ended the game with checkmate. ${color === 'w' ? 'White' : 'Black'} wins.` : `Your move ended the game in a draw by ${o.reason}.`; }
  if (eng.failed || !pre) { $('next').disabled = false; $('chip').textContent = 'Unrated'; $('pct').textContent = ''; $('why').textContent = 'The engine isn’t available, so this move couldn’t be rated.'; return; }
  let a1, a2 = null;
  try { a1 = await pre; if (o.status === 'active' && u !== a1.best) a2 = await analyze(chess.fen(), THINK); }
  catch (e) { $('why').textContent = 'The analysis failed for this move.'; $('next').disabled = false; return; }
  const before = cpOf(a1);
  let after;
  if (u === a1.best) after = before;
  else if (chess.in_checkmate()) after = 1000;
  else if (o.status === 'over') after = 0;
  else after = -cpOf(a2);
  const loss = u === a1.best ? 0 : Math.max(0, winPct(before) - winPct(after));
  const acc = Math.round(Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * loss) - 3.1669)) * 10) / 10;
  const label = u === a1.best || loss < 2 ? 'best' : loss < 6 ? 'good' : loss < 15 ? 'inaccuracy' : 'blunder';
  const bestSan = pvSan(fenB, [a1.best], 1)[0] || mv.san;
  const bestLine = pvSan(fenB, a1.pv, 5);
  const reply = a2 ? pvSan(chess.fen(), a2.pv, 4) : [];
  const replyMv = a2 && a2.pv[0] ? new Chess(chess.fen()).move(uo(a2.pv[0])) : null;
  const facts = {san:mv.san, uci:u, color, bestSan, bestLine, reply, replyMv, before, after, label, acc, captured:mv.captured, nLegal, a1, a2, piece:mv.piece, to:mv.to, check:chess.in_check(), fenB, history:cur.moves.slice(0, ply)};
  showVerdict(facts); $('next').disabled = false;
  saveRating({g:cur.id, ply, san:mv.san, best:bestSan, label, acc, color, at:Date.now()}, md);
}
function showVerdict(f) {
  const [t, c] = LAB[f.label];
  $('chip').textContent = t; $('chip').style.background = c; $('res').style.borderColor = c;
  $('pct').innerHTML = `${f.acc}<small>% accuracy</small>`;
  $('facts').innerHTML = `You played <b>${esc(f.san)}</b>` + (f.label === 'best' && f.san === f.bestSan ? ' — the engine’s top choice' : ` · best was <b>${esc(f.bestSan)}</b>`) + ` · position ${esc(fmt(f.before))} → ${esc(fmt(f.after))} for you`;
  let text = null;
  try { if (window.RCExplain) text = window.RCExplain.explain(f); } catch (e) { console.error(e); }
  $('why').textContent = text || explain(f);
}

/* ---------- rule-based explanations ---------- */
const VAL = {p:1, n:3, b:3, r:5, q:9, k:0};
function material(c, side) { let s = 0; for (const f of FILES) for (let r = 1; r <= 8; r++) { const p = c.get(f + r); if (p) s += (p.color === side ? 1 : -1) * VAL[p.type]; } return s; }
// Material swing for `side` after playing out a line from fen.
function lineSwing(fen, pv, n, side) { const c = new Chess(fen), m0 = material(c, side); for (const u of (pv || []).slice(0, n)) { if (!c.move(uo(u))) break; } return material(c, side) - m0; }
function explain(f) {
  if (f.nLegal === 1) return 'That was the only legal move, so it counts as the best move.';
  const line = f.bestLine.join(' ');
  const mateFor = f.a1.mate != null && f.a1.mate > 0;
  const cap = f.captured ? ` It wins a ${PNAME[f.captured]}.` : '';
  if (f.label === 'best') {
    if (mateFor && f.after >= 1000) return `${f.san} keeps the forced checkmate going.` + (f.check ? ' It also gives check.' : '');
    return (f.san === f.bestSan ? `${f.san} is exactly what the engine wanted.` : `${f.san} is as good as the engine’s ${f.bestSan}.`) + cap + (f.check ? ' It also gives check.' : '');
  }
  // What went wrong, in order of how clearly we can say it.
  let why = '';
  const afterFen = new Chess(f.fenB); afterFen.move(f.san);
  if (mateFor && f.after < 1000) why = ` You had a forced checkmate starting with ${f.bestSan}, and this move lets it slip.`;
  else if (f.a2 && f.a2.mate != null && f.a2.mate > 0 && f.replyMv) why = ` It allows a forced checkmate, starting with ${f.replyMv.san}.`;
  else if (f.replyMv && f.replyMv.captured && f.replyMv.to === f.to) why = ` It leaves your ${PNAME[f.piece]} on ${f.to} unprotected: ${f.replyMv.san} takes it.`;
  else if (f.replyMv && f.replyMv.captured) why = ` Your opponent can answer ${f.replyMv.san}, winning a ${PNAME[f.replyMv.captured]}.`;
  else if (f.a2) {
    const lost = -lineSwing(afterFen.fen(), f.a2.pv, 4, f.color);
    if (lost >= 2) why = ` After ${f.reply.join(' ')}, you end up losing material.`;
    else if (f.reply.length) why = ` The opponent’s strongest answer is ${f.reply[0]}.`;
  }
  const gain = lineSwing(f.fenB, f.a1.pv, 5, f.color);
  const bestIdea = gain >= 2 ? ` ${f.bestSan} was stronger because it wins material (${line}).` : ` ${f.bestSan} was stronger; the engine continues ${line}.`;
  if (f.label === 'good') return `${f.san} is a solid move.${cap} The engine slightly preferred ${f.bestSan}, but you gave up very little.`;
  if (f.label === 'inaccuracy') return `${f.san} lets some of your edge slip.${why}${bestIdea}`;
  return `${f.san} is a serious mistake.${why}${bestIdea}`;
}

/* ---------- profile ---------- */
function saveRating(m, md) {
  if (md === 'solo') {
    const p = solo.prof;
    p.moves++; p.accSum += m.acc; p.counts[m.label] = (p.counts[m.label] || 0) + 1;
    if (!p.games[m.g]) p.games[m.g] = {c:m.color, at:m.at};
    p.recent = [m, ...p.recent].slice(0, 30);
    const g = solo.games.find(x => x && x.id === m.g); if (g) soloFinish(g);
    saveSolo(); return;
  }
  sb.rpc('record_rating', {p_game:m.g, p_ply:m.ply, p_best:m.best, p_label:m.label, p_acc:m.acc})
    .then(({error}) => { if (error) { console.error(error); note('Your rating couldn’t be saved just now.'); } });
}
function paintProfile(pr) {
  $('pAcc').textContent = pr.moves ? pr.avg + '%' : '–';
  $('pMoves').textContent = pr.moves ? `across ${pr.moves} ${pr.moves === 1 ? 'move' : 'moves'}` : 'No moves yet';
  const tot = Math.max(1, pr.moves);
  $('pBars').innerHTML = Object.keys(LAB).map(k => { const n = pr.counts[k] || 0; return `<div class="bar"><span>${LAB[k][0]}</span><i><span style="width:${n / tot * 100}%;background:${LAB[k][1]}"></span></i><em>${n}</em></div>`; }).join('');
  $('pEmpty').hidden = pr.recent.length > 0;
  const ago = t => { const s = (Date.now() - t) / 1000; return s < 60 ? 'just now' : s < 3600 ? Math.round(s / 60) + ' min ago' : s < 86400 ? Math.round(s / 3600) + ' h ago' : Math.round(s / 86400) + ' d ago'; };
  $('pRecent').innerHTML = pr.recent.map(m => `<tr><td>${esc(m.san)} <span class="mute">(${m.color === 'w' ? 'White' : 'Black'})</span></td><td><span class="chip" style="background:${LAB[m.label]?.[1] || 'var(--line)'};padding:2px 10px;font-size:12px">${esc(LAB[m.label]?.[0] || m.label)}</span></td><td>${esc(m.best)}</td><td class="num">${esc(m.acc)}%</td><td class="num">${ago(m.at)}</td></tr>`).join('');
  $('pGames').innerHTML = [['won','Won'],['drawn','Drawn'],['lost','Lost'],['ongoing','Ongoing']].map(([k, t]) => `<div><b>${pr[k] || 0}</b><span>${t}</span></div>`).join('');
}
async function renderProfile() {
  const md = mode;
  $('pMode').textContent = md === 'solo' ? 'Solo practice stats, kept on this device.' : 'Relay stats, from games shared with other players.';
  $('pComm').textContent = '';
  const rb = $('pReset'); rb.hidden = md !== 'solo'; rb.textContent = 'Clear solo practice'; rb.dataset.armed = '';
  if (md === 'solo') {
    const p = solo.prof, W = {won:0, drawn:0, lost:0, ongoing:0};
    for (const v of Object.values(p.games)) { const r = v.r; if (!r) W.ongoing++; else if (r === '1/2-1/2') W.drawn++; else if ((r === '1-0') === (v.c === 'w')) W.won++; else W.lost++; }
    paintProfile({moves:p.moves, avg:p.moves ? Math.round(p.accSum / p.moves * 10) / 10 : 0, counts:p.counts, recent:p.recent, ...W});
    return;
  }
  const [{data:s, error}, {data:c}] = await Promise.all([sb.rpc('my_stats'), sb.rpc('community_stats')]);
  if (mode !== md) return;
  if (error || !s) { note('Couldn’t load your profile just now.'); return; }
  paintProfile({moves:s.moves, avg:s.avg, counts:s.counts || {}, won:s.won, drawn:s.drawn, lost:s.lost, ongoing:s.ongoing,
    recent:(s.recent || []).map(r => ({san:r.san, color:r.color, best:r.best_san, label:r.label, acc:r.accuracy, at:Date.parse(r.created_at)}))});
  if (c) $('pComm').textContent = `Community: ${c.players} ${c.players === 1 ? 'player' : 'players'} · ${c.moves_today} ${c.moves_today === 1 ? 'move' : 'moves'} in the last 24 h · ${c.games_active} games in progress · ${c.games_finished} finished`;
}

/* ---------- tabs, modes and start-up ---------- */
function tab(p) { $('vPlay').hidden = p !== 'play'; $('vProf').hidden = p !== 'profile'; $('tPlay').classList.toggle('on', p === 'play'); $('tProf').classList.toggle('on', p === 'profile'); if (p === 'profile') renderProfile(); }
$('tPlay').onclick = () => tab('play'); $('tProf').onclick = () => tab('profile');
$('pReset').onclick = () => {
  const b = $('pReset');
  if (!b.dataset.armed) { b.dataset.armed = '1'; b.textContent = 'Tap again to delete your solo games and stats'; return; }
  if (busy || (locked && $('next').disabled)) return;
  solo = {games:[], i:0, prof:blankProf()}; saveSolo();
  renderProfile();
  if (mode === 'solo') nextPosition();
};
function setMode(m, quiet) {
  if (busy || (locked && $('next').disabled)) return;
  if (m === 'relay' && !sb) return;
  mode = m; $('mRelay').classList.toggle('on', m === 'relay'); $('mSolo').classList.toggle('on', m === 'solo');
  if (!quiet) try { localStorage.setItem('relaychess-mode', m); } catch (e) {}
  $('introP').textContent = m === 'solo'
    ? 'Solo practice: the engine plays the other players’ moves, at different strengths, across three games. Play one move, see how it rates, then get handed another game.'
    : 'Every game here is built by strangers, one move each. Play the best move you can for the side to move. Then the board goes to someone else and you find out how good your move was.';
  $('intro').hidden = false; cur = null;
  if (!$('vProf').hidden) renderProfile();
  nextPosition();
}
$('mRelay').onclick = () => setMode('relay'); $('mSolo').onclick = () => setMode('solo');
$('theme').onclick = () => {
  const t = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = t;
  try { localStorage.setItem('relaychess-theme', t); } catch (e) {}
};


(async () => {
  startEngine();
  const cfg = window.RC_CONFIG || {};
  try {
    if (!window.supabase || !cfg.supabaseUrl) throw new Error('Supabase not available');
    const client = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey);
    let {data:{session}} = await client.auth.getSession();
    if (session) {
      // A saved guest may have been deleted by a database reset: start a new guest then.
      const {error} = await client.auth.getUser();
      if (error && (error.status === 401 || error.status === 403)) { await client.auth.signOut({scope:'local'}).catch(() => {}); session = null; }
    }
    if (!session) {
      const {data, error} = await client.auth.signInAnonymously();
      if (error) throw error;
      session = data.session;
    }
    uid = session.user.id; sb = client;
  } catch (e) {
    console.error(e);
    $('mRelay').disabled = true; $('mRelay').title = 'Shared games are unavailable right now';
    note('Shared games are unavailable right now, so you’re in Solo practice.');
  }
  let saved = null; try { saved = localStorage.getItem('relaychess-mode'); } catch (e) {}
  setMode(sb && saved !== 'solo' ? 'relay' : 'solo', true);
})();
}
