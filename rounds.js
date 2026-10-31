export function isRoundExercise(exercise) {
  return exercise?.format === "rounds";
}

export function currentRoundIndex(exercise) {
  return exercise.sets.findIndex((set) => !set.done);
}

export function roundRemaining(exercise, now = Date.now()) {
  const timer = exercise.roundTimer;
  if (!timer) return exercise.sets[currentRoundIndex(exercise)]?.target ?? 0;
  return timer.running
    ? Math.max(0, Math.ceil((timer.endsAt - now) / 1000))
    : timer.remaining;
}

export function toggleRoundTimer(exercise, now = Date.now()) {
  const index = currentRoundIndex(exercise);
  if (index < 0) return;
  const remaining = roundRemaining(exercise, now);
  const running = !exercise.roundTimer?.running && remaining > 0;
  exercise.roundTimer = { index, remaining, running, endsAt: running ? now + remaining * 1000 : null };
}

export function completeRound(exercise, now = Date.now()) {
  const index = currentRoundIndex(exercise);
  if (index < 0) return false;
  const set = exercise.sets[index];
  // The timer never checks off a round on its own.
  set.reps = set.target;
  set.done = true;
  set.completedAt = new Date(now).toISOString();
  exercise.roundTimer = null;
  return true;
}

export function undoRound(exercise) {
  if (exercise.roundTimer) return;
  const index = exercise.sets.findLastIndex((set) => set.done);
  if (index < 0) return;
  Object.assign(exercise.sets[index], { done: false, completedAt: null, reps: null });
}

export function editPendingRounds(exercise, field, value) {
  if (field === "weight") {
    const text = String(value).trim().replace(",", ".");
    if (text && (!Number.isFinite(Number(text)) || Number(text) < 0)) return;
    exercise.sets.filter((set) => !set.done).forEach((set) => { set.weight = text; });
    return;
  }
  const numeric = Number(value);
  if (!Number.isInteger(numeric) || numeric < 1) return;
  if (field === "duration" && !exercise.roundTimer && numeric <= 999) {
    exercise.sets.filter((set) => !set.done).forEach((set) => {
      Object.assign(set, { target: numeric, targetMin: numeric, targetMax: numeric });
    });
  }
  if (field === "count" && !exercise.roundTimer && numeric <= 12) {
    const lastDone = exercise.sets.findLastIndex((set) => set.done);
    if (numeric <= lastDone) return;
    const sample = exercise.sets.find((set) => !set.done) || exercise.sets.at(-1);
    while (exercise.sets.length < numeric) {
      exercise.sets.push({ ...sample, done: false, reps: null, completedAt: null });
    }
    exercise.sets.length = numeric;
  }
}
