import test from "node:test";
import assert from "node:assert/strict";

import {
  SCHEMA_VERSION,
  acceptSuggestedIncrease,
  completeWorkoutSession,
  createDefaultState,
  createWorkoutSession,
  discardWorkoutSession,
  getExerciseProgress,
  getPersonalRecords,
  getSuggestedRoutineId,
  normalizeReadinessPayload,
  normalizeState,
  setExerciseEffort,
  todayKey,
  toggleExerciseSkipped,
  updateReadinessCheckin
} from "../domain.js";

function idFactory() {
  let index = 0;
  return () => `id-${++index}`;
}

test("migra V1 sin sustituir rutinas personalizadas ni el historial", () => {
  const legacy = {
    activeRoutineId: "custom-a",
    restSeconds: 75,
    routineTemplateVersion: 1,
    routines: [{
      id: "custom-a",
      name: "Mi rutina",
      exercises: [{
        id: "custom-plank",
        name: "Plancha lateral",
        sets: [
          { reps: "45 seg", weight: "", done: false },
          { reps: "45 seg", weight: "", done: false }
        ]
      }]
    }],
    history: [{
      id: "old-session",
      routineId: "custom-a",
      routineName: "Mi rutina",
      date: "2026-05-04T18:00:00.000Z",
      exercises: [{
        id: "custom-plank",
        name: "Plancha lateral",
        sets: [{ reps: "40 seg", weight: "", done: true }]
      }]
    }]
  };

  const migrated = normalizeState(legacy);

  assert.equal(migrated.schemaVersion, SCHEMA_VERSION);
  assert.deepEqual(migrated.routines.map((routine) => routine.id), ["custom-a", "routine-d"]);
  assert.equal(migrated.routines[0].name, "Mi rutina");
  assert.equal(migrated.routines[0].exercises[0].measure, "seconds");
  assert.equal(migrated.routines[0].exercises[0].targetMin, 45);
  assert.equal(migrated.routines[0].exercises[0].targetMax, 60);
  assert.equal(migrated.history.length, 1);
  assert.equal(migrated.history[0].exercises[0].sets[0].targetMin, 40);
  assert.equal(migrated.activeSession, null);
});

test("recupera como borrador el progreso que existía en V1", () => {
  const legacy = {
    activeRoutineId: "routine-a",
    routines: [{
      id: "routine-a",
      name: "Rutina A personalizada",
      exercises: [{
        id: "press",
        name: "Press",
        sets: [
          { reps: "8", weight: "30", done: true },
          { reps: "8", weight: "30", done: false }
        ]
      }]
    }],
    history: []
  };

  const migrated = normalizeState(legacy);

  assert.ok(migrated.activeSession);
  assert.equal(migrated.activeSession.routineName, "Rutina A personalizada");
  assert.equal(migrated.activeSession.exercises[0].sets[0].done, true);
  assert.equal(migrated.routines[0].exercises[0].setCount, 2);
});

test("una sesión es independiente de la plantilla y desechar restaura el estado persistente", () => {
  const original = createDefaultState();
  original.routines[0].exercises[0].defaultWeight = "35";
  const snapshot = structuredClone(original);
  let working = createWorkoutSession(original, "routine-a", {
    now: "2026-08-08T08:00:00.000Z",
    idFactory: idFactory()
  });

  working.activeSession.exercises[0].sets[0].weight = "42.5";
  working.activeSession.exercises[0].sets[0].done = true;

  assert.deepEqual(working.routines, snapshot.routines);
  assert.deepEqual(original, snapshot);

  const discarded = discardWorkoutSession(working);
  assert.equal(discarded.activeSession, null);
  assert.deepEqual(discarded.routines, snapshot.routines);
  assert.deepEqual(discarded.history, snapshot.history);
  assert.deepEqual(discarded.readiness, snapshot.readiness);
  assert.equal(discarded.settings.selectedRoutineId, "routine-a");
});

test("guardar conserva solo el resultado de sesión y sugiere la rutina siguiente", () => {
  let state = createDefaultState();
  state = createWorkoutSession(state, "routine-a", {
    now: "2026-08-08T08:00:00.000Z",
    idFactory: idFactory()
  });
  state.activeSession.exercises[0].sets[0].weight = "40";
  state.activeSession.exercises[0].sets[0].done = true;
  state = completeWorkoutSession(state, { completedAt: "2026-08-08T08:45:00.000Z" });

  assert.equal(state.activeSession, null);
  assert.equal(state.history.length, 1);
  assert.equal(state.history[0].durationSeconds, 2700);
  assert.equal(state.routines[0].exercises[0].defaultWeight, "");
  assert.equal(getSuggestedRoutineId(state), "routine-b");
  assert.equal(state.settings.selectedRoutineId, "routine-b");
});

test("la sesión siguiente recupera pesos de la última sesión equivalente", () => {
  let state = createDefaultState();
  state = createWorkoutSession(state, "routine-a", { idFactory: idFactory() });
  state.activeSession.exercises[0].sets[0].weight = "42.5";
  state.activeSession.exercises[0].sets[0].done = true;
  state = completeWorkoutSession(state);
  state = createWorkoutSession(state, "routine-a", { idFactory: idFactory() });

  const firstSet = state.activeSession.exercises[0].sets[0];
  assert.equal(firstSet.previousWeight, "42.5");
  assert.equal(firstSet.weight, "42.5");
  assert.equal(firstSet.done, false);
});

test("solo las series completadas producen récords y puntos de progreso", () => {
  let state = createDefaultState();
  state.routines[0].exercises.push({ id: "a-plank", name: "Plancha de prueba", setCount: 2, measure: "seconds", targetMin: 60, targetMax: 60 });
  state = createWorkoutSession(state, "routine-a", { idFactory: idFactory() });
  // sets[0] es la serie de aproximación: se deja sin marcar a propósito.
  const row = state.activeSession.exercises[0];
  row.sets[1].weight = "45";
  row.sets[1].done = true;
  row.sets[2].weight = "100";
  row.sets[2].done = false;
  const plank = state.activeSession.exercises.find((exercise) => exercise.templateExerciseId === "a-plank");
  plank.sets[0].done = true;
  state = completeWorkoutSession(state);

  const records = getPersonalRecords(state.history);
  assert.equal(records.get("a-row").value, 45);
  assert.equal(records.get("a-plank").value, 60);
  assert.equal(records.get("a-plank").measure, "seconds");
  assert.deepEqual(getExerciseProgress(state.history, "a-row").map((point) => point.value), [45]);
});

test("readiness exige dos métricas y aplica las correcciones locales", () => {
  const insufficient = normalizeReadinessPayload({
    date: todayKey(),
    objectiveScore: 88,
    availableMetrics: 1,
    factors: ["Solo sueño"]
  });
  assert.equal(insufficient.score, null);
  assert.equal(insufficient.band, "unknown");

  let readiness = normalizeReadinessPayload({
    date: todayKey(),
    objectiveScore: 72,
    availableMetrics: 3,
    factors: ["HRV estable", "Pulso estable", "Sueño 7 h"]
  });
  assert.equal(readiness.score, 72);
  assert.equal(readiness.band, "green");

  readiness = updateReadinessCheckin(readiness, "energy", "low");
  readiness = updateReadinessCheckin(readiness, "soreness", "high");
  assert.equal(readiness.score, 59);
  assert.equal(readiness.band, "amber");
});

test("migra V2 a V3 conservando rutinas, historial y ajustes", () => {
  const v2 = {
    schemaVersion: 2,
    routines: [{
      id: "custom",
      name: "Mi rutina",
      exercises: [{ id: "press", name: "Press banca", setCount: 3, target: 8, measure: "reps", defaultWeight: "40" }]
    }],
    activeSession: null,
    history: [{
      id: "s1",
      routineId: "custom",
      routineName: "Mi rutina",
      completedAt: "2026-08-01T10:00:00.000Z",
      exercises: [{
        templateExerciseId: "press",
        name: "Press banca",
        measure: "reps",
        sets: [{ target: 8, weight: "40", done: true }]
      }]
    }],
    readiness: { date: "2026-08-01", objectiveScore: 80, availableMetrics: 3 },
    settings: { restSeconds: 120, selectedRoutineId: "custom", shortcutName: "Calcular Readiness" }
  };

  const migrated = normalizeState(v2);

  assert.equal(migrated.schemaVersion, 3);
  assert.equal(migrated.routines[0].name, "Mi rutina");
  assert.equal(migrated.routines[0].exercises[0].style, "volumen");
  assert.equal(migrated.routines[0].exercises[0].targetMin, 8);
  assert.equal(migrated.routines[0].exercises[0].targetMax, 10);
  assert.equal(migrated.routines[0].exercises[0].defaultWeight, "40");
  assert.equal(migrated.history.length, 1);
  assert.equal(migrated.settings.restSeconds, 120);
  assert.equal(migrated.settings.selectedRoutineId, "custom");
  assert.equal(migrated.settings.shortcutName, undefined);
  // La capa de readiness no se hereda encendida: se activa a propósito.
  assert.equal(migrated.settings.readinessEnabled, false);
  assert.deepEqual(migrated.healthDays, []);
});

test("el historial migrado no inventa repeticiones", () => {
  const v2 = {
    schemaVersion: 2,
    routines: [{
      id: "r",
      name: "R",
      exercises: [{ id: "press", name: "Press", setCount: 1, target: 8, measure: "reps" }]
    }],
    history: [{
      id: "s1",
      routineId: "r",
      routineName: "R",
      completedAt: "2026-08-01T10:00:00.000Z",
      exercises: [{ templateExerciseId: "press", name: "Press", measure: "reps", sets: [{ target: 8, weight: "40", done: true }] }]
    }],
    settings: { restSeconds: 90, selectedRoutineId: "r" }
  };

  const migrated = normalizeState(v2);
  assert.equal(migrated.history[0].exercises[0].sets[0].reps, null);
});

// ─── Entrada sintética de principio a fin, con "recarga" simulada ─────────────

test("una sesión completa con datos sintéticos sobrevive a guardar y recargar", () => {
  // Simula exactamente lo que hace la app: serializar a JSON (localStorage) y
  // volver a leerlo con normalizeState, como ocurriría al recargar la página.
  const reload = (value) => normalizeState(JSON.parse(JSON.stringify(value)));

  let state = reload(createDefaultState());
  state = createWorkoutSession(state, "routine-a");

  const remo = state.activeSession.exercises[0]; // TRICON
  remo.sets[0].weight = "20"; remo.sets[0].reps = 8; remo.sets[0].done = true; // aproximación
  remo.sets[1].weight = "40"; remo.sets[1].reps = 9; remo.sets[1].done = true;
  remo.sets[2].weight = "40"; remo.sets[2].reps = 9; remo.sets[2].done = true;
  state = setExerciseEffort(state, remo.id, "margin");

  const hipThrust = state.activeSession.exercises[1]; // volumen
  hipThrust.sets.forEach((set) => { set.reps = set.targetMax; set.weight = "50"; set.done = true; });

  const pressMaquina = state.activeSession.exercises[2];
  state = toggleExerciseSkipped(state, pressMaquina.id);

  state = completeWorkoutSession(state);
  state = reload(state); // "recarga": todo debe sobrevivir tal cual

  const saved = state.history[0];
  assert.equal(saved.exercises[0].sets[0].role, "warmup");
  assert.equal(saved.exercises[0].sets[1].role, "work");
  assert.equal(saved.exercises[0].effort, "margin");
  assert.equal(saved.exercises[2].skipped, true);
  assert.equal(saved.exercises[2].sets.every((set) => !set.done), true);

  // La sesión activa en curso también sobrevive a una recarga.
  state = createWorkoutSession(state, "routine-b");
  state = reload(state);
  assert.equal(state.activeSession.routineId, "routine-b");
});

test("aceptar una subida persiste tras recargar y no se repite sola", () => {
  const reload = (value) => normalizeState(JSON.parse(JSON.stringify(value)));
  let state = reload(createDefaultState());
  state.settings.startingLoadsRecalibrated = true;

  for (let i = 0; i < 4; i += 1) {
    state = createWorkoutSession(state, "routine-a");
    const remo = state.activeSession.exercises[0];
    remo.sets.forEach((set, index) => {
      set.weight = index === 0 ? "26" : "40";
      set.reps = index === 0 ? 8 : 9;
      set.done = true;
    });
    state = setExerciseEffort(state, remo.id, "margin");
    state = completeWorkoutSession(state);
    state = reload(state);
  }

  state = createWorkoutSession(state, "routine-a");
  const remo = state.activeSession.exercises[0];
  assert.equal(remo.progression.action, "increase");
  // Sin aceptar, el peso sigue en 40: no se preselecciona la subida.
  assert.equal(remo.sets[1].weight, "40");

  state = acceptSuggestedIncrease(state, remo.id);
  state = reload(state);
  const afterReload = state.activeSession.exercises.find((item) => item.templateExerciseId === remo.templateExerciseId);
  assert.equal(afterReload.sets[1].weight, "41");
});
