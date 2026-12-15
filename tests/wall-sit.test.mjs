import test from "node:test";
import assert from "node:assert/strict";
import {
  completeWorkoutSession, createDefaultState, createWorkoutSession,
  getSuggestedRoutineId, normalizeState
} from "../domain.js";
import {
  advanceWallSitClock, confirmWallSitWork, endWallSitWork, setWallSitTarget,
  toggleWallSitClock, wallSitView
} from "../wall-sit.js";

const startTime = Date.UTC(2026, 11, 15, 11);
const makeD = (state = createDefaultState()) =>
  createWorkoutSession(state, "routine-d", { now: new Date(startTime).toISOString() });
const getD = (state) => state.activeSession.exercises[0];
const reload = (state) => normalizeState(JSON.parse(JSON.stringify(state)));

test("D dura 14 minutos con cuatro trabajos de dos minutos y tres descansos", () => {
  const exercise = getD(makeD());
  let now = startTime;
  for (let index = 0; index < 4; index += 1) {
    assert.equal(wallSitView(exercise, now).phase, "ready");
    toggleWallSitClock(exercise, now);
    assert.equal(wallSitView(exercise, now).remaining, 120);
    now += 120_000;
    assert.equal(advanceWallSitClock(exercise, now), "work");
    assert.equal(exercise.sets[index].done, false);
    assert.equal(confirmWallSitWork(exercise, 120, now), true);
    if (index < 3) {
      assert.equal(wallSitView(exercise, now).phase, "rest");
      assert.equal(wallSitView(exercise, now).remaining, 120);
      now += 120_000;
      assert.equal(advanceWallSitClock(exercise, now), "rest");
    }
  }
  assert.equal(now - startTime, 14 * 60_000);
  assert.equal(wallSitView(exercise, now).phase, "finished");
  assert.equal(exercise.wallSitTimer, null);
});

test("D conserva la pausa al recargar y deja corregir el tiempo realizado", () => {
  let state = makeD();
  let exercise = getD(state);
  assert.equal(setWallSitTarget(exercise, 30), true);
  toggleWallSitClock(exercise, startTime);
  toggleWallSitClock(exercise, startTime + 6_400);
  state = reload(state);
  exercise = getD(state);
  assert.equal(wallSitView(exercise, startTime + 100_000).remaining, 24);
  toggleWallSitClock(exercise, startTime + 100_000);
  endWallSitWork(exercise, startTime + 104_400);
  assert.equal(wallSitView(exercise).elapsed, 11);
  assert.equal(confirmWallSitWork(exercise, 31), false);
  assert.equal(confirmWallSitWork(exercise, 10, startTime + 104_400), true);
  assert.equal(exercise.sets[0].reps, 10);
  assert.equal(exercise.sets[0].target, 30);
  assert.equal(setWallSitTarget(exercise, 20), false);
  assert.equal(exercise.sets[1].target, 30);
});

test("al volver tras el vencimiento D espera confirmación o un nuevo inicio", () => {
  let state = makeD();
  toggleWallSitClock(getD(state), startTime);
  state = reload(state);
  let exercise = getD(state);
  const resumedAt = startTime + 900_000;
  assert.equal(advanceWallSitClock(exercise, resumedAt), "work");
  assert.equal(wallSitView(exercise, resumedAt).phase, "confirm");
  assert.equal(exercise.sets.some((set) => set.done), false);
  confirmWallSitWork(exercise, 73, resumedAt);
  state = reload(state);
  exercise = getD(state);
  assert.equal(advanceWallSitClock(exercise, resumedAt + 900_000), "rest");
  assert.equal(wallSitView(exercise, resumedAt + 900_000).phase, "ready");
  assert.equal(exercise.sets.filter((set) => set.done).length, 1);
});

test("añadir y guardar D conserva las otras rutinas, el historial y la rotación", () => {
  let old = createDefaultState();
  old.routines.pop();
  old.routines[0].exercises[0].defaultWeight = "46";
  old.settings.startingLoadsRecalibrated = true;
  old = createWorkoutSession(old, "routine-c", { now: "2026-12-14T11:00:00Z" });
  old.activeSession.exercises[0].sets[0].done = true;
  old = completeWorkoutSession(old, { completedAt: "2026-12-14T11:10:00Z" });
  const baseline = reload(old);
  assert.equal(getSuggestedRoutineId(baseline), "routine-a");
  assert.equal(baseline.routines[0].exercises[0].defaultWeight, "46");
  assert.deepEqual(baseline.history[0].exercises[0].sets, old.history[0].exercises[0].sets);
  assert.deepEqual(reload(baseline), baseline);

  let state = makeD(baseline);
  assert.equal(state.activeSession.wallSitHeightCm, null);
  state.activeSession.wallSitHeightCm = 48.5;
  setWallSitTarget(getD(state), 30);
  toggleWallSitClock(getD(state), startTime);
  state = reload(state);
  assert.equal(state.activeSession.wallSitHeightCm, 48.5);
  endWallSitWork(getD(state), startTime + 19_000);
  confirmWallSitWork(getD(state), 19, startTime + 19_000);
  state = reload(completeWorkoutSession(state, { completedAt: new Date(startTime + 20_000).toISOString() }));
  assert.deepEqual(state.routines, baseline.routines);
  assert.deepEqual(state.history[0], baseline.history[0]);
  assert.equal(state.history[1].wallSitHeightCm, 48.5);
  assert.equal(state.history[1].exercises[0].sets[0].reps, 19);
  assert.equal(state.history[1].exercises[0].wallSitTimer, undefined);
  assert.equal(state.settings.selectedRoutineId, "routine-a");
  const next = makeD(state);
  assert.equal(next.activeSession.wallSitHeightCm, null);
  assert.equal(getD(next).sets[0].target, 120);
  assert.equal(getD(next).progression, null);
});
