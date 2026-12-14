import test from "node:test";
import assert from "node:assert/strict";

import {
  acceptSecondSetAdjustment,
  acceptSuggestedIncrease,
  completeWorkoutSession,
  createDefaultState,
  createWorkoutSession,
  defaultIncrement,
  defaultStyle,
  getExerciseProgression,
  getSessionTotals,
  getSessionVolume,
  getWeeklyVolume,
  normalizeState,
  setExerciseEffort,
  resumeExerciseProgression,
  toggleExtraWarmup,
  toggleExerciseSkipped
} from "../domain.js";

/** Ejercicio de volumen: 10-12 repeticiones y luego peso. */
function template(overrides = {}) {
  return {
    id: "press",
    name: "Press máquina",
    setCount: 3,
    style: "volumen",
    targetMin: 10,
    targetMax: 12,
    measure: "reps",
    increment: 1,
    defaultWeight: "40",
    ...overrides
  };
}

/** Ejercicio TRICON: nueve repeticiones fijas, sin rango. */
function tricon(overrides = {}) {
  return template({ id: "remo", name: "Remo", style: "tricon", targetMin: 9, targetMax: 9, ...overrides });
}

/**
 * Sesión de volumen con aproximación (serie 0) y dos series de trabajo
 * completas al mismo peso. `effort` es el juicio explícito del usuario sobre
 * las series de trabajo; sin él, nunca se da por hecho que hubo margen.
 */
function session(date, reps, weight = "40", exerciseId = "press", { effort = null, warmupDone = true } = {}) {
  return {
    id: `s-${date}`,
    routineId: "r",
    routineName: "R",
    completedAt: `${date}T10:00:00.000Z`,
    exercises: [{
      templateExerciseId: exerciseId,
      name: "Press máquina",
      measure: "reps",
      effort,
      sets: [
        { targetMin: 10, targetMax: 12, target: 12, role: "warmup", weight: "0", reps: 8, done: warmupDone },
        { targetMin: 10, targetMax: 12, target: 12, role: "work", weight, reps, done: true },
        { targetMin: 10, targetMax: 12, target: 12, role: "work", weight, reps, done: true }
      ]
    }]
  };
}

/** Variante con la penúltima serie (la "segunda") a un peso distinto. */
function sessionPyramid(date, { second, top, reps = 12, effort = null, exerciseId = "press" } = {}) {
  return {
    id: `p-${date}`,
    routineId: "r",
    routineName: "R",
    completedAt: `${date}T10:00:00.000Z`,
    exercises: [{
      templateExerciseId: exerciseId,
      name: "Press máquina",
      measure: "reps",
      effort,
      sets: [
        { targetMin: 8, targetMax: 8, target: 8, role: "warmup", weight: "0", reps: 8, done: true },
        { targetMin: 10, targetMax: 12, target: 12, role: "work", weight: second, reps, done: true },
        { targetMin: 10, targetMax: 12, target: 12, role: "work", weight: top, reps, done: true }
      ]
    }]
  };
}

/** Sesión TRICON: aproximación más dos series de trabajo a nueve repeticiones fijas. */
function sessionTricon(date, reps, weight = "40", { effort = null, exerciseId = "remo" } = {}) {
  return {
    id: `t-${date}`,
    routineId: "r",
    routineName: "R",
    completedAt: `${date}T10:00:00.000Z`,
    exercises: [{
      templateExerciseId: exerciseId,
      name: "Remo",
      measure: "reps",
      effort,
      sets: [
        { targetMin: 9, targetMax: 9, target: 9, role: "warmup", weight: "0", reps: 8, done: true },
        { targetMin: 9, targetMax: 9, target: 9, role: "work", weight, reps, done: true },
        { targetMin: 9, targetMax: 9, target: 9, role: "work", weight, reps, done: true }
      ]
    }]
  };
}

test("Leg Press de B se corrige a TRICON sin cambiar el historial ni la rutina C", () => {
  const state = createDefaultState();
  const routine = state.routines.find((item) => item.id === "routine-b");
  delete routine.legPressTriconUpdated;
  routine.exercises[0] = template({ id: "leg-press", name: "Leg Press", increment: 1.25 });
  state.history = [session("2026-08-01", 12, "40", "leg-press", { effort: "margin" })];
  const originalHistory = normalizeState({ ...state, routines: [] }).history;
  state.history = originalHistory;
  const updated = normalizeState(state);
  const exercise = updated.routines.find((item) => item.id === "routine-b").exercises[0];
  assert.equal(exercise.style, "tricon");
  assert.equal(exercise.targetMin, 9);
  assert.equal(exercise.targetMax, 9);
  assert.equal(exercise.increment, 1);
  assert.deepEqual(updated.history, originalHistory);
  assert.equal(updated.routines.find((item) => item.id === "routine-c").exercises[0].style, "volumen");
  const history = [1, 8, 15, 22].map((day) =>
    sessionTricon(`2026-08-${String(day).padStart(2, "0")}`, 9, "40", { effort: "margin", exerciseId: "leg-press" })
  );
  assert.equal(getExerciseProgression(history.slice(0, 2), exercise).action, "hold");
  assert.equal(getExerciseProgression(history, exercise).suggestedWeight, "41");
  assert.equal(getExerciseProgression(history, exercise).suggestedReps, 9);
  exercise.style = "volumen";
  exercise.targetMin = 10;
  exercise.targetMax = 12;
  assert.equal(normalizeState(updated).routines.find((item) => item.id === "routine-b").exercises[0].style, "volumen");
});

test("las nuevas cargas son enteras y no superan el límite del 5 %", () => {
  for (const weight of ["10", "19", "20", "25", "40.25"]) {
    const history = [1, 8, 15].map((day) =>
      session(`2026-08-${String(day).padStart(2, "0")}`, 12, weight, "press", { effort: "margin" })
    );
    const result = getExerciseProgression(history, template({ increment: 2.5 }));
    assert.ok(Number(result.suggestedWeight) <= Number(weight) * 1.05);
    if (result.action === "increase") assert.ok(Number.isInteger(Number(result.suggestedWeight)));
    if (Number(weight) < 20) assert.equal(result.action, "hold");
  }
  const below = [session("2026-08-01", 7, "42.5"), session("2026-08-08", 7, "42.5")];
  assert.equal(getExerciseProgression(below, template()).suggestedWeight, "38");
});

test("completar el tope del rango una vez, sin margen registrado, no sube el peso", () => {
  const progression = getExerciseProgression([session("2026-08-01", 12)], template());

  assert.equal(progression.action, "hold");
  // Al tope, pero sin margen confirmado: no se da por hecho.
  assert.equal(progression.reason, "falta-margen");
  assert.equal(progression.sessionsAtTop, 1);
  assert.equal(progression.marginStreak, 0);
  assert.equal(progression.suggestedWeight, "40");
});

test("tres sesiones seguidas al tope, con margen y la misma carga, suben el peso", () => {
  const history = [1, 8, 15].map((day) =>
    session(`2026-08-${String(day).padStart(2, "0")}`, 12, "40", "press", { effort: "margin" })
  );
  const progression = getExerciseProgression(history, template());

  assert.equal(progression.action, "increase");
  assert.equal(progression.reason, "rango-completado");
  assert.equal(progression.marginStreak, 3);
  assert.equal(progression.suggestedWeight, "41");
  assert.equal(progression.suggestedReps, 10);
});

test("si no se registra margen, aunque se repita el tope, no se da por hecho", () => {
  const history = [1, 8, 15].map((day) => session(`2026-08-${String(day).padStart(2, "0")}`, 12, "40"));
  const progression = getExerciseProgression(history, template());

  assert.equal(progression.action, "hold");
  assert.equal(progression.marginStreak, 0);
});

test("la falta de margen en una sola sesión reinicia la racha", () => {
  const history = [
    session("2026-08-01", 12, "40", "press", { effort: "margin" }),
    session("2026-08-08", 12, "40", "press", { effort: "margin" }),
    session("2026-08-15", 12, "40") // sin margen registrado
  ];
  const progression = getExerciseProgression(history, template());

  assert.equal(progression.action, "hold");
  assert.equal(progression.marginStreak, 0);
});

test("una carga distinta entre sesiones corta la racha aunque haya margen", () => {
  const history = [
    session("2026-08-01", 12, "40", "press", { effort: "margin" }),
    session("2026-08-08", 12, "41", "press", { effort: "margin" }), // carga cambiada
    session("2026-08-15", 12, "41", "press", { effort: "margin" })
  ];
  const progression = getExerciseProgression(history, template());

  assert.equal(progression.marginStreak, 2);
  assert.equal(progression.action, "hold");
});

test("una sesión parcial no cuenta para la racha de margen", () => {
  const partial = session("2026-08-08", 12, "40", "press", { effort: "margin" });
  partial.exercises[0].sets[2].done = false; // una serie de trabajo sin completar
  const history = [
    session("2026-08-01", 12, "40", "press", { effort: "margin" }),
    partial,
    session("2026-08-15", 12, "40", "press", { effort: "margin" })
  ];
  const progression = getExerciseProgression(history, template());

  // La racha se cuenta desde el final: la última sesión es válida, pero la
  // parcial justo antes la corta.
  assert.equal(progression.marginStreak, 1);
});

test("una pausa larga entre sesiones reinicia la racha", () => {
  const history = [
    session("2026-05-01", 12, "40", "press", { effort: "margin" }),
    session("2026-08-01", 12, "40", "press", { effort: "margin" }), // hueco de tres meses
    session("2026-08-08", 12, "40", "press", { effort: "margin" })
  ];
  const progression = getExerciseProgression(history, template());

  assert.equal(progression.marginStreak, 2);
});

test("una sesión floja entre medias reinicia la cuenta de tope (sin relación con el margen)", () => {
  const history = [session("2026-08-01", 12), session("2026-08-08", 11), session("2026-08-15", 12)];
  const progression = getExerciseProgression(history, template());

  assert.equal(progression.action, "hold");
  assert.equal(progression.sessionsAtTop, 1);
});

test("el incremento nunca supera el 5 % de la carga", () => {
  // 2,5 kg sobre 20 kg serían un 12,5 %: se recorta al 5 % (1 kg).
  const history = [1, 8, 15].map((day) =>
    session(`2026-08-${String(day).padStart(2, "0")}`, 12, "20", "press", { effort: "margin" })
  );
  const progression = getExerciseProgression(history, template({ increment: 2.5 }));

  assert.equal(progression.action, "increase");
  assert.equal(progression.suggestedWeight, "21");
});

test("dos sesiones por debajo del mínimo proponen descarga del 10 % sin necesitar margen", () => {
  const history = [session("2026-08-01", 8, "50"), session("2026-08-08", 7, "50")];
  const progression = getExerciseProgression(history, template());

  assert.equal(progression.action, "deload");
  assert.equal(progression.reason, "por-debajo-del-rango");
  assert.equal(progression.suggestedWeight, "45");
  assert.equal(progression.suggestedReps, 10);
});

test("dentro del rango se progresa en repeticiones, no en peso", () => {
  const progression = getExerciseProgression([session("2026-08-01", 10)], template());

  assert.equal(progression.action, "hold");
  assert.equal(progression.reason, "progresando-en-repeticiones");
  assert.equal(progression.suggestedWeight, "40");
  assert.equal(progression.suggestedReps, 11);
});

test("con readiness rojo no se propone subir, pero tampoco se bloquea entrenar", () => {
  const history = [1, 8, 15].map((day) =>
    session(`2026-08-${String(day).padStart(2, "0")}`, 12, "40", "press", { effort: "margin" })
  );
  const progression = getExerciseProgression(history, template(), { readinessBand: "red" });

  assert.equal(progression.action, "hold");
  assert.equal(progression.blockedByReadiness, true);
  assert.equal(progression.suggestedWeight, "40");
});

test("el historial sin repeticiones registradas no dispara subidas", () => {
  // Así queda el historial migrado desde V2: series completadas, reps desconocidas.
  const withoutReps = [session("2026-08-01", null), session("2026-08-08", null)];
  const progression = getExerciseProgression(withoutReps, template());

  assert.equal(progression.action, "hold");
  assert.equal(progression.sessionsAtTop, 0);
});

test("una serie de trabajo sin completar impide contar la sesión como tope", () => {
  const partial = session("2026-08-01", 12);
  partial.exercises[0].sets[2].done = false;
  const progression = getExerciseProgression([partial, session("2026-08-08", 12)], template());

  assert.equal(progression.sessionsAtTop, 1);
  assert.equal(progression.action, "hold");
});

test("la aproximación no completada no impide contar la sesión como tope", () => {
  const warmupSkipped = session("2026-08-01", 12, "40", "press", { warmupDone: false });
  const progression = getExerciseProgression([warmupSkipped, session("2026-08-08", 12)], template());

  assert.equal(progression.sessionsAtTop, 2);
});

test("detecta estancamiento tras tres sesiones idénticas", () => {
  const history = [session("2026-08-01", 11), session("2026-08-08", 11), session("2026-08-15", 11)];

  assert.equal(getExerciseProgression(history, template()).stale, true);
  assert.equal(getExerciseProgression(history.slice(0, 2), template()).stale, false);
});

test("los incrementos de carga por defecto son de un kilo", () => {
  assert.equal(defaultIncrement({ name: "Prensa de piernas", measure: "reps" }), 1);
  assert.equal(defaultIncrement({ name: "Hip thrust", measure: "reps" }), 1);
  assert.equal(defaultIncrement({ name: "Press militar máquina", measure: "reps" }), 1);
  assert.equal(defaultIncrement({ name: "Plancha", measure: "seconds" }), 5);
});

test("los ejercicios por tiempo no adoptan aproximación ni el nuevo criterio de margen", () => {
  const plank = template({ id: "plank", name: "Plancha", style: "volumen", measure: "seconds", targetMin: 60, targetMax: 75, increment: 5 });
  const timed = (date) => ({
    id: `s-${date}`,
    routineId: "r",
    completedAt: `${date}T10:00:00.000Z`,
    exercises: [{
      templateExerciseId: "plank",
      name: "Plancha",
      measure: "seconds",
      sets: [0, 1, 2].map(() => ({ targetMin: 60, targetMax: 75, target: 75, weight: "", reps: 75, done: true }))
    }]
  });

  // Dos sesiones bastan, igual que antes, sin necesidad de registrar margen.
  const progression = getExerciseProgression([timed("2026-08-01"), timed("2026-08-08")], plank);
  assert.equal(progression.action, "increase");
  assert.deepEqual(progression.repRange, { min: 65, max: 80 });
  assert.equal(progression.hasWarmup, false);
  assert.equal(progression.warmupReps, null);
});

test("la progresión es idéntica sin readiness y sin datos de salud", () => {
  const history = [1, 8, 15].map((day) =>
    session(`2026-08-${String(day).padStart(2, "0")}`, 12, "40", "press", { effort: "margin" })
  );
  const sinCapa = getExerciseProgression(history, template(), {});
  const conCapaVerde = getExerciseProgression(history, template(), { readinessBand: "green" });

  assert.deepEqual(sinCapa, conCapaVerde);
  assert.equal(sinCapa.action, "increase");
});

test("una sesión nueva lleva aproximación en la primera serie y el peso actual en las de trabajo", () => {
  let state = createDefaultState();
  state.routines[0].exercises[0].defaultWeight = "30";
  state = createWorkoutSession(state, "routine-a");

  // Remo es TRICON por venir configurado a 9 repeticiones.
  const first = state.activeSession.exercises[0];
  assert.equal(first.progression.style, "tricon");
  assert.equal(first.progression.hasWarmup, true);

  const warmup = first.sets[0];
  assert.equal(warmup.role, "warmup");
  assert.equal(warmup.targetMin, 9);
  assert.equal(warmup.targetMax, 9);
  assert.equal(warmup.reps, 9);
  // Aproximación al 80 % de 30 kg, en kilos enteros.
  assert.equal(warmup.weight, "24");

  const work = first.sets[1];
  assert.equal(work.role, "work");
  assert.equal(work.weight, "30");
  assert.equal(work.reps, 9);
  assert.equal(first.progression.action, "hold");
});

test("no se preselecciona la subida: la serie de trabajo arranca en el peso actual", () => {
  let state = createDefaultState();
  // No es una prueba de la recalibración puntual de punto de partida: se
  // marca como ya aplicada para no interferir (el ejercicio se llama "Remo").
  state.settings.startingLoadsRecalibrated = true;
  state.routines[0].exercises[0].defaultWeight = "40";
  state.history = [1, 8, 15].map((day) =>
    sessionTricon(`2026-08-${String(day).padStart(2, "0")}`, 9, "40", { effort: "margin" })
  );
  // Reemplaza el ejercicio de la rutina por el que tiene historial.
  state.routines[0].exercises[0].id = "remo";
  state = normalizeState(state);
  const progression = getExerciseProgression(state.history, state.routines[0].exercises[0]);
  assert.equal(progression.action, "hold"); // hacen falta 4, no 3

  state.history.push(sessionTricon("2026-08-22", 9, "40", { effort: "margin" }));
  state = createWorkoutSession(state, "routine-a");
  const exercise = state.activeSession.exercises[0];
  assert.equal(exercise.progression.action, "increase");
  assert.equal(exercise.progression.suggestedWeight, "41");
  // La propuesta existe, pero no se aplica sola: el peso sigue en 40.
  assert.equal(exercise.sets[1].weight, "40");
  assert.equal(exercise.sets[2].weight, "40");
});

test("aceptar la subida sugerida actualiza las series de trabajo pendientes", () => {
  let state = createDefaultState();
  state.settings.startingLoadsRecalibrated = true;
  state.routines[0].exercises[0].id = "remo";
  state.history = [1, 8, 15, 22].map((day) =>
    sessionTricon(`2026-08-${String(day).padStart(2, "0")}`, 9, "40", { effort: "margin" })
  );
  state = createWorkoutSession(normalizeState(state), "routine-a");
  const exerciseId = state.activeSession.exercises[0].id;

  state = acceptSuggestedIncrease(state, exerciseId);
  const exercise = state.activeSession.exercises.find((item) => item.id === exerciseId);
  assert.equal(exercise.sets[1].weight, "41");
  assert.equal(exercise.sets[2].weight, "41");
  // La aproximación no se toca.
  assert.equal(exercise.sets[0].role, "warmup");
});

test("el volumen solo cuenta series de trabajo completadas con peso y repeticiones", () => {
  const done = session("2026-08-01", 10, "40");
  done.exercises[0].sets[2].done = false;
  // Una sola serie de trabajo completada (la de aproximación no cuenta).
  assert.equal(getSessionVolume(done), 400);

  const weekly = getWeeklyVolume([done]);
  assert.equal(weekly.length, 1);
  assert.equal(weekly[0].volume, 400);
});

test("guardar una sesión conserva las repeticiones realizadas y el rol de cada serie", () => {
  let state = normalizeState(createDefaultState());
  state = createWorkoutSession(state, "routine-a");
  const row = state.activeSession.exercises[0];
  for (const set of row.sets) {
    set.weight = "45";
    set.reps = 12;
    set.done = true;
  }
  state = completeWorkoutSession(state);

  assert.equal(state.history[0].exercises[0].sets[0].role, "warmup");
  assert.equal(state.history[0].exercises[0].sets[1].role, "work");
  assert.equal(state.history[0].exercises[0].sets[0].reps, 12);
  // Volumen de trabajo: solo las dos series que no son de aproximación.
  assert.equal(getSessionVolume(state.history[0]), 45 * 12 * 2);
});

// ─── Pirámide de volumen: aproximación, segunda al 90-95 %, objetivo ──────────

test("volumen reparte peso por serie: aproximación, segunda y objetivo", () => {
  let state = createDefaultState();
  const exercise = state.routines[0].exercises[1]; // Hip thrust, volumen
  exercise.id = "hip-thrust";
  exercise.defaultWeight = "60";
  state = createWorkoutSession(state, "routine-a");
  const row = state.activeSession.exercises.find((item) => item.templateExerciseId === "hip-thrust");

  assert.equal(row.sets[0].role, "warmup");
  assert.equal(row.sets[0].reps, 10);
  assert.equal(row.sets[0].weight, "45"); // 60 * 0,75 = 45
  assert.equal(row.sets[1].role, "work");
  assert.equal(row.sets[1].weight, "56"); // 60 * 0,925 ≈ 55,5 -> 56
  assert.equal(row.sets[2].role, "work");
  assert.equal(row.sets[2].weight, "60");
  for (const set of row.sets.slice(1)) {
    assert.equal(set.targetMin, 10);
    assert.equal(set.targetMax, 12);
    assert.equal(set.reps, 10);
  }
});

test("en volumen la aproximación sigue en diez y ambas series de trabajo avanzan hasta doce", () => {
  for (const [previous, expected] of [[10, 11], [11, 12], [12, 12]]) {
    let state = createDefaultState();
    const exercise = state.routines[0].exercises[1];
    exercise.id = "hip-thrust";
    exercise.defaultWeight = "60";
    const prior = sessionPyramid("2026-08-01", { second: "56", top: "60", reps: previous, exerciseId: exercise.id });
    prior.exercises[0].name = exercise.name;
    state.history = [prior];
    state = createWorkoutSession(state, "routine-a");
    const row = state.activeSession.exercises.find((item) => item.templateExerciseId === exercise.id);
    assert.deepEqual(row.sets.map((set) => set.reps), [10, expected, expected]);
  }
});

test("la segunda serie recuerda el peso realmente usado la última vez, no solo la fórmula", () => {
  const history = [sessionPyramid("2026-08-01", { second: "50", top: "60", exerciseId: "hip-thrust" })];
  const progression = getExerciseProgression(history, template({ id: "hip-thrust", name: "Hip thrust" }));
  assert.equal(progression.secondWeight, "50");
});

test("tres sesiones con la segunda floja, mismo par de cargas, ofrecen ajustarla sin tocar el objetivo", () => {
  const history = [1, 8, 15].map((day) =>
    sessionPyramid(`2026-08-${String(day).padStart(2, "0")}`, { second: "50", top: "60", effort: "easy", exerciseId: "hip-thrust" })
  );
  const progression = getExerciseProgression(history, template({ id: "hip-thrust", name: "Hip thrust" }));

  assert.equal(progression.offerSecondAdjust, true);
  assert.equal(progression.suggestedSecondWeight, "51");
  // El objetivo no se mueve por este motivo.
  assert.equal(progression.action, "hold");
});

test("aceptar el ajuste de la segunda no cambia el objetivo", () => {
  let state = createDefaultState();
  state.routines[0].exercises[1].id = "hip-thrust";
  state.history = [1, 8, 15].map((day) =>
    sessionPyramid(`2026-08-${String(day).padStart(2, "0")}`, { second: "50", top: "60", effort: "easy", exerciseId: "hip-thrust" })
  );
  state = createWorkoutSession(normalizeState(state), "routine-a");
  const exercise = state.activeSession.exercises.find((item) => item.templateExerciseId === "hip-thrust");

  state = acceptSecondSetAdjustment(state, exercise.id);
  const updated = state.activeSession.exercises.find((item) => item.templateExerciseId === "hip-thrust");
  assert.equal(updated.sets[1].weight, "51");
  assert.equal(updated.sets[2].weight, "60"); // objetivo intacto
});

// ─── Margen y omitir: controles explícitos ────────────────────────────────────

test("el margen y el omitir se registran explícitos y persisten al guardar", () => {
  let state = createDefaultState();
  state = createWorkoutSession(state, "routine-a");
  const exerciseId = state.activeSession.exercises[0].id;

  assert.equal(state.activeSession.exercises[0].effort, null);
  state = setExerciseEffort(state, exerciseId, "margin");
  assert.equal(state.activeSession.exercises.find((item) => item.id === exerciseId).effort, "margin");

  const otherId = state.activeSession.exercises[1].id;
  state = toggleExerciseSkipped(state, otherId);
  assert.equal(state.activeSession.exercises.find((item) => item.id === otherId).skipped, true);

  // Marcar al menos una serie para poder guardar.
  state.activeSession.exercises[0].sets[1].done = true;
  state = completeWorkoutSession(state);
  assert.equal(state.history[0].exercises[0].effort, "margin");
  assert.equal(state.history[0].exercises[1].skipped, true);
});

test("un ejercicio omitido no cuenta en el total de la sesión", () => {
  let state = createDefaultState();
  state = createWorkoutSession(state, "routine-a");
  const totalAntes = getSessionTotals(state.activeSession).total;
  const exerciseId = state.activeSession.exercises[0].id;
  const setsOmitidas = state.activeSession.exercises[0].sets.length;

  state = toggleExerciseSkipped(state, exerciseId);
  const totalDespues = getSessionTotals(state.activeSession).total;
  assert.equal(totalDespues, totalAntes - setsOmitidas);

  state = toggleExerciseSkipped(state, exerciseId);
  assert.equal(getSessionTotals(state.activeSession).total, totalAntes);
});

// ─── TRICON ──────────────────────────────────────────────────────────────────

test("un ejercicio de 9 repeticiones es TRICON por defecto", () => {
  assert.equal(defaultStyle({ measure: "reps", targetMin: 9 }), "tricon");
  assert.equal(defaultStyle({ measure: "reps", targetMin: 10 }), "volumen");
  assert.equal(defaultStyle({ measure: "reps", targetMin: 12 }), "volumen");
  // Por tiempo nunca es TRICON: la plancha progresa en segundos.
  assert.equal(defaultStyle({ measure: "seconds", targetMin: 9 }), "volumen");
});

test("TRICON no tiene rango: el mínimo y el máximo son nueve", () => {
  const [routine] = normalizeState({
    schemaVersion: 2,
    routines: [{ id: "r", name: "R", exercises: [{ id: "remo", name: "Remo", setCount: 3, target: 9, measure: "reps" }] }],
    settings: { restSeconds: 90, selectedRoutineId: "r" }
  }).routines;

  assert.equal(routine.exercises[0].style, "tricon");
  assert.equal(routine.exercises[0].targetMin, 9);
  assert.equal(routine.exercises[0].targetMax, 9);
});

test("TRICON nunca sugiere subir repeticiones", () => {
  const progression = getExerciseProgression([sessionTricon("2026-08-01", 9)], tricon());

  assert.equal(progression.suggestedReps, 9);
  assert.deepEqual(progression.repRange, { min: 9, max: 9 });
});

test("TRICON exige cuatro sesiones seguidas con margen antes de subir peso", () => {
  const tres = [1, 8, 15].map((day) =>
    sessionTricon(`2026-08-${String(day).padStart(2, "0")}`, 9, "40", { effort: "margin" })
  );
  const conTres = getExerciseProgression(tres, tricon());
  assert.equal(conTres.action, "hold");
  assert.equal(conTres.marginStreak, 3);
  assert.equal(conTres.sessionsRemaining, 1);

  const cuatro = [...tres, sessionTricon("2026-08-22", 9, "40", { effort: "margin" })];
  const conCuatro = getExerciseProgression(cuatro, tricon());
  assert.equal(conCuatro.action, "increase");
  assert.equal(conCuatro.reason, "sesiones-completadas");
  assert.equal(conCuatro.suggestedWeight, "41");
  assert.equal(conCuatro.suggestedReps, 9);
});

test("TRICON sin margen registrado no sugiere subir ni con muchas sesiones al tope", () => {
  const history = [1, 8, 15, 22, 29].map((day) => sessionTricon(`2026-08-${String(day).padStart(2, "0")}`, 9, "40"));
  const progression = getExerciseProgression(history, tricon());

  assert.equal(progression.action, "hold");
  assert.equal(progression.marginStreak, 0);
});

test("TRICON progresa más despacio que volumen con el mismo historial", () => {
  const fechas = ["2026-08-01", "2026-08-08", "2026-08-15"];
  const volumenSube = getExerciseProgression(
    fechas.map((d) => session(d, 12, "40", "press", { effort: "margin" })),
    template()
  );
  const triconEspera = getExerciseProgression(
    fechas.map((d) => sessionTricon(d, 9, "40", { effort: "margin" })),
    tricon()
  );

  assert.equal(volumenSube.action, "increase");
  assert.equal(triconEspera.action, "hold");
});

test("no llegar a las nueve en TRICON acaba en descarga, sin necesitar margen", () => {
  const history = [sessionTricon("2026-08-01", 7, "50"), sessionTricon("2026-08-08", 8, "50")];
  const progression = getExerciseProgression(history, tricon());

  assert.equal(progression.action, "deload");
  assert.equal(progression.suggestedWeight, "45");
});

// ─── Farmer Walk: ajenо a todo este cambio ────────────────────────────────────

test("Farmer Walk no adopta aproximación ni ajustes de peso por kilos enteros", () => {
  let state = createDefaultState();
  state = createWorkoutSession(state, "routine-a");
  const farmerWalk = state.activeSession.exercises.find((item) => item.templateExerciseId === "a-farmer-walk");
  assert.ok(farmerWalk);
  assert.equal(farmerWalk.format, "rounds");
  assert.equal(farmerWalk.progression, null);
  assert.equal(farmerWalk.sets.every((set) => set.role === "work"), true);
});

// ─── Recalibración puntual de puntos de partida (una sola vez) ────────────────

/** Historial con una sesión de volumen completa a un peso dado, para fijar el "registro". */
function completedSession(date, weight, exerciseId, name) {
  return {
    id: `h-${date}`,
    routineId: "r",
    routineName: "R",
    completedAt: `${date}T10:00:00.000Z`,
    exercises: [{
      templateExerciseId: exerciseId,
      name,
      measure: "reps",
      effort: null,
      sets: [
        { targetMin: 10, targetMax: 12, target: 12, role: "work", weight, reps: 12, done: true },
        { targetMin: 10, targetMax: 12, target: 12, role: "work", weight, reps: 12, done: true },
        { targetMin: 10, targetMax: 12, target: 12, role: "work", weight, reps: 12, done: true }
      ]
    }]
  };
}

function personalRecordsSnapshot(history) {
  return history.map((entrySession) => entrySession.exercises.map((exercise) => ({
    id: exercise.templateExerciseId,
    weights: exercise.sets.filter((set) => set.done).map((set) => set.weight)
  })));
}

test("recalibra una vez -2 kg en los ejercicios pactados, sin tocar récords ni historial", () => {
  let state = createDefaultState();
  state.routines[0].exercises.push(template({ id: "ext-rodilla", name: "Extensión rodilla" }));
  state.routines[0].exercises.push(template({ id: "press-horiz", name: "Press maquina" }));
  // Remo y Jalón máquina ya existen por defecto en las rutinas A y B.
  state.history = [
    completedSession("2026-08-01", "89", "ext-rodilla", "Extensión rodilla"),
    completedSession("2026-08-01", "61", "press-horiz", "Press maquina"),
    completedSession("2026-08-01", "81", "a-row", "Remo"),
    completedSession("2026-08-01", "82", "b-lat-pulldown", "Jalón máquina")
  ];

  const originalRecords = personalRecordsSnapshot(state.history);
  const updated = normalizeState(state);
  const byId = (id) => updated.routines.flatMap((r) => r.exercises).find((e) => e.id === id);

  assert.equal(byId("ext-rodilla").recalibratedStartWeight, "87");
  assert.equal(byId("press-horiz").recalibratedStartWeight, "59");
  assert.equal(byId("a-row").recalibratedStartWeight, "79");
  assert.equal(byId("b-lat-pulldown").recalibratedStartWeight, "80");

  // El historial y los récords quedan exactamente igual.
  assert.deepEqual(personalRecordsSnapshot(updated.history), originalRecords);
  assert.equal(updated.settings.startingLoadsRecalibrated, true);

  // La sugerencia de la próxima sesión respeta el nuevo suelo.
  assert.equal(getExerciseProgression(updated.history, byId("ext-rodilla")).currentWeight, "87");
});

test("la recalibración no se reaplica una segunda vez", () => {
  let state = createDefaultState();
  state.history = [completedSession("2026-08-01", "81", "a-row", "Remo")];
  const once = normalizeState(state);
  const remo = once.routines[0].exercises.find((e) => e.id === "a-row");
  assert.equal(remo.recalibratedStartWeight, "79");

  // Si el historial cambiara después, no se vuelve a recalcular el suelo.
  const twice = normalizeState({ ...once, history: [completedSession("2026-09-01", "95", "a-row", "Remo"), ...once.history] });
  const remoOtraVez = twice.routines[0].exercises.find((e) => e.id === "a-row");
  assert.equal(remoOtraVez.recalibratedStartWeight, "79");
});

test("el resto de ejercicios no recibe ningún recorte inicial", () => {
  let state = createDefaultState();
  state.history = [completedSession("2026-08-01", "60", "a-hip-thrust", "Hip thrust")];
  const updated = normalizeState(state);
  const hipThrust = updated.routines[0].exercises.find((e) => e.id === "a-hip-thrust");
  assert.equal(hipThrust.recalibratedStartWeight, null);
});

test("sin historial ni peso por defecto, Remo no se recalibra a un peso absurdo", () => {
  // Number("") es 0, no NaN: sin esta guarda, un ejercicio nuevo se
  // recalibraría a partir de una base de 0 kg (y acabaría proponiendo 1 kg).
  const updated = normalizeState(createDefaultState());
  const remo = updated.routines[0].exercises.find((e) => e.id === "a-row");
  assert.equal(remo.recalibratedStartWeight, null);
  assert.equal(remo.startingAdjustmentApplied, true);
  assert.equal(getExerciseProgression([], remo).currentWeight, "");
});

test("Press militar máquina arranca en 52 kg y con la progresión en pausa", () => {
  let state = createDefaultState();
  state.history = [completedSession("2026-08-01", "57", "b-shoulder-press", "Press militar máquina")];
  const updated = normalizeState(state);
  const pressMilitar = updated.routines.find((r) => r.id === "routine-b").exercises
    .find((e) => e.id === "b-shoulder-press");

  assert.equal(pressMilitar.recalibratedStartWeight, "52");
  assert.equal(pressMilitar.progressionPaused, true);

  const progression = getExerciseProgression(updated.history, pressMilitar);
  assert.equal(progression.currentWeight, "52");
  assert.equal(progression.action, "hold");
  assert.equal(progression.reason, "progresion-pausada");
});

test("Press militar en pausa no sugiere subir ni con racha de margen", () => {
  let state = createDefaultState();
  state.history = [completedSession("2026-08-01", "57", "b-shoulder-press", "Press militar máquina")];
  state = normalizeState(state);
  const pressMilitar = state.routines.find((r) => r.id === "routine-b").exercises
    .find((e) => e.id === "b-shoulder-press");

  const margedHistory = [1, 8, 15].map((day) =>
    session(`2026-08-${String(day).padStart(2, "0")}`, 12, "52", "b-shoulder-press", { effort: "margin" })
  );
  const progression = getExerciseProgression(margedHistory, pressMilitar);
  assert.equal(progression.action, "hold");
  assert.equal(progression.reason, "progresion-pausada");
});

test("Leg Press B: una sesión más reciente pero a medias no infla la sugerencia", () => {
  const completa = sessionTricon("2026-08-08", 9, "165", { effort: "margin", exerciseId: "leg-press" });
  const parcial = sessionTricon("2026-08-15", 9, "170", { effort: "margin", exerciseId: "leg-press" });
  parcial.exercises[0].sets[2].done = false; // la última serie de trabajo no se completó

  const progression = getExerciseProgression([completa, parcial], tricon({ id: "leg-press", name: "Leg Press" }));
  assert.equal(progression.currentWeight, "165");
});

test("la media serie es opcional, persiste y no aumenta el volumen de trabajo", () => {
  let state = createDefaultState();
  state.routines[0].exercises[1].defaultWeight = "87";
  state = createWorkoutSession(state, "routine-a");
  const id = state.activeSession.exercises[1].id;
  state = toggleExtraWarmup(state, id);
  state = normalizeState(JSON.parse(JSON.stringify(state)));
  const sets = state.activeSession.exercises[1].sets;
  assert.equal(sets.length, 4);
  assert.deepEqual(sets.map((set) => Number(set.weight)), [65, 68, 80, 87]);
  assert.equal(sets[1].extraWarmup, true);
  assert.equal(sets[1].targetMin, 3);
  assert.equal(toggleExtraWarmup(state, id).activeSession.exercises[1].sets.length, 3);
  sets[1].done = true;
  assert.equal(getSessionVolume(state.activeSession), 0);
});

test("el peso recalibrado deja paso a una sesión nueva completa", () => {
  const exercise = template({ recalibratedStartWeight: "87" });
  const old = session("2026-08-01", 12, "89");
  old.exercises[0].sets.forEach((set) => { set.role = "work"; });
  assert.equal(getExerciseProgression([old], exercise).currentWeight, "87");
  const actual = sessionPyramid("2026-08-08", { second: "81", top: "88" });
  assert.equal(getExerciseProgression([old, actual], exercise).currentWeight, "88");
});

test("reanudar el militar solo afecta a la sesión siguiente", () => {
  let state = normalizeState(createDefaultState());
  state = createWorkoutSession(state, "routine-b");
  const military = state.activeSession.exercises.find((e) => e.templateExerciseId === "b-shoulder-press");
  assert.equal(military.progression.progressionPaused, true);
  state = resumeExerciseProgression(state, military.id);
  const resumed = state.activeSession.exercises.find((e) => e.id === military.id);
  assert.equal(resumed.progressionResumed, true);
  assert.equal(resumed.progression.progressionPaused, true);
  const next = createWorkoutSession(state, "routine-b").activeSession.exercises.find((e) => e.templateExerciseId === "b-shoulder-press");
  assert.equal(next.progression.progressionPaused, false);
  assert.equal(next.progression.action, "hold");
});
