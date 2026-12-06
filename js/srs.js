/**
 * srs.js - SM-2 Spaced Repetition Algorithm
 * Ratings:
 *   0 = 忘了 (Again)   -> reset streak, review in 1 day (and re-queue in session)
 *   1 = 模糊 (Hard)    -> shorter interval, slight ease drop
 *   2 = 記得 (Good)    -> standard SM-2 progression (1d -> 6d -> interval * ease)
 *   3 = 秒殺 (Easy)    -> longer interval, ease boost
 */

const DAY_MS = 24 * 60 * 60 * 1000;

export function createInitialProgress(id) {
  return {
    id,
    reps: 0,
    interval: 0,
    ease: 2.5,
    lapses: 0,
    nextReviewAt: 0,
    lastReviewAt: 0,
  };
}

export function reviewCard(prev, rating, now = Date.now()) {
  const state = prev ? { ...prev } : createInitialProgress("temp");
  let { reps, interval, ease, lapses } = state;

  if (rating === 0) {
    reps = 0;
    interval = 1;
    lapses += 1;
    ease = Math.max(1.3, +(ease - 0.2).toFixed(2));
  } else if (rating === 1) {
    if (reps === 0) {
      interval = 1;
    } else {
      interval = Math.max(1, Math.round(interval * 1.2));
    }
    reps += 1;
    ease = Math.max(1.3, +(ease - 0.12).toFixed(2));
  } else if (rating === 2) {
    if (reps === 0) {
      interval = 1;
    } else if (reps === 1) {
      interval = 6;
    } else {
      interval = Math.round(interval * ease);
    }
    reps += 1;
  } else {
    // rating === 3 (Easy)
    if (reps === 0) {
      interval = 4;
    } else if (reps === 1) {
      interval = 10;
    } else {
      interval = Math.round(interval * ease * 1.3);
    }
    reps += 1;
    ease = Math.min(3.0, +(ease + 0.15).toFixed(2));
  }

  return {
    ...state,
    reps,
    interval,
    ease,
    lapses,
    lastReviewAt: now,
    nextReviewAt: now + interval * DAY_MS,
  };
}

export function isDue(progress, now = Date.now()) {
  if (!progress || !progress.nextReviewAt) return true;
  return progress.nextReviewAt <= now;
}

export function previewIntervals(prev) {
  return [0, 1, 2, 3].map((r) => {
    const next = reviewCard(prev, r, 0);
    return next.interval <= 1 ? "明天" : `${next.interval} 天`;
  });
}

/**
 * Wrong-item notebook graduation rule:
 * - On wrong answer: add/update with streak = 0, wrongCount += 1
 * - On correct answer in mistake drill: streak += 1; remove when streak >= 2
 */
export function recordMistake(existing, payload, now = Date.now()) {
  return {
    key: payload.key,
    type: payload.type, // 'vocab' | 'listening' | 'grammar'
    itemId: payload.itemId,
    label: payload.label,
    detail: payload.detail,
    wrongCount: (existing?.wrongCount || 0) + 1,
    streak: 0,
    updatedAt: now,
  };
}

export function recordMistakeCorrect(existing, now = Date.now()) {
  if (!existing) return { graduated: true, record: null };
  const nextStreak = (existing.streak || 0) + 1;
  if (nextStreak >= 2) {
    return { graduated: true, record: null };
  }
  return {
    graduated: false,
    record: {
      ...existing,
      streak: nextStreak,
      updatedAt: now,
    },
  };
}
