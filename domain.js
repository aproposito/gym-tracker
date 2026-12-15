import { isRoundExercise } from "./rounds.js";
import {
  isWallSit, normalizeWallSitTimer, wallSitHeight,
  WALL_SIT_ROUTINE_ID, WALL_SIT_SERIES, WALL_SIT_WORK_SECONDS
} from "./wall-sit.js";

export const STORAGE_KEY = "gymTracker.v3";
export const LEGACY_STORAGE_KEYS = ["gymTracker.v2", "gymTracker.v1"];
export const SCHEMA_VERSION = 3;

// El ajuste subjetivo se mantiene comparable a la dispersión objetiva del score
// (sd ~9 puntos en el histórico). Antes movía ±25 y decidía por sí solo.
const READINESS_ADJUSTMENTS = {
  energy: { low: -6, normal: 0, high: 3 },
  soreness: { low: 0, medium: -3, high: -7 }
};

export const READINESS_BANDS = { green: 70, amber: 52 };

/**
 * Dos formas de entrenar, dos formas de progresar.
 *
 * TRICON: nueve repeticiones fijas (tres normales, tres isométricas de seis
 * segundos y tres excéntricas lentas). No se progresa en repeticiones porque el
 * formato es el que es; solo sube el peso, y más despacio que en volumen porque
 * el tiempo bajo tensión ya es muy alto.
 *
 * Volumen: se sube de 10 a 12 repeticiones con el mismo peso y solo después
 * aumenta la carga.
 */
export const EXERCISE_STYLES = {
  tricon: { reps: 9, fixedReps: true, sessionsToIncrease: 4 },
  volumen: { repsMin: 10, repsMax: 12, fixedReps: false, sessionsToIncrease: 3 }
};

export const TRICON_REPS = EXERCISE_STYLES.tricon.reps;
export const SESSIONS_AT_TOP_TO_INCREASE = EXERCISE_STYLES.volumen.sessionsToIncrease;
export const SESSIONS_BELOW_TO_DELOAD = 2;
export const MAX_INCREASE_RATIO = 0.05;
export const DELOAD_RATIO = 0.1;
export const STALE_SESSIONS = 3;

/**
 * Serie de aproximación (la primera de cada ejercicio por repeticiones, salvo
 * Farmer Walk y los medidos en segundos): cuenta para el seguimiento de la
 * sesión, pero no para récords, progreso, volumen de trabajo ni como entrada
 * de la progresión de carga.
 */
const WARMUP_BY_STYLE = {
  tricon: { reps: 9, weightRatio: 0.80 },
  volumen: { reps: 10, weightRatio: 0.75 }
};

/** Volumen: penúltima serie de trabajo, dentro de 90-95 % del objetivo. */
export const SECOND_SET_WEIGHT_RATIO = 0.925;

/** Aproximación intermedia opcional (no se añade por defecto). */
export const APPROACH_REPS = 4; // dentro de 3-4 reps
export const APPROACH_WEIGHT_RATIO = 0.775; // dentro de 75-80 %

/** Pruebas seguidas con el mismo par de cargas antes de ofrecer tocar solo la segunda. */
export const SECOND_SET_ADJUST_TRIALS = 3;

/**
 * Sin un umbral pactado explícitamente: un hueco de tres semanas o más entre
 * sesiones del mismo ejercicio se trata como una pausa y reinicia cualquier
 * racha, en vez de asumir que fue solo una semana ajetreada.
 */
export const PAUSE_GAP_DAYS = 21;

/** 52 kg de partida para Press militar máquina, por debajo de su historial. */
export const PRESS_MILITAR_START_KG = 52;

/**
 * Lo medido en segundos no adopta "nueva progresión": conserva el umbral de
 * sesiones de antes de este cambio, independiente del de volumen por
 * repeticiones (que sí ha subido a tres).
 */
export const LEGACY_SECONDS_SESSIONS_TO_INCREASE = 2;

export function createDefaultState() {
  return {
    schemaVersion: SCHEMA_VERSION,
    routines: buildDefaultRoutines(),
    activeSession: null,
    history: [],
    readiness: emptyReadiness(),
    healthDays: [],
    settings: {
      restSeconds: 90,
      selectedRoutineId: "routine-a",
      readinessEnabled: false,
      startingLoadsRecalibrated: false
    }
  };
}

export function normalizeState(value) {
  if (!value || typeof value !== "object") {
    return createDefaultState();
  }

  if (value.schemaVersion !== SCHEMA_VERSION || !value.settings) {
    return migrateState(value);
  }

  const fallback = createDefaultState();
  const routines = Array.isArray(value.routines) && value.routines.length
    ? normalizeRoutines(value.routines)
    : fallback.routines;
  const history = Array.isArray(value.history)
    ? value.history.map(normalizeHistorySession).filter(Boolean)
    : [];
  const settings = {
    ...fallback.settings,
    ...value.settings,
    restSeconds: clampInteger(value.settings?.restSeconds, 10, 600, 90),
    readinessEnabled: Boolean(value.settings?.readinessEnabled)
  };
  delete settings.shortcutName;

  if (!routines.some((routine) => routine.id === settings.selectedRoutineId)) {
    settings.selectedRoutineId = getSuggestedRoutineId({ routines, history });
  }

  const recalibratedRoutines = applyStartingLoadRecalibration(routines, history, settings);
  if (!settings.startingLoadsRecalibrated) settings.startingLoadsRecalibrated = true;

  return {
    schemaVersion: SCHEMA_VERSION,
    routines: recalibratedRoutines,
    activeSession: value.activeSession ? normalizeActiveSession(value.activeSession, settings.restSeconds) : null,
    history,
    readiness: normalizeStoredReadiness(value.readiness),
    healthDays: normalizeHealthDays(value.healthDays),
    settings
  };
}

export function migrateState(value) {
  if (value.schemaVersion === 2 && value.settings) {
    return migrateV2ToV3(value);
  }
  return migrateLegacyState(value);
}

// V2 -> V3: los ejercicios ganan rango de repeticiones y la capa de readiness
// pasa a estar apagada. Rutinas, historial y ajustes se conservan intactos.
export function migrateV2ToV3(previous) {
  const routines = Array.isArray(previous.routines) ? previous.routines : [];
  const history = (Array.isArray(previous.history) ? previous.history : [])
    .map(normalizeHistorySession)
    .filter(Boolean);
  const fallback = createDefaultState();
  const settings = {
    restSeconds: clampInteger(previous.settings?.restSeconds, 10, 600, 90),
    selectedRoutineId: previous.settings?.selectedRoutineId || "",
    // La capa de readiness arranca apagada aunque antes hubiera un score guardado:
    // se activa a propósito, nunca por herencia.
    readinessEnabled: false
  };

  const finalRoutines = routines.length ? normalizeRoutines(routines) : fallback.routines;
  if (!finalRoutines.some((routine) => routine.id === settings.selectedRoutineId)) {
    settings.selectedRoutineId = getSuggestedRoutineId({ routines: finalRoutines, history });
  }

  settings.startingLoadsRecalibrated = false;
  const recalibratedRoutines = applyStartingLoadRecalibration(finalRoutines, history, settings);
  settings.startingLoadsRecalibrated = true;

  return {
    schemaVersion: SCHEMA_VERSION,
    routines: recalibratedRoutines,
    activeSession: previous.activeSession
      ? normalizeActiveSession(previous.activeSession, settings.restSeconds)
      : null,
    history,
    readiness: normalizeStoredReadiness(previous.readiness),
    healthDays: [],
    settings
  };
}

export function migrateLegacyState(legacy) {
  const fallback = createDefaultState();
  const sourceRoutines = Array.isArray(legacy.routines) && legacy.routines.length
    ? legacy.routines
    : Array.isArray(legacy.exercises)
      ? [{ id: "routine-a", name: "Rutina A", exercises: legacy.exercises }]
      : fallback.routines;
  const routines = normalizeRoutines(sourceRoutines);
  const history = Array.isArray(legacy.history)
    ? legacy.history.map(normalizeHistorySession).filter(Boolean)
    : [];
  const selectedRoutineId = routines.some((routine) => routine.id === legacy.activeRoutineId)
    ? legacy.activeRoutineId
    : routines[0]?.id;
  const settings = {
    restSeconds: clampInteger(legacy.restSeconds, 10, 600, 90),
    selectedRoutineId,
    readinessEnabled: false,
    startingLoadsRecalibrated: false
  };
  const activeLegacyRoutine = sourceRoutines.find((routine) => routine.id === selectedRoutineId);
  const hasProgress = activeLegacyRoutine?.exercises?.some((exercise) =>
    Array.isArray(exercise.sets) && exercise.sets.some((set) => Boolean(set.done))
  );
  const recalibratedRoutines = applyStartingLoadRecalibration(routines, history, settings);
  settings.startingLoadsRecalibrated = true;

  return {
    schemaVersion: SCHEMA_VERSION,
    routines: recalibratedRoutines,
    activeSession: hasProgress
      ? legacyRoutineToSession(activeLegacyRoutine, settings.restSeconds)
      : null,
    history,
    readiness: emptyReadiness(),
    healthDays: [],
    settings
  };
}

export function createWorkoutSession(state, routineId, options = {}) {
  const routine = state.routines.find((item) => item.id === routineId);
  if (!routine) {
    throw new Error("No se encuentra la rutina seleccionada.");
  }

  const now = options.now || new Date().toISOString();
  const idFactory = options.idFactory || createId;
  const previousSession = getLastRoutineSession(state.history, routine.id);
  const readinessBand = state.settings?.readinessEnabled ? readinessBandForToday(state.readiness) : null;

  const exercises = routine.exercises.map((exercise) => {
    if (isWallSit(exercise)) return createWallSitExercise(exercise, idFactory());
    const previousExercise = findSessionExercise(previousSession, exercise);
    const progression = getExerciseProgression(state.history, exercise, { readinessBand });
    const setPlan = isRoundExercise(exercise) ? null : buildSetPlan(exercise, progression);

    return {
      id: idFactory(),
      templateExerciseId: exercise.id,
      name: exercise.name,
      measure: exercise.measure,
      ...(isRoundExercise(exercise) ? { format: "rounds", roundTimer: null } : {}),
      progression: isRoundExercise(exercise) ? null : progression,
      effort: null,
      skipped: false,
      sets: Array.from({ length: exercise.setCount }, (_, setIndex) => {
        const previousSet = isRoundExercise(exercise)
          ? previousExercise?.sets?.filter((set) => set.done)[setIndex]
          : previousExercise?.sets?.filter((set) => !set.extraWarmup)[setIndex];
        const previousWeight = cleanWeight(previousSet?.weight);
        const previousReps = toPositiveInteger(previousSet?.reps);
        const plan = setPlan?.[setIndex];
        return {
          targetMin: plan?.role === "warmup" ? plan.reps : exercise.targetMin,
          targetMax: plan?.role === "warmup" ? plan.reps : exercise.targetMax,
          target: plan?.role === "warmup" ? plan.reps : exercise.targetMax,
          role: plan?.role || "work",
          weight: isRoundExercise(exercise)
            ? previousWeight || cleanWeight(exercise.defaultWeight)
            : exercise.measure === "reps"
            ? plan?.weight || previousWeight || cleanWeight(exercise.defaultWeight)
            : "",
          previousWeight,
          previousReps,
          reps: isRoundExercise(exercise) ? null : (plan?.reps ?? progression.suggestedReps),
          done: false,
          completedAt: null
        };
      })
    };
  });

  return {
    ...cloneData(state),
    activeSession: {
      id: idFactory(),
      routineId: routine.id,
      routineName: routine.name,
      startedAt: now,
      ...(routineId === WALL_SIT_ROUTINE_ID ? { wallSitHeightCm: null } : {}),
      readiness: state.settings?.readinessEnabled ? readinessSnapshot(state.readiness) : null,
      exercises,
      restTimer: {
        duration: state.settings.restSeconds,
        remaining: state.settings.restSeconds,
        running: false,
        endsAt: null
      }
    }
  };
}

function createWallSitExercise(template, id) {
  return {
    id,
    templateExerciseId: template.id,
    name: template.name,
    format: "wall-sit",
    measure: "seconds",
    progression: null,
    effort: null,
    skipped: false,
    wallSitTimer: null,
    sets: Array.from({ length: WALL_SIT_SERIES }, () => ({
      target: WALL_SIT_WORK_SECONDS,
      targetMin: WALL_SIT_WORK_SECONDS,
      targetMax: WALL_SIT_WORK_SECONDS,
      role: "work",
      weight: "",
      previousWeight: "",
      previousReps: null,
      reps: null,
      done: false,
      completedAt: null
    }))
  };
}

export function completeWorkoutSession(state, options = {}) {
  if (!state.activeSession) {
    throw new Error("No hay un entrenamiento activo.");
  }

  const completedAt = options.completedAt || new Date().toISOString();
  const idFactory = options.idFactory || createId;
  const session = cloneData(state.activeSession);
  const startedTime = Date.parse(session.startedAt);
  const completedTime = Date.parse(completedAt);

  session.id ||= idFactory();
  session.completedAt = completedAt;
  session.durationSeconds = Number.isFinite(startedTime) && Number.isFinite(completedTime)
    ? Math.max(0, Math.round((completedTime - startedTime) / 1000))
    : 0;
  delete session.restTimer;
  session.exercises.forEach((exercise) => {
    delete exercise.roundTimer;
    delete exercise.wallSitTimer;
  });

  const nextState = {
    ...cloneData(state),
    activeSession: null,
    history: [...state.history, session]
  };
  nextState.settings.selectedRoutineId = getSuggestedRoutineId(nextState);
  return nextState;
}

export function discardWorkoutSession(state) {
  return {
    ...cloneData(state),
    activeSession: null
  };
}

/** Percepción explícita de las series de trabajo. Nunca se infiere. */
export function setExerciseEffort(state, exerciseId, effort) {
  const next = cloneData(state);
  const exercise = next.activeSession?.exercises.find((item) => item.id === exerciseId);
  if (!exercise) return state;
  exercise.effort = effort === "margin" || effort === "easy" ? effort : null;
  return next;
}

/** Omitir hoy un ejercicio: sus series, sin marcar, no cuentan ni como fallo ni como progresión. */
export function toggleExerciseSkipped(state, exerciseId) {
  const next = cloneData(state);
  const exercise = next.activeSession?.exercises.find((item) => item.id === exerciseId);
  if (!exercise) return state;
  exercise.skipped = !exercise.skipped;
  return next;
}

/** Inserta o quita la aproximación breve opcional sin tocar las series de trabajo. */
export function toggleExtraWarmup(state, exerciseId) {
  const next = cloneData(state);
  const exercise = next.activeSession?.exercises.find((item) => item.id === exerciseId);
  const base = exercise?.progression;
  if (!base?.hasWarmup || base.style !== "volumen" || workSets(exercise).length < 2 || exercise.skipped) return state;
  const index = exercise.sets.findIndex((set) => set.extraWarmup);
  if (index >= 0) {
    if (exercise.sets[index].done) return state;
    exercise.sets.splice(index, 1);
    return next;
  }
  if (workSets(exercise).some((set) => set.done)) return state;
  const top = Number(workSets(exercise).at(-1)?.weight);
  exercise.sets.splice(1, 0, {
    role: "warmup", extraWarmup: true, weight: top > 0 ? roundToLoadableWeight(top * 0.78) : "",
    targetMin: 3, targetMax: 4, target: 4, reps: 4, previousWeight: "", previousReps: null,
    done: false, completedAt: null
  });
  return next;
}

/** Reanuda desde la próxima sesión; la sesión actual sigue marcada como pausada. */
export function resumeExerciseProgression(state, exerciseId) {
  const next = cloneData(state);
  const active = next.activeSession;
  const exercise = active?.exercises.find((item) => item.id === exerciseId);
  const template = next.routines.find((routine) => routine.id === active?.routineId)?.exercises
    .find((item) => item.id === exercise?.templateExerciseId);
  if (!template?.progressionPaused) return state;
  template.progressionPaused = false;
  exercise.progressionResumed = true;
  return next;
}

/**
 * Aplica a mano la subida sugerida a las series de trabajo pendientes. Nunca
 * ocurre sola: hace falta este paso explícito aunque la racha ya la proponga.
 */
export function acceptSuggestedIncrease(state, exerciseId) {
  const next = cloneData(state);
  const exercise = next.activeSession?.exercises.find((item) => item.id === exerciseId);
  const progression = exercise?.progression;
  if (!exercise || !progression || progression.action !== "increase") return state;
  const topWeight = progression.suggestedWeight;
  const secondWeight = progression.suggestedSecondWeight ?? progression.secondWeight;
  const secondIndex = exercise.sets.length - 2;
  exercise.sets.forEach((set, index) => {
    if (isWarmupSet(set) || set.done) return;
    set.weight = secondWeight != null && index === secondIndex ? secondWeight : topWeight;
  });
  return next;
}

/** Ajuste de 1 kg solo en la penúltima serie de trabajo, sin tocar el objetivo. */
export function acceptSecondSetAdjustment(state, exerciseId) {
  const next = cloneData(state);
  const exercise = next.activeSession?.exercises.find((item) => item.id === exerciseId);
  const progression = exercise?.progression;
  if (!exercise || !progression?.offerSecondAdjust) return state;
  const target = exercise.sets[exercise.sets.length - 2];
  if (target && !target.done) target.weight = progression.suggestedSecondWeight;
  return next;
}

// ─── Progresión ──────────────────────────────────────────────────────────────

export function defaultIncrement(exercise) {
  if (exercise?.measure === "seconds") return 5;
  return 1;
}

export function getSessionVolume(session) {
  let volume = 0;
  for (const exercise of session?.exercises || []) {
    if (exercise.measure === "seconds") continue;
    for (const set of exercise.sets || []) {
      // La serie de aproximación cuenta para el seguimiento de la sesión,
      // pero no como volumen de trabajo.
      if (!set.done || isWarmupSet(set)) continue;
      const weight = Number(set.weight);
      const reps = toPositiveInteger(set.reps);
      if (Number.isFinite(weight) && weight > 0 && reps) volume += weight * reps;
    }
  }
  return Math.round(volume);
}

/**
 * Decide qué hacer con la carga del próximo ejercicio a partir del historial.
 * Devuelve datos, no texto de interfaz: la app decide cómo redactarlo.
 */
export function getExerciseProgression(history, exercise, options = {}) {
  const template = normalizeTemplateExercise(exercise);
  const key = template.id;
  const style = template.style;
  const sessionsToIncrease = EXERCISE_STYLES[style].sessionsToIncrease;
  const sessions = sessionsForExercise(history, template);
  const measure = template.measure;
  // Aproximación: solo en ejercicios por repeticiones con al menos dos series.
  // Farmer Walk no llega aquí (se resuelve aparte, por rondas) y lo medido en
  // segundos queda fuera a propósito, con el protocolo de siempre.
  const hasWarmup = measure === "reps" && template.setCount >= 2;
  const latest = [...sessions].reverse().find((entry) => !entry.exercise.skipped && workSets(entry.exercise).some((set) => set.done)) || null;
  // La última sesión completa de verdad manda sobre un intento más reciente
  // pero a medias: una serie suelta a más peso no debe inflar la sugerencia.
  const lastFullSession = [...sessions].reverse().find((entry) => sessionIsFullyComplete(entry)) || null;
  const weightSource = lastFullSession || latest;
  const latestWeight = weightSource ? cleanWeight(heaviestCompletedWeight(weightSource)) : "";
  let currentWeight = latestWeight || cleanWeight(template.defaultWeight);

  // Recalibración puntual de punto de partida (una sola vez, ver
  // applyStartingLoadRecalibration): solo mientras el historial sea legado
  // (sin ninguna serie de aproximación etiquetada). En cuanto existe una
  // sesión ya con el protocolo nuevo, manda su carga -incluida una subida ya
  // aceptada-, sin volver nunca más al punto de partida.
  const hasNewProtocolHistory = sessions.some((entry) => !entry.exercise.skipped && sessionIsFullyComplete(entry) && entry.exercise.sets.some(isWarmupSet));
  if (measure === "reps" && template.recalibratedStartWeight != null && !hasNewProtocolHistory) {
    const recalibrated = Number(template.recalibratedStartWeight);
    const current = Number(currentWeight);
    if (Number.isFinite(recalibrated) && (!Number.isFinite(current) || recalibrated < current)) {
      currentWeight = String(recalibrated);
    }
  }

  const base = {
    exerciseKey: key,
    style,
    sessionsToIncrease,
    repRange: { min: template.targetMin, max: template.targetMax },
    measure,
    currentWeight,
    suggestedWeight: currentWeight,
    prefillWeight: currentWeight,
    suggestedReps: template.targetMin,
    action: "hold",
    reason: "sin-historial",
    sessionsAtTop: 0,
    sessionsBelowMin: 0,
    stale: false,
    blockedByReadiness: false,
    hasWarmup,
    warmupReps: hasWarmup ? WARMUP_BY_STYLE[style].reps : null,
    // Sin peso de referencia todavía (primera vez, sin historial ni peso por
    // defecto) se deja en blanco para que la cadena de reserva habitual
    // (peso anterior en ese hueco, o el de la plantilla) decida, en vez de
    // proponer una aproximación a "0 kg".
    warmupWeight: hasWarmup && Number(currentWeight) > 0
      ? roundToLoadableWeight(Number(currentWeight) * WARMUP_BY_STYLE[style].weightRatio)
      : null,
    secondWeight: null,
    prefillSecondWeight: null,
    marginStreak: 0,
    secondSetTrials: 0,
    offerSecondAdjust: false,
    suggestedSecondWeight: null,
    sessionsRemaining: sessionsToIncrease,
    progressionPaused: Boolean(template.progressionPaused)
  };

  // Volumen con al menos tres series: penúltima serie de trabajo al 90-95 %
  // del objetivo. Se parte de lo realmente usado la última vez que se
  // completó todo, y solo si no hay historial se recurre a la fórmula.
  if (style === "volumen" && hasWarmup && template.setCount >= 3) {
    const secondFromHistory = weightSource?.exercise.sets.some(isWarmupSet) ? secondWorkSetWeight(weightSource) : null;
    const topOfSource = weightSource ? Number(heaviestCompletedWeight(weightSource)) : NaN;
    // Con historial legado (series de trabajo todas al mismo peso) no hay una
    // "segunda" real que heredar: se recurre a la fórmula en vez de repetir
    // el peso del objetivo.
    if (secondFromHistory != null && Number(secondFromHistory) < topOfSource) {
      base.secondWeight = String(secondFromHistory);
    } else if (Number(currentWeight) > 0) {
      base.secondWeight = roundToLoadableWeight(Number(currentWeight) * SECOND_SET_WEIGHT_RATIO);
    }
    base.prefillSecondWeight = base.secondWeight;
  }

  if (!sessions.length) return base;

  const outcomes = sessions.map((entry) => sessionOutcome(entry, template));
  const sessionsAtTop = trailingCount(outcomes, (outcome) => outcome === "top");
  const sessionsBelowMin = trailingCount(outcomes, (outcome) => outcome === "below");
  const lastReps = latest ? bestCompletedReps(latest, measure) : null;

  base.sessionsAtTop = sessionsAtTop;
  base.sessionsBelowMin = sessionsBelowMin;
  base.suggestedReps = clampInteger(
    lastReps ? Math.min(lastReps + 1, template.targetMax) : template.targetMin,
    template.targetMin,
    template.targetMax,
    template.targetMin
  );
  base.stale = isStale(sessions, template);

  // Lo medido en segundos (incluida la plancha) no adopta ni aproximación ni
  // el nuevo criterio de margen: sigue exactamente el protocolo de siempre.
  if (measure !== "reps") {
    return legacySecondsDecision(base, sessionsAtTop, sessionsBelowMin, currentWeight, template, options);
  }

  if (base.progressionPaused) {
    base.action = "hold";
    base.reason = "progresion-pausada";
    return base;
  }

  if (sessionsBelowMin >= SESSIONS_BELOW_TO_DELOAD) {
    base.action = "deload";
    base.reason = "por-debajo-del-rango";
    base.suggestedReps = template.targetMin;
    base.suggestedWeight = roundToLoadableWeight(Number(currentWeight) * (1 - DELOAD_RATIO));
    base.prefillWeight = base.suggestedWeight;
    if (base.secondWeight != null) {
      base.prefillSecondWeight = roundToLoadableWeight(Number(base.secondWeight) * (1 - DELOAD_RATIO));
    }
    return base;
  }

  // El +1 kg ya no depende solo de llegar al tope del rango: hace falta,
  // además, margen confirmado, la misma carga sesión tras sesión y sin
  // huecos largos de por medio. Si no se registra margen, no se da por hecho.
  base.marginStreak = marginStreakLength(sessions, template);
  base.sessionsRemaining = Math.max(0, sessionsToIncrease - base.marginStreak);

  if (base.marginStreak >= sessionsToIncrease) {
    if (options.readinessBand === "red") {
      base.action = "hold";
      base.reason = "readiness-rojo";
      base.blockedByReadiness = true;
      base.suggestedReps = template.targetMax;
      return base;
    }
    const nextWeight = increasedWeight(currentWeight, template);
    if (Number(nextWeight) > Number(currentWeight)) {
      base.action = "increase";
      base.reason = style === "tricon" ? "sesiones-completadas" : "rango-completado";
      base.suggestedWeight = nextWeight;
      base.suggestedReps = template.targetMin;
      // No se preselecciona la subida: la serie arranca en el peso actual y
      // hace falta aceptar la sugerencia de forma explícita.
      base.prefillWeight = currentWeight;
      if (base.secondWeight != null) {
        base.suggestedSecondWeight = roundToLoadableWeight(Number(nextWeight) * SECOND_SET_WEIGHT_RATIO);
      }
      return base;
    }
  }

  // Volumen: si la segunda serie de trabajo queda sistemáticamente floja con
  // la misma pareja de cargas, se puede ofrecer tocar solo esa, de 1 en 1,
  // sin mover el objetivo a la vez.
  if (style === "volumen" && base.secondWeight != null) {
    base.secondSetTrials = secondSetLooseStreak(sessions, template);
    if (base.secondSetTrials >= SECOND_SET_ADJUST_TRIALS) {
      base.offerSecondAdjust = true;
      base.suggestedSecondWeight = String(Number(base.secondWeight) + 1);
    }
  }

  base.action = "hold";
  if (sessionsAtTop > 0 && base.marginStreak === 0) {
    // Al tope del rango, pero sin margen confirmado, con la carga cambiada o
    // tras un hueco largo: no cuenta como si ya fuera camino de subir.
    base.reason = "falta-margen";
  } else if (style === "tricon") {
    base.reason = sessionsAtTop > 0 ? "faltan-sesiones-al-tope" : "completa-las-nueve";
  } else {
    base.reason = sessionsAtTop > 0 ? "faltan-sesiones-al-tope" : "progresando-en-repeticiones";
  }
  return base;
}

/** El protocolo anterior, sin tocar: lo medido en segundos no cambia. */
function legacySecondsDecision(base, sessionsAtTop, sessionsBelowMin, currentWeight, template, options) {
  base.sessionsToIncrease = LEGACY_SECONDS_SESSIONS_TO_INCREASE;
  if (sessionsBelowMin >= SESSIONS_BELOW_TO_DELOAD) {
    base.action = "deload";
    base.reason = "por-debajo-del-rango";
    base.suggestedReps = template.targetMin;
    return base;
  }

  if (sessionsAtTop >= base.sessionsToIncrease) {
    if (options.readinessBand === "red") {
      base.action = "hold";
      base.reason = "readiness-rojo";
      base.blockedByReadiness = true;
      base.suggestedReps = template.targetMax;
      return base;
    }
    base.action = "increase";
    base.reason = "rango-completado";
    base.suggestedWeight = currentWeight;
    base.prefillWeight = currentWeight;
    base.repRange = {
      min: template.targetMin + template.increment,
      max: template.targetMax + template.increment
    };
    base.suggestedReps = base.repRange.min;
    return base;
  }

  base.action = "hold";
  base.reason = sessionsAtTop > 0 ? "faltan-sesiones-al-tope" : "progresando-en-repeticiones";
  base.sessionsRemaining = Math.max(0, base.sessionsToIncrease - sessionsAtTop);
  return base;
}

/**
 * Reparte rol, repeticiones y peso por serie para la nueva sesión. Solo los
 * ejercicios por repeticiones llevan aproximación; Farmer Walk (rondas aparte)
 * y lo medido en segundos mantienen el peso y las repeticiones uniformes de
 * siempre en todas las series.
 */
function buildSetPlan(exercise, progression) {
  const setCount = exercise.setCount;
  const uniform = () => ({ role: "work", reps: progression.suggestedReps, weight: progression.prefillWeight });
  const plan = Array.from({ length: setCount }, uniform);
  if (!progression.hasWarmup || setCount < 2) return plan;

  plan[0] = { role: "warmup", reps: progression.warmupReps, weight: progression.warmupWeight };
  if (progression.style === "volumen" && progression.secondWeight != null && setCount >= 3) {
    plan[setCount - 2] = { role: "work", reps: progression.suggestedReps, weight: progression.prefillSecondWeight };
  }
  return plan;
}

function increasedWeight(currentWeight, template) {
  const current = Number(currentWeight);
  if (!Number.isFinite(current) || current <= 0) return currentWeight;
  // Nunca más de un 5 % de golpe, por muy grande que sea el incremento nominal.
  const step = Math.min(1, template.increment, current * MAX_INCREASE_RATIO);
  const next = Math.floor(current + Math.max(step, 0));
  return next > current ? String(next) : currentWeight;
}

function sessionsForExercise(history, template) {
  return [...(history || [])]
    .sort((a, b) => sessionTime(a) - sessionTime(b))
    .map((session) => {
      const exercise = (session.exercises || []).find((item) =>
        item.templateExerciseId === template.id || normalizeName(item.name) === normalizeName(template.name)
      );
      return exercise ? { session, exercise } : null;
    })
    .filter(Boolean)
    .filter(({ exercise }) => (exercise.sets || []).some((set) => set.done) || (template.measure === "reps" && (exercise.skipped || exercise.progression?.hasWarmup)));
}

/**
 * Las series de trabajo son todas menos la de aproximación. El historial
 * anterior a este cambio no tiene el campo `role`: ahí todas cuentan como
 * trabajo, igual que antes, así que no cambia nada retroactivamente.
 */
function workSets(exercise) {
  return (exercise.sets || []).filter((set) => (set.role || "work") !== "warmup");
}

export function isWarmupSet(set) {
  return set?.role === "warmup";
}

/**
 * "top"     todas las series de trabajo completadas llegaron al tope del rango
 * "below"   alguna serie de trabajo completada se quedó por debajo del mínimo
 * "inside"  dentro del rango, incompleta, o repeticiones desconocidas
 */
function sessionOutcome({ exercise }, template) {
  const sets = workSets(exercise);
  const done = sets.filter((set) => set.done);
  if (!done.length) return "inside";

  const values = done.map((set) => repsForSet(set, exercise.measure || template.measure));
  // El historial migrado desde V2 no registró repeticiones: no se puede afirmar
  // que se completara el rango, así que no cuenta para subir peso.
  if (values.some((value) => value === null)) return "inside";
  if (done.length < sets.length) return "inside";

  if (values.every((value) => value >= template.targetMax)) return "top";
  if (values.some((value) => value < template.targetMin)) return "below";
  return "inside";
}

function repsForSet(set, measure) {
  const reps = toPositiveInteger(set.reps);
  if (reps) return reps;
  if (measure === "seconds") return toPositiveInteger(set.target) || null;
  return null;
}

function bestCompletedReps(entry, measure) {
  const values = workSets(entry.exercise)
    .filter((set) => set.done)
    .map((set) => repsForSet(set, measure))
    .filter((value) => value !== null);
  return values.length ? Math.min(...values) : null;
}

function heaviestCompletedWeight(entry) {
  const values = workSets(entry.exercise)
    .filter((set) => set.done)
    .map((set) => Number(set.weight))
    .filter((value) => Number.isFinite(value) && value > 0);
  return values.length ? Math.max(...values) : "";
}

/** El menor peso entre las series de trabajo completadas: la "segunda". */
function secondWorkSetWeight(entry) {
  const values = workSets(entry.exercise)
    .filter((set) => set.done)
    .map((set) => Number(set.weight))
    .filter((value) => Number.isFinite(value) && value > 0);
  if (values.length < 2) return null;
  return Math.min(...values);
}

/** Todas las series de trabajo de la sesión, completadas: nada a medias. */
function sessionIsFullyComplete(entry) {
  if (entry.exercise.skipped) return false;
  const sets = workSets(entry.exercise);
  return sets.length > 0 && sets.every((set) => set.done);
}

/**
 * "easy" (la segunda quedó claramente holgada) es una señal distinta, nunca
 * suma a esta racha: por pacto explícito, ese caso ofrece tocar solo la
 * segunda serie y nunca sube el objetivo a la vez.
 */
function sessionHasMargin(entry) {
  return entry.exercise.effort === "margin";
}

function sessionLooksLoose(entry) {
  return entry.exercise.effort === "easy";
}

function daysBetween(a, b) {
  return Math.abs(a - b) / 86400000;
}

/**
 * Sesiones consecutivas (sin huecos largos) con la sesión de trabajo completa,
 * al tope del rango, con la misma carga y con margen confirmado. Una sesión
 * parcial, sin margen, con la carga cambiada o tras una pausa larga corta la
 * racha en seco.
 */
function marginStreakLength(sessions, template) {
  let count = 0;
  let previousWeight = null;
  let previousLoads = null;
  let previousTime = null;
  for (let index = sessions.length - 1; index >= 0; index -= 1) {
    const entry = sessions[index];
    if (!sessionIsFullyComplete(entry) || entry.exercise.progression?.progressionPaused) break;
    if (sessionOutcome(entry, template) !== "top") break;
    if (!sessionHasMargin(entry)) break;
    const weight = Number(heaviestCompletedWeight(entry));
    if (!Number.isFinite(weight)) break;
    if (previousWeight !== null && weight !== previousWeight) break;
    const loads = workSets(entry.exercise).map((set) => Number(set.weight));
    if (template.style === "tricon" && loads.some((load) => load !== weight)) break;
    const loadKey = loads.join("|");
    if (previousLoads !== null && loadKey !== previousLoads) break;
    previousLoads = loadKey;
    const time = sessionTime(entry.session);
    if (previousTime !== null && daysBetween(previousTime, time) > PAUSE_GAP_DAYS) break;
    count += 1;
    previousWeight = weight;
    previousTime = time;
  }
  return count;
}

/** Mismo criterio, pero para la racha de "segunda floja" con el mismo par de cargas. */
function secondSetLooseStreak(sessions, template) {
  let count = 0;
  let previousPair = null;
  let previousTime = null;
  for (let index = sessions.length - 1; index >= 0; index -= 1) {
    const entry = sessions[index];
    if (!sessionIsFullyComplete(entry) || entry.exercise.progression?.progressionPaused) break;
    if (!sessionLooksLoose(entry)) break;
    const top = heaviestCompletedWeight(entry);
    const second = secondWorkSetWeight(entry);
    if (top === "" || second === null) break;
    const pairKey = `${second}|${top}`;
    if (previousPair !== null && pairKey !== previousPair) break;
    const time = sessionTime(entry.session);
    if (previousTime !== null && daysBetween(previousTime, time) > PAUSE_GAP_DAYS) break;
    count += 1;
    previousPair = pairKey;
    previousTime = time;
  }
  return count;
}

function trailingCount(outcomes, predicate) {
  let count = 0;
  for (let index = outcomes.length - 1; index >= 0; index -= 1) {
    if (!predicate(outcomes[index])) break;
    count += 1;
  }
  return count;
}

function isStale(sessions, template) {
  const recent = sessions.slice(-STALE_SESSIONS);
  if (recent.length < STALE_SESSIONS) return false;
  const signatures = recent.map((entry) => {
    const weight = heaviestCompletedWeight(entry);
    const reps = bestCompletedReps(entry, template.measure);
    return `${weight}|${reps}`;
  });
  return signatures.every((signature) => signature === signatures[0]);
}

function foldAccents(value) {
  return String(value || "").normalize("NFD").replace(/\p{Mn}/gu, "");
}

/**
 * Ajuste puntual de punto de partida, pactado una sola vez: no toca récords
 * ni historial, solo baja ligeramente la sugerencia inicial de carga de unos
 * pocos ejercicios con mucho recorrido ya hecho (coincidencia por nombre, sin
 * identificadores privados). Se aplica una única vez -bandera en ajustes- y
 * queda como un suelo editable, no un valor fijo para siempre.
 */
const STARTING_LOAD_MATCHERS = [
  { test: (name) => name.includes("extension rodilla") || name.includes("extension de rodilla"), deltaKg: -2 },
  { test: (name) => !name.includes("militar") && (name === "press maquina" || (name.includes("press") && name.includes("horizontal"))), deltaKg: -2 },
  { test: (name) => name === "remo" || name.includes("remo maquina"), deltaKg: -2 },
  { test: (name) => name.includes("jalon"), deltaKg: -2 },
  { test: (name) => name.includes("press") && name.includes("militar"), absoluteKg: PRESS_MILITAR_START_KG, pause: true }
];

function applyStartingLoadRecalibration(routines, history, settings) {
  if (settings.startingLoadsRecalibrated) return routines;
  return routines.map((routine) => ({
    ...routine,
    exercises: routine.exercises.map((exercise) => {
      if (exercise.startingAdjustmentApplied || exercise.measure !== "reps") {
        return { ...exercise, startingAdjustmentApplied: true };
      }
      const name = foldAccents(normalizeName(exercise.name));
      const matcher = STARTING_LOAD_MATCHERS.find((item) => item.test(name));
      if (!matcher) return { ...exercise, startingAdjustmentApplied: true };

      // La base es la última carga registrada, completa o no: una sesión de
      // solo dos series sigue siendo la referencia más reciente del usuario.
      const sessions = sessionsForExercise(history, exercise);
      const last = [...sessions].reverse().find((entry) => !entry.exercise.skipped && heaviestCompletedWeight(entry));
      const historical = last ? Number(heaviestCompletedWeight(last)) : NaN;
      // Number("") es 0, no NaN: hay que comprobar la cadena antes de convertir,
      // o un ejercicio sin historial ni peso por defecto se recalibraría a partir
      // de una base de 0 (y acabaría con una sugerencia absurda de 1 kg).
      const defaultWeightText = cleanWeight(exercise.defaultWeight);
      const base = Number.isFinite(historical)
        ? historical
        : defaultWeightText
          ? Number(defaultWeightText)
          : NaN;

      if (matcher.absoluteKg === undefined && !Number.isFinite(base)) {
        return { ...exercise, startingAdjustmentApplied: true };
      }
      const recalibrated = matcher.absoluteKg !== undefined
        ? matcher.absoluteKg
        : Math.max(1, Math.round(base + matcher.deltaKg));

      return {
        ...exercise,
        startingAdjustmentApplied: true,
        recalibratedStartWeight: String(recalibrated),
        ...(matcher.pause ? { progressionPaused: true } : {})
      };
    })
  }));
}

// ─── Consultas ───────────────────────────────────────────────────────────────

export function getSuggestedRoutineId(state) {
  const routines = (state.routines || []).filter((routine) => routine.id !== WALL_SIT_ROUTINE_ID);
  if (!routines.length) {
    return "";
  }

  const latest = [...(state.history || [])]
    .filter((session) => session.routineId && session.routineId !== WALL_SIT_ROUTINE_ID)
    .sort((a, b) => sessionTime(b) - sessionTime(a))[0];
  if (!latest) {
    return routines[0].id;
  }

  const currentIndex = routines.findIndex((routine) => routine.id === latest.routineId);
  return currentIndex < 0 ? routines[0].id : routines[(currentIndex + 1) % routines.length].id;
}

export function getLastRoutineSession(history, routineId) {
  return [...(history || [])]
    .filter((session) => session.routineId === routineId)
    .sort((a, b) => sessionTime(b) - sessionTime(a))[0] || null;
}

export function getLatestSession(history) {
  return [...(history || [])].sort((a, b) => sessionTime(b) - sessionTime(a))[0] || null;
}

export function getSessionTotals(session) {
  return (session?.exercises || []).reduce(
    (totals, exercise) => {
      // Un ejercicio omitido para hoy no cuenta en el total: si contara, la
      // sesión nunca llegaría al 100 % aunque se haya decidido no hacerlo.
      if (exercise.skipped) return totals;
      totals.total += exercise.sets.length;
      totals.done += exercise.sets.filter((set) => set.done).length;
      return totals;
    },
    { done: 0, total: 0 }
  );
}

export function getPersonalRecords(history) {
  const records = new Map();

  for (const session of history || []) {
    for (const exercise of session.exercises || []) {
      const key = exercise.templateExerciseId || normalizeName(exercise.name);
      for (const set of exercise.sets || []) {
        // La serie de aproximación no cuenta como récord.
        if (!set.done || isWarmupSet(set)) continue;
        const value = exercise.measure === "seconds"
          ? Number(repsForSet(set, "seconds"))
          : Number(set.weight);
        if (!Number.isFinite(value) || value <= 0) continue;

        const existing = records.get(key);
        if (!existing || value > existing.value || (value === existing.value && sessionTime(session) > sessionTime(existing.session))) {
          records.set(key, {
            key,
            exerciseId: exercise.templateExerciseId || exercise.id,
            name: exercise.name,
            measure: exercise.measure || "reps",
            value,
            target: toPositiveInteger(set.reps) || Number(set.target) || 0,
            date: session.completedAt || session.date || session.startedAt,
            session
          });
        }
      }
    }
  }

  return records;
}

export function getExerciseProgress(history, exerciseKey) {
  const points = [];

  for (const session of [...(history || [])].sort((a, b) => sessionTime(a) - sessionTime(b))) {
    const exercise = (session.exercises || []).find((item) =>
      item.templateExerciseId === exerciseKey || normalizeName(item.name) === exerciseKey
    );
    if (!exercise) continue;

    const values = exercise.sets
      // La serie de aproximación no cuenta para la gráfica de progreso.
      .filter((set) => set.done && !isWarmupSet(set))
      .map((set) => exercise.measure === "seconds" ? Number(repsForSet(set, "seconds")) : Number(set.weight))
      .filter((value) => Number.isFinite(value) && value > 0);
    if (!values.length) continue;

    points.push({
      date: session.completedAt || session.date || session.startedAt,
      value: Math.max(...values),
      measure: exercise.measure || "reps",
      name: exercise.name
    });
  }

  return points;
}

export function getWeeklyVolume(history, weeks = 12) {
  const buckets = new Map();
  for (const session of history || []) {
    const time = sessionTime(session);
    if (!time) continue;
    const key = weekKey(new Date(time));
    const bucket = buckets.get(key) || { week: key, volume: 0, sessions: 0, sets: 0 };
    bucket.volume += getSessionVolume(session);
    bucket.sessions += 1;
    bucket.sets += getSessionTotals(session).done;
    buckets.set(key, bucket);
  }
  return [...buckets.values()].sort((a, b) => a.week.localeCompare(b.week)).slice(-weeks);
}

// ─── Readiness (la capa es opcional: sin datos, todo devuelve "sin calcular") ──

export function updateReadinessCheckin(readiness, field, value) {
  if (!READINESS_ADJUSTMENTS[field] || !(value in READINESS_ADJUSTMENTS[field])) {
    return applyReadinessAdjustments({ ...readiness, [field]: null });
  }
  return applyReadinessAdjustments({ ...readiness, [field]: value });
}

export function applyReadinessAdjustments(readiness) {
  const objective = Number(readiness?.objectiveScore);
  if (!Number.isFinite(objective) || (readiness.availableMetrics || 0) < 2) {
    return {
      ...emptyReadiness(),
      ...readiness,
      score: null,
      band: "unknown",
      recommendation: "Datos insuficientes"
    };
  }

  const energyAdjustment = READINESS_ADJUSTMENTS.energy[readiness.energy] || 0;
  const sorenessAdjustment = READINESS_ADJUSTMENTS.soreness[readiness.soreness] || 0;
  const score = clampInteger(objective + energyAdjustment + sorenessAdjustment, 0, 100, objective);
  const band = bandForScore(score);
  const recommendation = band === "green"
    ? "Sesión prevista"
    : band === "amber"
      ? "Ajusta carga si lo necesitas"
      : "Prioriza una sesión suave";

  return { ...readiness, score, band, recommendation };
}

/**
 * Frontera entre el motor de readiness y el estado guardado. Recibe el
 * resultado de `computeDailyReadiness` y conserva el check-in del mismo día.
 */
export function normalizeReadinessPayload(payload, previous = emptyReadiness()) {
  if (!payload || typeof payload !== "object") {
    throw new Error("El resultado de readiness no es válido.");
  }

  const availableMetrics = clampInteger(payload.availableMetrics ?? payload.metrics, 0, 8, 0);
  const numericScore = Number(payload.objectiveScore ?? payload.score);
  const objectiveScore = availableMetrics >= 2 && Number.isFinite(numericScore)
    ? clampInteger(numericScore, 0, 100, 0)
    : null;
  const date = isDateKey(payload.date) ? payload.date : todayKey();
  const sameDay = previous?.date === date;

  return applyReadinessAdjustments({
    date,
    objectiveScore,
    availableMetrics,
    confidence: payload.confidence
      || (availableMetrics >= 4 ? "alta" : availableMetrics >= 3 ? "media" : "insuficiente"),
    factors: Array.isArray(payload.factors)
      ? payload.factors.slice(0, 3).map((factor) => String(factor).slice(0, 120))
      : [],
    energy: sameDay ? previous.energy || null : null,
    soreness: sameDay ? previous.soreness || null : null,
    updatedAt: new Date().toISOString()
  });
}

export function bandForScore(score) {
  if (!Number.isFinite(score)) return "unknown";
  if (score >= READINESS_BANDS.green) return "green";
  if (score >= READINESS_BANDS.amber) return "amber";
  return "red";
}

export function emptyReadiness() {
  return {
    date: "",
    objectiveScore: null,
    score: null,
    band: "unknown",
    confidence: "insuficiente",
    recommendation: "Sin calcular",
    factors: [],
    availableMetrics: 0,
    energy: null,
    soreness: null,
    updatedAt: null
  };
}

function readinessBandForToday(readiness) {
  if (!readiness?.date || readiness.date !== todayKey()) return null;
  return Number.isFinite(readiness.score) ? readiness.band : null;
}

// ─── Plantillas ──────────────────────────────────────────────────────────────

export function buildDefaultRoutines() {
  return [
    {
      id: "routine-a",
      name: "Rutina A",
      farmerWalkUpdated: true,
      exercises: [
        templateExercise("a-row", "Remo", 3, 9),
        templateExercise("a-hip-thrust", "Hip thrust", 3, 12),
        templateExercise("a-chest-press", "Press máquina", 3, 9),
        templateExercise("a-goblet-squat", "Sentadillas goblet", 3, 12),
        farmerWalkExercise("a-farmer-walk")
      ]
    },
    {
      id: "routine-b",
      name: "Rutina B",
      legPressTriconUpdated: true,
      farmerWalkUpdated: true,
      exercises: [
        templateExercise("b-machine-squat", "Leg Press", 3, 9),
        templateExercise("b-lat-pulldown", "Jalón máquina", 3, 9),
        templateExercise("b-shoulder-press", "Press militar máquina", 3, 9),
        templateExercise("b-leg-curl", "Curl femoral máquina", 3, 10),
        templateExercise("b-abdominal", "Máquina abdominal", 3, 10),
        farmerWalkExercise("b-farmer-walk")
      ]
    },
    {
      id: "routine-c",
      name: "Rutina C",
      exercises: [
        templateExercise("c-leg-press", "Prensa de piernas", 3, 12),
        templateExercise("c-leg-curl", "Curl femoral", 3, 12),
        templateExercise("c-plank", "Plancha", 3, 40, "seconds")
      ]
    },
    wallSitRoutine()
  ];
}

export function defaultRangeSpan(measure) {
  return measure === "seconds" ? 15 : 2;
}

/**
 * Por definición, un ejercicio de repeticiones configurado a 9 es TRICON.
 * Queda guardado como campo propio y editable: la regla decide el valor inicial,
 * no lo ata para siempre a ese número.
 */
export function defaultStyle(exercise) {
  if (exercise?.measure === "seconds") return "volumen";
  const reps = Number(exercise?.targetMin ?? exercise?.target);
  return reps === TRICON_REPS ? "tricon" : "volumen";
}

export function styleOf(exercise) {
  return EXERCISE_STYLES[exercise?.style] ? exercise.style : defaultStyle(exercise);
}

/** El rango de un ejercicio de volumen: 10-12, o [objetivo-2, objetivo] si ya iba más alto. */
export function defaultVolumeRange(target, measure) {
  const span = defaultRangeSpan(measure);
  const numeric = Number(target);
  if (!Number.isFinite(numeric)) return { min: EXERCISE_STYLES.volumen.repsMin, max: EXERCISE_STYLES.volumen.repsMax };
  // Los ejercicios por tiempo progresan hacia arriba desde donde estén: bajarle
  // el objetivo a una plancha de 60 s para dejar hueco de rango sería absurdo.
  if (measure === "seconds") return { min: numeric, max: numeric + span };
  return numeric >= EXERCISE_STYLES.volumen.repsMax
    ? { min: numeric - span, max: numeric }
    : { min: numeric, max: numeric + span };
}

function templateExercise(id, name, setCount, target, measure = "reps") {
  const style = defaultStyle({ measure, targetMin: target });
  const range = style === "tricon"
    ? { min: target, max: target }
    : defaultVolumeRange(target, measure);
  const draft = {
    id,
    name,
    setCount,
    style,
    targetMin: range.min,
    targetMax: range.max,
    measure,
    defaultWeight: ""
  };
  return { ...draft, increment: defaultIncrement(draft) };
}

function farmerWalkExercise(id) {
  return { id, name: "Farmer Walk", format: "rounds", measure: "seconds", style: "volumen", setCount: 6, targetMin: 30, targetMax: 30, defaultWeight: "", increment: 5 };
}

function wallSitRoutine() {
  return {
    id: WALL_SIT_ROUTINE_ID,
    name: "Rutina D",
    exercises: [{
      id: "d-wall-sit",
      name: "Sentadilla isométrica de pared",
      format: "wall-sit",
      measure: "seconds",
      setCount: WALL_SIT_SERIES,
      targetMin: WALL_SIT_WORK_SECONDS,
      targetMax: WALL_SIT_WORK_SECONDS
    }]
  };
}

function normalizeRoutines(routines) {
  return [
    ...routines.filter((routine) => routine.id !== WALL_SIT_ROUTINE_ID).map(normalizeRoutine),
    wallSitRoutine()
  ];
}

function normalizeRoutine(routine, index = 0) {
  let exercises = Array.isArray(routine.exercises)
    ? routine.exercises.map(normalizeTemplateExercise)
    : [];
  if (routine.id === "routine-b" && !routine.legPressTriconUpdated) {
    exercises.forEach((exercise) => {
      if (["leg press", "prensa de piernas"].includes(normalizeName(exercise.name))) {
        exercise.style = "tricon";
        exercise.targetMin = TRICON_REPS;
        exercise.targetMax = TRICON_REPS;
      }
    });
  }
  const farmerRoutine = ["routine-a", "routine-b"].includes(routine.id);
  if (farmerRoutine && !routine.farmerWalkUpdated) {
    if (routine.id === "routine-a") {
      exercises = exercises.filter((exercise) => exercise.id !== "a-plank" && normalizeName(exercise.name) !== "plancha");
    }
    const existing = exercises.find((exercise) => normalizeName(exercise.name) === "farmer walk");
    if (existing) Object.assign(existing, { format: "rounds", measure: "seconds", setCount: 6, targetMin: 30, targetMax: 30 });
    else exercises.push(farmerWalkExercise(routine.id === "routine-a" ? "a-farmer-walk" : "b-farmer-walk"));
  }
  return {
    id: routine.id || `routine-${index + 1}-${createId()}`,
    name: String(routine.name || `Rutina ${index + 1}`).trim(),
    exercises,
    ...(farmerRoutine ? { farmerWalkUpdated: true } : {}),
    ...(routine.id === "routine-b" ? { legPressTriconUpdated: true } : {})
  };
}

function normalizeTemplateExercise(exercise, index = 0) {
  const legacySets = Array.isArray(exercise.sets) ? exercise.sets : [];
  const legacyTarget = legacySets[0]?.reps ?? legacySets[0]?.target;
  const parsed = parseTarget(exercise.targetMin ?? exercise.target ?? legacyTarget ?? 10, exercise.measure);
  const measure = parsed.measure;
  const base = clampInteger(parsed.target, 1, 999, 10);
  const style = styleOf({ ...exercise, measure, targetMin: base });

  let targetMin;
  let targetMax;
  if (style === "tricon") {
    // Sin rango: el formato TRICON son nueve repeticiones y no se negocia.
    targetMin = base;
    targetMax = base;
  } else if (exercise.targetMax !== undefined && exercise.targetMin !== undefined) {
    targetMin = base;
    targetMax = clampInteger(exercise.targetMax, base, 999, base + defaultRangeSpan(measure));
  } else {
    const range = defaultVolumeRange(base, measure);
    targetMin = clampInteger(range.min, 1, 999, base);
    targetMax = clampInteger(range.max, targetMin, 999, base);
  }

  const defaultWeight = cleanWeight(
    exercise.defaultWeight ?? legacySets.find((set) => cleanWeight(set.weight))?.weight
  );
  const recalibrated = cleanWeight(exercise.recalibratedStartWeight);
  const draft = {
    id: exercise.id || `exercise-${index + 1}-${createId()}`,
    name: String(exercise.name || "Ejercicio sin nombre").trim(),
    setCount: clampInteger(exercise.setCount ?? legacySets.length, 1, 12, 3),
    style,
    targetMin,
    targetMax,
    measure,
    defaultWeight,
    // Recalibración puntual del punto de partida y pausa de progresión:
    // conservadas tal cual entre normalizaciones, nunca recalculadas aquí.
    startingAdjustmentApplied: Boolean(exercise.startingAdjustmentApplied),
    recalibratedStartWeight: recalibrated || null,
    progressionPaused: Boolean(exercise.progressionPaused),
    ...(isRoundExercise(exercise) ? { format: "rounds", targetMax: targetMin } : {})
  };
  const increment = Number(exercise.increment);
  return {
    ...draft,
    increment: Number.isFinite(increment) && increment > 0
      ? measure === "reps" ? Math.max(1, Math.floor(increment)) : increment
      : defaultIncrement(draft)
  };
}

function normalizeHistorySession(session) {
  if (!session || !Array.isArray(session.exercises)) return null;
  const completedAt = session.completedAt || session.date || new Date().toISOString();
  return {
    id: session.id || createId(),
    routineId: session.routineId || "",
    routineName: session.routineName || "Rutina",
    startedAt: session.startedAt || completedAt,
    completedAt,
    durationSeconds: Math.max(0, Number(session.durationSeconds) || 0),
    ...(session.routineId === WALL_SIT_ROUTINE_ID ? { wallSitHeightCm: wallSitHeight(session.wallSitHeightCm) } : {}),
    readiness: session.readiness ? normalizeStoredReadiness(session.readiness) : null,
    exercises: session.exercises.map(normalizeSessionExercise)
  };
}

function normalizeActiveSession(session, restSeconds) {
  return {
    id: session.id || createId(),
    routineId: session.routineId || "",
    routineName: session.routineName || "Rutina",
    startedAt: session.startedAt || new Date().toISOString(),
    ...(session.routineId === WALL_SIT_ROUTINE_ID ? { wallSitHeightCm: wallSitHeight(session.wallSitHeightCm) } : {}),
    readiness: session.readiness ? normalizeStoredReadiness(session.readiness) : null,
    exercises: Array.isArray(session.exercises) ? session.exercises.map((exercise, index) => {
      const normalized = normalizeSessionExercise(exercise, index);
      if (isWallSit(normalized)) {
        normalized.wallSitTimer = normalizeWallSitTimer({ ...normalized, wallSitTimer: exercise.wallSitTimer });
      }
      return normalized;
    }) : [],
    restTimer: normalizeRestTimer(session.restTimer, restSeconds)
  };
}

function normalizeSessionExercise(exercise, index = 0) {
  const sourceSets = Array.isArray(exercise.sets) ? exercise.sets : [];
  const parsed = parseTarget(
    sourceSets[0]?.targetMin ?? sourceSets[0]?.target ?? sourceSets[0]?.reps ?? exercise.target ?? 10,
    exercise.measure
  );
  const measure = exercise.measure || parsed.measure;
  const span = defaultRangeSpan(measure);
  return {
    id: exercise.id || `session-exercise-${index + 1}-${createId()}`,
    templateExerciseId: exercise.templateExerciseId || exercise.id || "",
    name: String(exercise.name || "Ejercicio sin nombre").trim(),
    measure,
    progression: exercise.progression || null,
    ...(exercise.progressionResumed ? { progressionResumed: true } : {}),
    // Juicio explícito del usuario sobre las series de trabajo: nunca se
    // asume. null si no se ha registrado nada.
    effort: exercise.effort === "margin" || exercise.effort === "easy" ? exercise.effort : null,
    skipped: Boolean(exercise.skipped),
    ...(isWallSit(exercise) ? { format: "wall-sit" } : {}),
    ...(isRoundExercise(exercise) ? {
      format: "rounds",
      roundTimer: exercise.roundTimer && Number.isInteger(exercise.roundTimer.index)
        && sourceSets[exercise.roundTimer.index] && !sourceSets[exercise.roundTimer.index].done
        ? {
          index: exercise.roundTimer.index,
          remaining: clampInteger(exercise.roundTimer.remaining, 0, 999, 30),
          running: Boolean(exercise.roundTimer.running && Number.isFinite(exercise.roundTimer.endsAt)),
          endsAt: Number.isFinite(exercise.roundTimer.endsAt) ? exercise.roundTimer.endsAt : null
        } : null
    } : {}),
    sets: sourceSets.map((set) => {
      const min = clampInteger(
        set.targetMin ?? set.target ?? set.reps ?? parsed.target,
        1,
        999,
        parsed.target
      );
      const max = clampInteger(set.targetMax ?? set.target ?? min + span, min, 999, min + span);
      return {
        targetMin: min,
        targetMax: max,
        target: max,
        // Sin este campo (historial previo a este cambio) la serie cuenta
        // como de trabajo, igual que siempre.
        role: set.role === "warmup" ? "warmup" : "work",
        ...(set.role === "warmup" && set.extraWarmup ? { extraWarmup: true } : {}),
        weight: cleanWeight(set.weight),
        previousWeight: cleanWeight(set.previousWeight),
        previousReps: toPositiveInteger(set.previousReps),
        // El historial anterior a V3 no guardó repeticiones reales. Se deja en
        // null a propósito: preferimos no progresar antes que inventar datos.
        reps: toPositiveInteger(set.reps),
        done: Boolean(set.done),
        completedAt: set.completedAt || null
      };
    })
  };
}

function legacyRoutineToSession(routine, restSeconds) {
  const exercises = (routine.exercises || []).map((exercise) => {
    const normalized = normalizeSessionExercise(exercise);
    return {
      ...normalized,
      sets: normalized.sets.map((set) => ({ ...set, completedAt: set.done ? new Date().toISOString() : null }))
    };
  });
  return {
    id: createId(),
    routineId: routine.id || "routine-a",
    routineName: routine.name || "Rutina",
    startedAt: new Date().toISOString(),
    readiness: null,
    exercises,
    restTimer: normalizeRestTimer(null, restSeconds)
  };
}

function normalizeRestTimer(timer, restSeconds) {
  const duration = clampInteger(timer?.duration, 10, 600, restSeconds);
  return {
    duration,
    remaining: clampInteger(timer?.remaining, 0, 600, duration),
    running: Boolean(timer?.running && timer?.endsAt),
    endsAt: timer?.running && timer?.endsAt ? Number(timer.endsAt) : null
  };
}

function normalizeStoredReadiness(readiness) {
  if (!readiness || typeof readiness !== "object") return emptyReadiness();
  return applyReadinessAdjustments({
    ...emptyReadiness(),
    ...readiness,
    objectiveScore: readiness.objectiveScore !== null && readiness.objectiveScore !== "" && Number.isFinite(Number(readiness.objectiveScore)) ? Number(readiness.objectiveScore) : null,
    availableMetrics: clampInteger(readiness.availableMetrics, 0, 8, 0),
    factors: Array.isArray(readiness.factors) ? readiness.factors.slice(0, 4).map(String) : []
  });
}

export function normalizeHealthDays(value, limit = 120) {
  if (!Array.isArray(value)) return [];
  const byDate = new Map();
  for (const entry of value) {
    if (!entry || !isDateKey(entry.date)) continue;
    byDate.set(entry.date, normalizeHealthDay(entry));
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date)).slice(-limit);
}

export const HEALTH_METRICS = [
  "hrv",
  "restingHeartRate",
  "sleepHours",
  "sleepEfficiency",
  "respiratoryRate",
  "wristTemperature",
  "oxygenSaturation"
];

function normalizeHealthDay(entry) {
  const day = { date: entry.date };
  for (const metric of HEALTH_METRICS) {
    day[metric] = toMetricValue(entry[metric]);
  }
  day.sleepSegments = toMetricValue(entry.sleepSegments);
  return day;
}

/**
 * Una métrica ausente es null, nunca cero. `Number(null)` da 0, y un cero
 * entra en la línea base de 60 días como si fuera una medición real: bastan
 * unos pocos para hundir la mediana y descolocar todos los scores siguientes.
 */
function toMetricValue(value) {
  if (value === null || value === undefined || value === "") return null;
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

function readinessSnapshot(readiness) {
  if (!readiness?.date || readiness.date !== todayKey()) return null;
  return cloneData(readiness);
}

function findSessionExercise(session, exercise) {
  if (!session) return null;
  return (session.exercises || []).find((item) => item.templateExerciseId === exercise.id)
    || (session.exercises || []).find((item) => normalizeName(item.name) === normalizeName(exercise.name))
    || null;
}

function parseTarget(value, explicitMeasure) {
  const text = String(value ?? "").toLocaleLowerCase("es-ES");
  const measure = explicitMeasure === "seconds" || /seg|sec|second/.test(text) ? "seconds" : "reps";
  const numeric = Number.parseInt(text.replace(/[^0-9]/g, ""), 10);
  return { measure, target: Number.isFinite(numeric) ? numeric : 10 };
}

function cleanWeight(value) {
  const text = String(value ?? "").trim().replace(",", ".");
  if (!text) return "";
  const numeric = Number(text);
  return Number.isFinite(numeric) && numeric >= 0 ? String(numeric) : "";
}

function toPositiveInteger(value) {
  const numeric = Number(value);
  return Number.isFinite(numeric) && numeric > 0 ? Math.round(numeric) : null;
}

function roundToLoadableWeight(value) {
  return String(Math.round(value));
}

function sessionTime(session) {
  return Date.parse(session?.completedAt || session?.date || session?.startedAt || 0) || 0;
}

function weekKey(date) {
  const copy = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const day = copy.getUTCDay() || 7;
  copy.setUTCDate(copy.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(copy.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((copy - yearStart) / 86400000 + 1) / 7);
  return `${copy.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

function isDateKey(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(value || ""));
}

export function todayKey(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function normalizeName(value) {
  return String(value || "").trim().toLocaleLowerCase("es-ES");
}

export function cloneData(value) {
  return JSON.parse(JSON.stringify(value));
}

export function createId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function clampInteger(value, min, max, fallback) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return fallback;
  return Math.min(max, Math.max(min, Math.round(numeric)));
}
