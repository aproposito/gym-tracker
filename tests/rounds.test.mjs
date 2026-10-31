import test from "node:test";
import assert from "node:assert/strict";
import { createDefaultState, normalizeState, createWorkoutSession, completeWorkoutSession, discardWorkoutSession, getSessionVolume, getPersonalRecords } from "../domain.js";
import { currentRoundIndex, roundRemaining, toggleRoundTimer, completeRound, undoRound, editPendingRounds } from "../rounds.js";

function session() {
  return createWorkoutSession(createDefaultState(), "routine-a");
}
function farmer(state) {
  return state.activeSession.exercises.find((exercise) => exercise.format === "rounds");
}

test("A y B tienen Farmer Walk 6 × 30; Plancha solo se retira de A", () => {
  const state = createDefaultState();
  for (const routine of state.routines.slice(0, 2)) {
    const exercise = routine.exercises.find((item) => item.name === "Farmer Walk");
    assert.equal(exercise.setCount, 6);
    assert.equal(exercise.targetMin, 30);
    assert.equal(exercise.targetMax, 30);
  }
  assert.equal(state.routines[0].exercises.some((item) => item.name === "Plancha"), false);
  assert.equal(state.routines[2].exercises.some((item) => item.name === "Plancha"), true);
});

test("la actualización conserva personalizaciones, historial y sesión activa, y no se reaplica", () => {
  const old = session();
  for (const routine of old.routines.slice(0, 2)) {
    delete routine.farmerWalkUpdated;
    routine.exercises = routine.exercises.filter((item) => item.format !== "rounds");
  }
  old.routines[0].exercises[0].defaultWeight = "48";
  old.routines[0].exercises.push({ id: "a-plank", name: "Plancha", measure: "seconds", setCount: 2, targetMin: 60, targetMax: 60 });
  old.history = [{ ...old.activeSession, completedAt: "2026-10-30T10:00:00Z" }];
  const updated = normalizeState(old);
  assert.equal(updated.routines[0].exercises[0].defaultWeight, "48");
  assert.equal(updated.routines[0].exercises.filter((item) => item.format === "rounds").length, 1);
  assert.equal(updated.routines[0].exercises.some((item) => item.id === "a-plank"), false);
  assert.deepEqual(updated.activeSession.exercises, normalizeState({ ...old, routines: updated.routines }).activeSession.exercises);
  assert.equal(updated.history.length, 1);
  updated.routines[0].exercises.find((item) => item.format === "rounds").setCount = 4;
  updated.routines[1].exercises = updated.routines[1].exercises.filter((item) => item.format !== "rounds");
  const reloaded = normalizeState(updated);
  assert.equal(reloaded.routines[0].exercises.at(-1).setCount, 4);
  assert.equal(reloaded.routines[1].exercises.some((item) => item.format === "rounds"), false);
});

test("el temporizador persiste, pausa y termina sin marcar rondas automáticamente", () => {
  let state = session();
  let exercise = farmer(state);
  toggleRoundTimer(exercise, 1000);
  assert.equal(roundRemaining(exercise, 11000), 20);
  state = normalizeState(JSON.parse(JSON.stringify(state)));
  exercise = farmer(state);
  assert.equal(roundRemaining(exercise, 11000), 20);
  toggleRoundTimer(exercise, 11000);
  assert.equal(roundRemaining(exercise, 50000), 20);
  toggleRoundTimer(exercise, 50000);
  assert.equal(roundRemaining(exercise, 70000), 0);
  assert.equal(exercise.sets.some((set) => set.done), false);
  completeRound(exercise, 70000);
  assert.equal(currentRoundIndex(exercise), 1);
  assert.equal(exercise.sets[0].reps, 30);
  assert.equal(roundRemaining(exercise), 30);
});

test("editar próximas rondas no altera las completadas; se conserva el peso en historial y próxima sesión", () => {
  let state = session();
  const exercise = farmer(state);
  editPendingRounds(exercise, "weight", "16");
  completeRound(exercise);
  editPendingRounds(exercise, "weight", "18.5");
  editPendingRounds(exercise, "duration", "40");
  assert.equal(exercise.sets[0].weight, "16");
  assert.equal(exercise.sets[0].target, 30);
  assert.equal(exercise.sets[1].weight, "18.5");
  assert.equal(exercise.sets[1].target, 40);
  completeRound(exercise);
  state = completeWorkoutSession(state);
  assert.equal(state.history[0].exercises.at(-1).sets[1].weight, "18.5");
  assert.equal(getSessionVolume(state.history[0]), 0);
  assert.equal(getPersonalRecords(state.history).get("a-farmer-walk").value, 40);
  state = createWorkoutSession(normalizeState(state), "routine-a");
  assert.equal(farmer(state).sets[0].weight, "16");
  assert.equal(farmer(state).sets[1].weight, "18.5");
});

test("deshacer, cambiar rondas y desechar no modifica plantilla ni historial", () => {
  let state = session();
  const templates = structuredClone(state.routines);
  const exercise = farmer(state);
  completeRound(exercise);
  completeRound(exercise);
  editPendingRounds(exercise, "count", 1);
  assert.equal(exercise.sets.length, 6);
  undoRound(exercise);
  assert.equal(currentRoundIndex(exercise), 1);
  editPendingRounds(exercise, "count", 3);
  assert.equal(exercise.sets.length, 3);
  editPendingRounds(exercise, "count", 8);
  assert.equal(exercise.sets.length, 8);
  assert.equal(exercise.sets.filter((set) => set.done).length, 1);
  toggleRoundTimer(exercise);
  undoRound(exercise);
  assert.equal(exercise.sets[0].done, true);
  state = discardWorkoutSession(state);
  assert.deepEqual(state.routines, templates);
  assert.deepEqual(state.history, []);
  assert.equal(state.activeSession, null);
});
