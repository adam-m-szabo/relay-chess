/* Relay Chess: move explanations.
   Turns the engine's numbers into the chess idea behind a move: what it attacks, defends,
   leaves hanging or allows, and what the better move would have achieved.
   Needs chess.js (global Chess). Exposes window.RCExplain.explain(ctx). */
(function () {
  const VAL = {p: 1, n: 3, b: 3, r: 5, q: 9, k: 100};
  const NAME = {p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king'};
  const SIDE = {w: 'White', b: 'Black'};
  const opp = c => (c === 'w' ? 'b' : 'w');
  const FILES = 'abcdefgh';
  const uo = u => { const o = {from: u.slice(0, 2), to: u.slice(2, 4)}; if (u[4]) o.promotion = u[4]; return o; };

  /* ---------- small chess helpers ---------- */
  function withTurn(fen, color) { const p = fen.split(' '); p[1] = color; p[3] = '-'; return p.join(' '); }
  function after(fen, u) { const c = new Chess(fen); const m = c.move(typeof u === 'string' ? uo(u) : u); return m ? {c, m, fen: c.fen()} : null; }
  function squares() { const out = []; for (const f of FILES) for (let r = 1; r <= 8; r++) out.push(f + r); return out; }
  const ALL = squares();
  function piecesOf(c, color) { return ALL.map(sq => ({sq, p: c.get(sq)})).filter(x => x.p && x.p.color === color); }
  function material(c, color) { let s = 0; for (const sq of ALL) { const p = c.get(sq); if (p && p.type !== 'k') s += (p.color === color ? 1 : -1) * VAL[p.type]; } return s; }

  // Pieces of `by` that could capture whatever stands on `sq`.
  function attackers(fen, sq, by) {
    try { const c = new Chess(withTurn(fen, by)); return c.moves({verbose: true}).filter(m => m.to === sq && m.captured).map(m => ({from: m.from, piece: m.piece})); }
    catch (e) { return []; }
  }
  // Pieces of the owner of `sq` that protect it (if an enemy piece stood there, could they take it?).
  function defenders(fen, sq) {
    try {
      const c = new Chess(fen), p = c.get(sq); if (!p) return [];
      const d = new Chess(withTurn(fen, p.color)); d.remove(sq); d.put({type: 'n', color: opp(p.color)}, sq);
      return d.moves({verbose: true}).filter(m => m.to === sq && m.captured).map(m => ({from: m.from, piece: m.piece}));
    } catch (e) { return []; }
  }
  // Is the piece on `sq` en prise: attacked and undefended, or attacked by something cheaper?
  function hangingInfo(fen, sq) {
    const c = new Chess(fen), p = c.get(sq); if (!p || p.type === 'k') return null;
    const att = attackers(fen, sq, opp(p.color)); if (!att.length) return null;
    att.sort((a, b) => VAL[a.piece] - VAL[b.piece]);
    const cheapest = att[0], def = defenders(fen, sq);
    if (!def.length) return {sq, type: p.type, by: cheapest, free: true};
    if (VAL[cheapest.piece] < VAL[p.type]) return {sq, type: p.type, by: cheapest, free: false};
    return null;
  }
  function hangingList(fen, color) {
    const c = new Chess(fen);
    return piecesOf(c, color).map(x => hangingInfo(fen, x.sq)).filter(Boolean).sort((a, b) => VAL[b.type] - VAL[a.type]);
  }
  // Enemy pieces a piece on `sq` attacks after a move (for forks and threats).
  function targetsFrom(fen, sq) {
    const c = new Chess(fen), p = c.get(sq); if (!p) return [];
    try {
      const d = new Chess(withTurn(fen, p.color));
      return d.moves({square: sq, verbose: true}).filter(m => m.captured).map(m => ({sq: m.to, type: m.captured}));
    } catch (e) { return []; }
  }
  function phase(c) { // 'opening' | 'middlegame' | 'endgame'
    let minors = 0, queens = 0, mat = 0;
    for (const sq of ALL) { const p = c.get(sq); if (!p || p.type === 'k' || p.type === 'p') continue; mat += VAL[p.type]; if (p.type === 'q') queens++; if (p.type === 'n' || p.type === 'b') minors++; }
    const moveNo = +c.fen().split(' ')[5];
    if (mat <= 26 || (queens === 0 && mat <= 30)) return 'endgame';
    return moveNo <= 10 ? 'opening' : 'middlegame';
  }
  function isPassed(c, sq, color) {
    const f = FILES.indexOf(sq[0]), r = +sq[1], dir = color === 'w' ? 1 : -1;
    for (let df = -1; df <= 1; df++) { const ff = f + df; if (ff < 0 || ff > 7) continue;
      for (let rr = r + dir; rr >= 1 && rr <= 8; rr += dir) { const p = c.get(FILES[ff] + rr); if (p && p.type === 'p' && p.color !== color) return false; } }
    return true;
  }
  const list = a => a.length <= 1 ? (a[0] || '') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1];
  const at = (t, sq) => `${NAME[t]} on ${sq}`;
  const cap = s => s ? s[0].toUpperCase() + s.slice(1) : s;

  /* ---------- what a move does (used for good moves and for the better alternative) ---------- */
  function ideasOf(fen, u, opts = {}) {
    const res = after(fen, u); if (!res) return [];
    const {c, m} = res, me = m.color, them = opp(me), out = [];
    const before = new Chess(fen), ph = phase(before);
    if (opts.mate) out.push(`starts a forced checkmate${opts.mateIn ? ` (mate in ${opts.mateIn})` : ''}`);
    if (c.in_checkmate()) return ['delivers checkmate'];
    if (m.flags.includes('k') || m.flags.includes('q')) out.push('castles, tucking the king away and bringing the rook toward the centre');
    if (m.promotion) out.push(`promotes the pawn to a ${NAME[m.promotion]}`);
    if (m.captured) {
      const was = hangingInfo(fen, m.to);
      if (was && was.free) out.push(`wins the ${NAME[m.captured]} on ${m.to}, which was left unprotected`);
      else if (VAL[m.captured] > VAL[m.piece]) out.push(`wins material by taking the ${NAME[m.captured]} with the ${NAME[m.piece]}`);
      else if (VAL[m.captured] === VAL[m.piece]) out.push(`trades ${NAME[m.piece]}s on ${m.to}`);
      else out.push(`takes on ${m.to}`);
    }
    // forks and new threats from the moved piece
    const tgts = targetsFrom(res.fen, m.to).filter(t => t.type !== 'p' && (VAL[t.type] > VAL[m.piece] || !defenders(res.fen, t.sq).length));
    if (c.in_check() && tgts.length) out.push(`gives check while also attacking the ${at(tgts[0].type, tgts[0].sq)}`);
    else if (tgts.length >= 2) out.push(`forks the ${at(tgts[0].type, tgts[0].sq)} and the ${at(tgts[1].type, tgts[1].sq)}`);
    else if (c.in_check()) out.push('gives check');
    else if (tgts.length && !m.captured) out.push(`attacks the ${at(tgts[0].type, tgts[0].sq)}`);
    // rescuing a piece that was under fire
    const threatened = hangingList(fen, me);
    if (threatened.length) {
      const still = hangingList(res.fen, me).map(h => h.sq);
      const saved = threatened.find(h => (h.sq === m.from ? !still.includes(m.to) : !still.includes(h.sq)));
      if (saved) out.push(saved.sq === m.from ? `moves the ${NAME[saved.type]} out of danger` : `defends the attacked ${NAME[saved.type]} on ${saved.sq}`);
    }
    // plans and principles
    if (!out.length || out.length < 2) {
      const homeRank = me === 'w' ? '1' : '8';
      if (ph === 'opening' && (m.piece === 'n' || m.piece === 'b') && m.from[1] === homeRank) out.push(`develops the ${NAME[m.piece]}${'cdef'.includes(m.to[0]) ? ' toward the centre' : ''}`);
      else if (ph === 'opening' && m.piece === 'p' && 'de'.includes(m.to[0]) && !m.captured) out.push('stakes a claim in the centre');
      else if (m.piece === 'p' && isPassed(c, m.to, me) && (ph === 'endgame' || (me === 'w' ? +m.to[1] >= 5 : +m.to[1] <= 4))) out.push('pushes the passed pawn closer to promotion');
      else if (ph === 'endgame' && m.piece === 'k') out.push('activates the king, which is a strong piece in the endgame');
      else if (m.piece === 'r' && !hasPawnOnFile(c, m.to[0])) out.push(`puts the rook on the open ${m.to[0]}-file`);
      else if (m.piece === 'n' && 'cdef'.includes(m.to[0]) && '3456'.includes(m.to[1]) && !'cdef'.includes(m.from[0])) out.push('brings the knight to a more central square');
    }
    return out.slice(0, 2);
  }
  function hasPawnOnFile(c, f) { for (let r = 1; r <= 8; r++) { const p = c.get(f + r); if (p && p.type === 'p') return true; } return false; }

  /* ---------- what went wrong with a move ---------- */
  function problems(fenB, u, ctx) {
    const res = after(fenB, u); if (!res) return [];
    const {c, m} = res, me = m.color, them = opp(me), out = [];
    const reply = ctx.a2 && ctx.a2.pv && ctx.a2.pv[0] ? after(res.fen, ctx.a2.pv[0]) : null;

    if (ctx.a2 && ctx.a2.mate != null && ctx.a2.mate > 0) {
      out.push(`it walks into a forced checkmate${reply ? `, starting with ${reply.m.san}` : ''}${ctx.a2.mate > 1 ? ` (mate in ${ctx.a2.mate})` : ''}`);
      return out;
    }
    const hb = hangingList(fenB, me), ha = hangingList(res.fen, me);
    const moved = ha.find(h => h.sq === m.to);
    if (moved && !(m.captured && VAL[m.captured] >= VAL[moved.type])) {
      out.push(moved.free
        ? `the ${NAME[moved.type]} on ${m.to} is left unprotected, so the ${at(moved.by.piece, moved.by.from)} can simply take it`
        : `the ${NAME[moved.type]} on ${m.to} can be taken by the ${NAME[moved.by.piece]}, a cheaper piece`);
    }
    const ignored = ha.find(h => h.sq !== m.to && hb.some(x => x.sq === h.sq) && reply && reply.m.to === h.sq);
    if (ignored) out.push(`${SIDE[them]} was already threatening your ${at(ignored.type, ignored.sq)}, and this move doesn't deal with it`);
    const exposed = ha.find(h => h.sq !== m.to && !hb.some(x => x.sq === h.sq));
    if (exposed && !ignored) out.push(`moving the ${NAME[m.piece]} away leaves your ${at(exposed.type, exposed.sq)} exposed to the ${NAME[exposed.by.piece]}`);
    if (reply && !out.length) {
      const fork = targetsFrom(reply.fen, reply.m.to).filter(t => t.type === 'k' || VAL[t.type] >= 3);
      if (fork.length >= 2 || (reply.c.in_check() && fork.length >= 1)) {
        const names = fork.filter(t => t.type !== 'k').slice(0, 2).map(t => at(t.type, t.sq));
        out.push(`it allows ${reply.m.san}, ${reply.c.in_check() ? 'a check that also hits' : 'a fork of'} your ${list(names.length ? names : ['king'])}`);
      } else if (reply.m.captured) out.push(`it allows ${reply.m.san}, winning your ${NAME[reply.m.captured]}`);
    }
    // material that bleeds away along the engine's main line
    if (!out.length && ctx.a2 && ctx.a2.pv) {
      const lost = -lineSwing(res.fen, ctx.a2.pv, 6, me);
      if (lost >= 2) out.push(`it drops material: after ${pvSan(res.fen, ctx.a2.pv, 3).join(' ')}, you come out ${lost >= 5 ? 'a whole piece or more' : lost >= 3 ? 'a piece' : 'a couple of pawns'} down`);
      else if (lost >= 1) out.push(`it loses a pawn after ${pvSan(res.fen, ctx.a2.pv, 3).join(' ')}`);
    }
    // positional reasons when nothing tactical stands out
    if (!out.length) {
      const before = new Chess(fenB), ph = phase(before), castle = before.fen().split(' ')[2];
      const canCastle = me === 'w' ? /[KQ]/.test(castle) : /[kq]/.test(castle);
      const undeveloped = piecesOf(before, me).filter(x => (x.p.type === 'n' || x.p.type === 'b') && x.sq[1] === (me === 'w' ? '1' : '8')).length;
      if (m.piece === 'k' && canCastle && !m.flags.includes('k') && !m.flags.includes('q')) out.push('moving the king gives up the right to castle and leaves it stuck in the middle');
      else if (ph !== 'endgame' && m.piece === 'p' && 'fgh'.includes(m.from[0]) && kingOnSide(before, me, m.from[0])) out.push('pushing pawns in front of your own king loosens its shelter');
      else if (ph === 'opening' && m.piece === 'q' && undeveloped >= 2) out.push('bringing the queen out this early lets the opponent gain time by chasing it');
      else if (ph === 'opening' && undeveloped >= 2 && m.piece === 'p' && 'abgh'.includes(m.to[0])) out.push('a flank pawn move costs time while your knights and bishops are still at home');
      else if (ph === 'opening' && undeveloped >= 2 && m.piece !== 'p' && movedBefore(ctx, m.from)) out.push('moving the same piece twice in the opening falls behind in development');
      else if (m.to[1] === (me === 'w' ? '1' : '8') && m.piece !== 'r' && m.piece !== 'k' && m.piece !== 'q') out.push(`retreating the ${NAME[m.piece]} to the back rank makes it passive`);
    }
    return out.slice(0, 2);
  }
  function kingOnSide(c, color, file) { const k = piecesOf(c, color).find(x => x.p.type === 'k'); return k && Math.abs(FILES.indexOf(k.sq[0]) - FILES.indexOf(file)) <= 2; }
  function movedBefore(ctx, sq) { return (ctx.history || []).some(u => u.slice(2, 4) === sq); }
  function lineSwing(fen, pv, n, side) { const c = new Chess(fen), m0 = material(c, side); for (const u of (pv || []).slice(0, n)) { if (!c.move(uo(u))) break; } return material(c, side) - m0; }
  function pvSan(fen, pv, n) { const c = new Chess(fen), out = []; for (const u of (pv || []).slice(0, n)) { const m = c.move(uo(u)); if (!m) break; out.push(m.san); } return out; }

  /* ---------- wording ---------- */
  function pick(arr, seed) { let h = 2166136261; for (let i = 0; i < seed.length; i++) { h ^= seed.charCodeAt(i); h = Math.imul(h, 16777619); } return arr[(h >>> 0) % arr.length]; }
  function standing(cp) {
    if (cp >= 900) return 'You’re completely winning.';
    if (cp >= 300) return 'You’re clearly winning.';
    if (cp >= 120) return 'You keep the upper hand.';
    if (cp > -120) return 'The position is roughly balanced.';
    if (cp > -300) return 'You’re now on the back foot.';
    if (cp > -900) return 'Your position is now very difficult.';
    return 'The game is close to lost.';
  }

  function explain(ctx) {
    const {fenB, uci, san, label, bestSan, a1} = ctx;
    const seed = fenB + uci;
    if (ctx.nLegal === 1) return 'This was the only legal move, so it counts as perfect.';
    const bestU = a1 && a1.best;
    const mateFor = a1 && a1.mate != null && a1.mate > 0;
    const mine = ideasOf(fenB, uci);
    const bestIdeas = bestU && bestU !== uci ? ideasOf(fenB, bestU, {mate: mateFor, mateIn: mateFor ? a1.mate : 0}) : [];
    const bestLine = pvSan(fenB, a1 ? a1.pv : [], 4).join(' ');

    if (label === 'best') {
      const open = san === bestSan
        ? pick(['Spot on.', 'Exactly the engine’s choice.', 'Precise.', 'That’s the move.', 'Excellent.'], seed)
        : pick(['Just as strong as the engine’s pick.', 'An equally good alternative.', 'Every bit as good as the top choice.'], seed);
      const what = mine.length ? ` ${san} ${list(mine)}.` : ` ${pick(['It keeps everything under control.', 'It improves your position without giving anything away.', 'A calm move that keeps all your options open.'], seed + 'q')}`;
      const st = Math.abs(ctx.after) >= 120 ? ` ${standing(ctx.after)}` : '';
      return open + what + st;
    }
    if (label === 'good') {
      const open = pick(['A solid move.', 'Sensible.', 'A reasonable choice.', 'Good, safe play.'], seed);
      const what = mine.length ? ` ${san} ${list(mine)}.` : '';
      const better = bestIdeas.length ? ` ${bestSan} was a touch more precise: it ${list(bestIdeas)}.` : ` ${bestSan} was slightly more precise.`;
      return open + what + better;
    }
    const probs = problems(fenB, uci, ctx);
    const swung = (ctx.before > 50 && ctx.after < -50) || ctx.after <= -300;
    const open = label === 'blunder'
      ? (swung ? pick(['A costly mistake.', 'A serious error.', 'This one hurts.', 'That changes the game.'], seed) : pick(['A real mistake.', 'A big slip.', 'This throws away a lot.'], seed))
      : (ctx.before > 50 ? pick(['This gives away part of your advantage.', 'Not the most precise.', 'A small slip.'], seed) : pick(['A slight misstep.', 'There was something better here.', 'Not the most precise.'], seed));
    let why;
    if (mateFor && ctx.after < 1000) why = ` You had a forced checkmate here, and this move lets it go.`;
    else if (probs.length) why = ` ${cap(probs[0])}${probs[1] ? `, and ${probs[1]}` : ''}.`;
    else if (mine.length) why = ` ${san} ${list(mine)}, but it misses something stronger.`;
    else why = '';
    let better;
    if (bestIdeas.length) better = pick([` ${bestSan} was better: it ${list(bestIdeas)}.`, ` Instead, ${bestSan} ${list(bestIdeas)}.`, ` The stronger choice was ${bestSan}, which ${list(bestIdeas)}.`], seed + 'b');
    else better = ` ${bestSan} was stronger; the engine expects ${bestLine}.`;
    return open + why + better + ` ${standing(ctx.after)}`;
  }

  window.RCExplain = {explain, _ideasOf: ideasOf, _problems: problems, _hangingList: hangingList};
})();
