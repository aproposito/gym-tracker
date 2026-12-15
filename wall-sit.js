import { currentRoundIndex } from "./rounds.js";

export const WALL_SIT_ROUTINE_ID = "routine-d";
export const WALL_SIT_SERIES = 4;
export const WALL_SIT_WORK_SECONDS = 120;
export const WALL_SIT_REST_SECONDS = 120;

export function isWallSit(exercise) {
  return exercise?.format === "wall-sit";
}

export function wallSitHeight(value) {
  const cm = Number(String(value ?? "").trim().replace(",", "."));
  return Number.isFinite(cm) && cm > 0 ? cm : null;
}

function remainingMs(timer, now) {
  return timer.endsAt === null
    ? timer.remainingMs
    : Math.max(0, Math.min(timer.remainingMs, timer.endsAt - now));
}

export function wallSitView(exercise, now = Date.now()) {
  const index = currentRoundIndex(exercise);
  if (index < 0) return { phase: "finished", index };
  const timer = exercise.wallSitTimer;
  const target = exercise.sets[index].target;
  if (!timer) return { phase: "ready", index, target, remaining: target };
  const ms = remainingMs(timer, now);
  return {
    phase: timer.phase,
    index,
    target,
    running: timer.endsAt !== null,
    remaining: Math.ceil(ms / 1000),
    elapsed: Math.max(1, Math.round(target - ms / 1000))
  };
}

export function setWallSitTarget(exercise, seconds) {
  const target = Number(seconds);
  if (exercise.wallSitTimer || currentRoundIndex(exercise) !== 0
      || !Number.isInteger(target) || target < 1 || target > WALL_SIT_WORK_SECONDS) return false;
  for (const set of exercise.sets) {
    Object.assign(set, { target, targetMin: target, targetMax: target });
  }
  return true;
}

export function advanceWallSitClock(exercise, now = Date.now()) {
  const timer = exercise.wallSitTimer;
  if (!timer || timer.endsAt === null || timer.endsAt > now) return null;
  exercise.wallSitTimer = timer.phase === "rest"
    ? null
    : { phase: "confirm", remainingMs: 0, endsAt: null };
  return timer.phase;
}

export function toggleWallSitClock(exercise, now = Date.now()) {
  if (advanceWallSitClock(exercise, now)) return;
  const { phase, target } = wallSitView(exercise, now);
  if (phase === "ready") {
    exercise.wallSitTimer = { phase: "work", remainingMs: target * 1000, endsAt: now + target * 1000 };
  } else if (phase === "work" || phase === "rest") {
    const timer = exercise.wallSitTimer;
    if (timer.endsAt === null) timer.endsAt = now + timer.remainingMs;
    else {
      timer.remainingMs = remainingMs(timer, now);
      timer.endsAt = null;
    }
  }
}

export function endWallSitWork(exercise, now = Date.now()) {
  const timer = exercise.wallSitTimer;
  if (timer?.phase !== "work") return;
  exercise.wallSitTimer = { phase: "confirm", remainingMs: remainingMs(timer, now), endsAt: null };
}

export function confirmWallSitWork(exercise, seconds, now = Date.now()) {
  const { phase, index, target } = wallSitView(exercise, now);
  const actual = Number(seconds);
  if (phase !== "confirm" || !Number.isInteger(actual) || actual < 1 || actual > target) return false;
  Object.assign(exercise.sets[index], { done: true, reps: actual, completedAt: new Date(now).toISOString() });
  const restMs = WALL_SIT_REST_SECONDS * 1000;
  exercise.wallSitTimer = currentRoundIndex(exercise) < 0
    ? null
    : { phase: "rest", remainingMs: restMs, endsAt: now + restMs };
  return true;
}

export function normalizeWallSitTimer(exercise) {
  const timer = exercise.wallSitTimer;
  const index = currentRoundIndex(exercise);
  if (index < 0 || !["work", "rest", "confirm"].includes(timer?.phase)) return null;
  if (!Number.isFinite(timer.remainingMs)) return null;
  const limit = timer.phase === "rest" ? WALL_SIT_REST_SECONDS : exercise.sets[index].target;
  return {
    phase: timer.phase,
    remainingMs: Math.max(0, Math.min(timer.remainingMs, limit * 1000)),
    endsAt: timer.phase !== "confirm" && Number.isFinite(timer.endsAt) ? timer.endsAt : null
  };
}
