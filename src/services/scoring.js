const env = require('../config/env');

// P = 500 + 500 * (10 - t) / 10, plancher a l'entier. t en secondes (serveur).
function computePoints(elapsedMs, durationS = env.QUESTION_DURATION_S) {
  const t = Math.min(elapsedMs / 1000, durationS);
  if (t < 0) return env.BASE_POINTS;
  if (elapsedMs / 1000 > durationS) return 0; // hors delai = refuse en amont
  return Math.floor(env.BASE_POINTS + env.SPEED_BONUS * (durationS - t) / durationS);
}

// Classement : score desc, correct_count desc, total_time_ms asc.
// Les ex aequo sur les 3 criteres partagent le meme rang.
function rankParticipants(rows) {
  const sorted = [...rows].sort((a, b) =>
    b.score - a.score ||
    b.correct_count - a.correct_count ||
    a.total_time_ms - b.total_time_ms ||
    a.id - b.id
  );
  let rank = 0, prevKey = null;
  return sorted.map((p, i) => {
    const key = `${p.score}|${p.correct_count}|${p.total_time_ms}`;
    if (key !== prevKey) { rank = i + 1; prevKey = key; }
    return { ...p, rank };
  });
}

module.exports = { computePoints, rankParticipants };
