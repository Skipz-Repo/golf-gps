// Round, score and shot bookkeeping. No DOM in here.

import { distance } from './geo.js';

export const DEFAULT_CLUBS = ['Dr', '3W', '5W', 'Hy', '4i', '5i', '6i', '7i', '8i', '9i', 'PW', 'GW', 'SW', 'LW', 'Putter'];

export function newRound(course, teeId, now = Date.now()) {
  return {
    id: 'r' + now.toString(36),
    courseId: course.id,
    courseName: course.name,
    teeId,
    startedAt: now,
    finishedAt: null,
    current: 1,
    holes: course.par.map(() => ({ strokes: null, putts: null, penalties: 0, fairway: null, shots: [] })),
  };
}

export function gir(rec, par) {
  if (rec.strokes == null || rec.putts == null) return null;
  return rec.strokes - rec.putts <= par - 2;
}

export function totals(round, course) {
  const t = {
    played: 0, strokes: 0, toPar: 0, putts: 0, puttHoles: 0, penalties: 0,
    out: null, in: null, fir: { hit: 0, of: 0 }, gir: { hit: 0, of: 0 },
  };
  let out = 0, inn = 0, outN = 0, inN = 0;
  round.holes.forEach((rec, i) => {
    const par = course.par[i];
    if (rec.strokes != null) {
      t.played++;
      t.strokes += rec.strokes;
      t.toPar += rec.strokes - par;
      if (i < 9) { out += rec.strokes; outN++; } else { inn += rec.strokes; inN++; }
    }
    if (rec.putts != null) { t.putts += rec.putts; t.puttHoles++; }
    t.penalties += rec.penalties || 0;
    if (par >= 4 && rec.fairway) { t.fir.of++; if (rec.fairway === 'hit') t.fir.hit++; }
    const g = gir(rec, par);
    if (g != null) { t.gir.of++; if (g) t.gir.hit++; }
  });
  if (outN) t.out = out;
  if (inN) t.in = inn;
  return t;
}

export function formatToPar(n) {
  return n === 0 ? 'E' : n > 0 ? `+${n}` : `${n}`;
}

// Length of each marked shot: to the next mark, and for the last mark to the
// green center once the hole has a score (flagged `toGreen`).
export function shotLengths(rec, greenCenter) {
  const out = [];
  rec.shots.forEach((s, i) => {
    const next = rec.shots[i + 1];
    if (next) out.push({ club: s.club || null, metres: distance(s, next), toGreen: false });
    else if (greenCenter && rec.strokes != null) out.push({ club: s.club || null, metres: distance(s, greenCenter), toGreen: true });
    else out.push({ club: s.club || null, metres: null, toGreen: false });
  });
  return out;
}

// Average and longest per club, from mark-to-mark distances only.
export function clubStats(rounds) {
  const by = new Map();
  for (const r of rounds) {
    for (const rec of r.holes) {
      for (const s of shotLengths(rec, null)) {
        if (!s.club || s.club === 'Putter' || s.metres == null || s.metres < 5) continue;
        const e = by.get(s.club) || { club: s.club, n: 0, sum: 0, max: 0 };
        e.n++; e.sum += s.metres; e.max = Math.max(e.max, s.metres);
        by.set(s.club, e);
      }
    }
  }
  return [...by.values()].map((e) => ({ club: e.club, n: e.n, avg: e.sum / e.n, max: e.max }))
    .sort((a, b) => b.avg - a.avg);
}
