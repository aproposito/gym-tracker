import {
  STORAGE_KEY,
  LEGACY_STORAGE_KEYS,
  acceptSecondSetAdjustment,
  acceptSuggestedIncrease,
  cloneData,
  completeWorkoutSession,
  createId,
  createWorkoutSession,
  defaultIncrement,
  defaultStyle,
  defaultVolumeRange,
  EXERCISE_STYLES,
  discardWorkoutSession,
  emptyReadiness,
  getExerciseProgress,
  getLastRoutineSession,
  getLatestSession,
  getPersonalRecords,
  getSessionTotals,
  getSessionVolume,
  getSuggestedRoutineId,
  getWeeklyVolume,
  isWarmupSet,
  normalizeHealthDays,
  normalizeName,
  normalizeReadinessPayload,
  normalizeState,
  setExerciseEffort,
  resumeExerciseProgression,
  toggleExtraWarmup,
  todayKey,
  toggleExerciseSkipped,
  updateReadinessCheckin
} from "./domain.js?v=23";
import { isRoundExercise, currentRoundIndex, roundRemaining, toggleRoundTimer, completeRound, undoRound, editPendingRounds } from "./rounds.js";
import {
  advanceWallSitClock, confirmWallSitWork, endWallSitWork, isWallSit, setWallSitTarget,
  toggleWallSitClock, wallSitHeight, wallSitView,
  WALL_SIT_ROUTINE_ID, WALL_SIT_REST_SECONDS, WALL_SIT_WORK_SECONDS
} from "./wall-sit.js";
import {
  computeDailyReadiness,
  mergeHealthDays,
  parseHealthPayload
} from "./readiness.js";

const byId = (id) => document.getElementById(id);
const views = [...document.querySelectorAll(".view")];
const navButtons = [...document.querySelectorAll("[data-view-target]")];
const dateFormatter = new Intl.DateTimeFormat("es-ES", {
  day: "numeric",
  month: "short",
  year: "numeric"
});
const weekdayFormatter = new Intl.DateTimeFormat("es-ES", {
  weekday: "long",
  day: "numeric",
  month: "long"
});

let state = loadState();
let currentView = state.activeSession ? "session" : "home";
let editorRoutineId = state.settings.selectedRoutineId;
let progressExerciseKey = "";
let waitingServiceWorker = null;
let toastTimeout = null;
let timerCompletionHandled = false;
let reloadingForUpdate = false;

const elements = {
  appHeader: byId("appHeader"),
  pageTitle: byId("pageTitle"),
  todayLabel: byId("todayLabel"),
  settingsButton: byId("settingsButton"),
  bottomNav: byId("bottomNav"),
  readinessPanel: byId("readinessPanel"),
  readinessTitle: byId("readinessTitle"),
  readinessScore: byId("readinessScore"),
  readinessRecommendation: byId("readinessRecommendation"),
  readinessFactors: byId("readinessFactors"),
  energyControl: byId("energyControl"),
  sorenessControl: byId("sorenessControl"),
  routineSuggestionLabel: byId("routineSuggestionLabel"),
  nextWorkoutTitle: byId("nextWorkoutTitle"),
  routineSummary: byId("routineSummary"),
  homeRoutineSelector: byId("homeRoutineSelector"),
  startWorkoutButton: byId("startWorkoutButton"),
  lastWorkout: byId("lastWorkout"),
  homeRecords: byId("homeRecords"),
  sessionRoutineName: byId("sessionRoutineName"),
  sessionStartedLabel: byId("sessionStartedLabel"),
  sessionElapsed: byId("sessionElapsed"),
  sessionProgressText: byId("sessionProgressText"),
  sessionProgressPercent: byId("sessionProgressPercent"),
  sessionProgressBar: byId("sessionProgressBar"),
  sessionExerciseList: byId("sessionExerciseList"),
  finishWorkoutButton: byId("finishWorkoutButton"),
  discardWorkoutButton: byId("discardWorkoutButton"),
  timerDock: byId("timerDock"),
  timerDisplay: byId("timerDisplay"),
  timerToggleButton: byId("timerToggleButton"),
  timerResetButton: byId("timerResetButton"),
  progressExerciseSelect: byId("progressExerciseSelect"),
  progressLatest: byId("progressLatest"),
  progressRecord: byId("progressRecord"),
  progressChart: byId("progressChart"),
  historyCount: byId("historyCount"),
  historyList: byId("historyList"),
  editorRoutineSelector: byId("editorRoutineSelector"),
  editorRoutineName: byId("editorRoutineName"),
  editableExerciseList: byId("editableExerciseList"),
  addRoutineButton: byId("addRoutineButton"),
  renameRoutineButton: byId("renameRoutineButton"),
  deleteRoutineButton: byId("deleteRoutineButton"),
  addExerciseForm: byId("addExerciseForm"),
  exerciseNameInput: byId("exerciseNameInput"),
  exerciseSetsInput: byId("exerciseSetsInput"),
  exerciseStyleInput: byId("exerciseStyleInput"),
  exerciseTargetMinInput: byId("exerciseTargetMinInput"),
  exerciseTargetMaxInput: byId("exerciseTargetMaxInput"),
  exerciseMeasureInput: byId("exerciseMeasureInput"),
  exerciseWeightLabel: byId("exerciseWeightLabel"),
  exerciseWeightInput: byId("exerciseWeightInput"),
  settingsDialog: byId("settingsDialog"),
  restSecondsInput: byId("restSecondsInput"),
  readinessEnabledInput: byId("readinessEnabledInput"),
  pasteHealthButton: byId("pasteHealthButton"),
  healthFileInput: byId("healthFileInput"),
  pasteFallback: byId("pasteFallback"),
  pasteFallbackArea: byId("pasteFallbackArea"),
  pasteFallbackButton: byId("pasteFallbackButton"),
  readinessFreshness: byId("readinessFreshness"),
  downloadCsvButton: byId("downloadCsvButton"),
  backupHint: byId("backupHint"),
  volumeChart: byId("volumeChart"),
  volumeSummary: byId("volumeSummary"),
  shareBackupButton: byId("shareBackupButton"),
  importInput: byId("importInput"),
  discardDialog: byId("discardDialog"),
  confirmDiscardButton: byId("confirmDiscardButton"),
  updateToast: byId("updateToast"),
  applyUpdateButton: byId("applyUpdateButton"),
  appToast: byId("appToast")
};

refreshReadinessFromHealth();
saveState();
bindEvents();
render();
registerServiceWorker();
setInterval(tickClocks, 500);

function loadState() {
  for (const key of [STORAGE_KEY, ...LEGACY_STORAGE_KEYS]) {
    try {
      const raw = localStorage.getItem(key);
      if (raw) return normalizeState(JSON.parse(raw));
    } catch (error) {
      console.warn(`No se pudo leer ${key}`, error);
    }
  }
  return normalizeState(null);
}

function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (error) {
    console.error("No se pudo guardar Gym Tracker", error);
    showToast("No se han podido guardar los cambios.");
  }
}

function bindEvents() {
  navButtons.forEach((button) => {
    button.addEventListener("click", () => showView(button.dataset.viewTarget));
  });

  document.querySelectorAll("[data-go-view]").forEach((button) => {
    button.addEventListener("click", () => showView(button.dataset.goView));
  });

  elements.homeRoutineSelector.addEventListener("click", handleHomeRoutineSelection);
  elements.editorRoutineSelector.addEventListener("click", handleEditorRoutineSelection);
  elements.startWorkoutButton.addEventListener("click", startWorkout);
  elements.finishWorkoutButton.addEventListener("click", finishWorkout);
  elements.discardWorkoutButton.addEventListener("click", () => openDialog(elements.discardDialog));
  elements.confirmDiscardButton.addEventListener("click", confirmDiscardWorkout);
  elements.sessionExerciseList.addEventListener("input", handleSessionInput);
  elements.sessionExerciseList.addEventListener("change", handleRoundChange);
  elements.sessionExerciseList.addEventListener("change", handleWallSitChange);
  elements.sessionExerciseList.addEventListener("click", handleSessionClick);
  elements.timerToggleButton.addEventListener("click", toggleRestTimer);
  elements.timerResetButton.addEventListener("click", resetRestTimer);

  elements.pasteHealthButton.addEventListener("click", pasteHealthData);
  elements.healthFileInput.addEventListener("change", importHealthFile);
  elements.pasteFallbackArea.addEventListener("input", handlePasteFallbackInput);
  elements.pasteFallbackButton.addEventListener("click", () => processPastedHealthText());
  document.querySelectorAll("[data-readiness-field]").forEach((button) => {
    button.addEventListener("click", handleReadinessCheckin);
  });

  elements.progressExerciseSelect.addEventListener("change", () => {
    progressExerciseKey = elements.progressExerciseSelect.value;
    renderProgress();
  });

  elements.addRoutineButton.addEventListener("click", addRoutine);
  elements.renameRoutineButton.addEventListener("click", renameRoutine);
  elements.deleteRoutineButton.addEventListener("click", deleteRoutine);
  elements.editableExerciseList.addEventListener("click", handleRoutineEditorClick);
  elements.editableExerciseList.addEventListener("change", handleRoutineEditorChange);
  elements.addExerciseForm.addEventListener("submit", addExercise);
  elements.exerciseMeasureInput.addEventListener("change", updateAddExerciseFields);
  elements.exerciseStyleInput.addEventListener("change", updateAddExerciseFields);

  elements.settingsButton.addEventListener("click", openSettings);
  elements.settingsDialog.addEventListener("close", saveSettings);
  elements.restSecondsInput.addEventListener("change", saveSettings);
  elements.readinessEnabledInput.addEventListener("change", toggleReadinessLayer);
  elements.shareBackupButton.addEventListener("click", shareBackup);
  elements.downloadCsvButton.addEventListener("click", downloadCsv);
  elements.importInput.addEventListener("change", importBackup);

  elements.applyUpdateButton.addEventListener("click", applyServiceWorkerUpdate);
  window.addEventListener("resize", () => {
    if (currentView === "history") renderProgress();
  });
  document.addEventListener("visibilitychange", tickClocks);
  window.addEventListener("pageshow", tickWallSit);
}

function render() {
  const sessionActive = Boolean(state.activeSession);
  if (sessionActive) currentView = "session";
  if (!sessionActive && currentView === "session") currentView = "home";

  document.body.classList.toggle("session-active", sessionActive);
  elements.appHeader.hidden = sessionActive;
  elements.bottomNav.hidden = sessionActive;
  elements.timerDock.hidden = !sessionActive;

  views.forEach((view) => view.classList.toggle("active", view.dataset.view === currentView));
  navButtons.forEach((button) => button.classList.toggle("active", button.dataset.viewTarget === currentView));

  if (sessionActive) {
    renderSession();
    tickClocks();
    return;
  }

  const titles = {
    home: [weekdayFormatter.format(new Date()), "Gym Tracker"],
    history: ["Tu evolución", "Historial"],
    routines: ["Tus plantillas", "Rutinas"]
  };
  const [eyebrow, title] = titles[currentView] || titles.home;
  elements.todayLabel.textContent = eyebrow;
  elements.pageTitle.textContent = title;
  renderHome();
  renderHistory();
  renderRoutines();
}

function showView(viewName) {
  if (state.activeSession) return;
  if (!['home', 'history', 'routines'].includes(viewName)) return;
  currentView = viewName;
  render();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function renderHome() {
  renderReadiness();
  renderHomeRoutine();
  renderLastWorkout();
  renderHomeRecords();
}

function renderReadiness() {
  // Capa opcional: apagada, el panel no existe. Ni hueco, ni gris, ni invitación.
  if (!state.settings.readinessEnabled) {
    elements.readinessPanel.hidden = true;
    return;
  }
  elements.readinessPanel.hidden = false;

  const readiness = state.readiness || emptyReadiness();
  const isToday = readiness.date === todayKey();
  const valid = Number.isFinite(readiness.score);
  // Un score de otro día se enseña, pero nunca disfrazado del de hoy.
  const stale = valid && !isToday;
  const band = valid ? readiness.band : "unknown";
  const titles = { green: "Preparado", amber: "Con cautela", red: "Recupera", unknown: "Sin calcular" };

  elements.readinessPanel.classList.remove(
    "readiness-green",
    "readiness-amber",
    "readiness-red",
    "readiness-unknown"
  );
  elements.readinessPanel.classList.add(`readiness-${band}`);
  elements.readinessPanel.classList.toggle("readiness-stale", stale);
  elements.readinessTitle.textContent = isToday && readiness.updatedAt && !valid
    ? "Datos insuficientes"
    : stale
      ? `${titles[band]} · ${formatDate(readiness.date)}`
      : titles[band];
  elements.readinessScore.textContent = valid ? String(readiness.score) : "--";
  elements.readinessScore.setAttribute(
    "aria-label",
    valid ? `Readiness ${readiness.score} sobre 100` : "Readiness sin calcular"
  );
  elements.readinessRecommendation.textContent = stale
    ? "Todavía no hay datos de hoy."
    : valid
      ? readiness.recommendation
      : readiness.updatedAt
        ? "Hacen falta el HRV o el pulso en reposo, más otra señal."
        : "Ejecuta el Atajo y pulsa Pegar datos de salud.";

  const factors = valid
    ? readiness.factors
    : readiness.updatedAt
      ? ["Faltan señales suficientes de Apple Salud"]
      : [];
  elements.readinessFactors.innerHTML = factors
    .map((factor) => `<li>${escapeHtml(factor)}</li>`)
    .join("");

  const checkinEnabled = isToday && valid;
  document.querySelectorAll("[data-readiness-field]").forEach((button) => {
    const selected = isToday && readiness[button.dataset.readinessField] === button.dataset.value;
    button.classList.toggle("active", selected);
    button.setAttribute("aria-pressed", String(selected));
    button.disabled = !checkinEnabled;
  });
  document.querySelectorAll(".checkin-grid .choice-fieldset").forEach((fieldset) => {
    fieldset.classList.toggle("disabled", !checkinEnabled);
  });

  renderReadinessFreshness(isToday);
}

/**
 * Un score de ayer presentado como el de hoy es peor que no tener score: hace
 * tomar la decisión del día con datos que ya no describen el día.
 */
function renderReadinessFreshness(isToday) {
  const lastDay = state.healthDays.at(-1)?.date;
  if (!lastDay) {
    elements.readinessFreshness.hidden = true;
    return;
  }
  elements.readinessFreshness.hidden = isToday && lastDay === todayKey();
  elements.readinessFreshness.textContent = lastDay === todayKey()
    ? "Datos de hoy."
    : `Últimos datos: ${formatDate(lastDay)}. Ejecuta el Atajo para actualizar.`;
}

function renderHomeRoutine() {
  const suggestedId = getSuggestedRoutineId(state);
  let selected = state.routines.find((routine) => routine.id === state.settings.selectedRoutineId);
  if (!selected) {
    selected = state.routines.find((routine) => routine.id === suggestedId) || state.routines[0];
    state.settings.selectedRoutineId = selected?.id || "";
    saveState();
  }

  elements.homeRoutineSelector.innerHTML = routineSelectorHtml(
    state.routines,
    selected?.id,
    suggestedId,
    "home-routine"
  );
  elements.nextWorkoutTitle.textContent = selected?.name || "Sin rutinas";
  elements.routineSummary.textContent = selected?.id === WALL_SIT_ROUTINE_ID
    ? "Sentadilla isométrica de pared · 4 series"
    : `${selected?.exercises.length || 0} ejercicios`;
  elements.routineSuggestionLabel.textContent = selected?.id === suggestedId ? "Siguiente sugerida" : "Rutina elegida";
  elements.startWorkoutButton.disabled = !selected || !selected.exercises.length;
}

function renderLastWorkout() {
  const session = getLatestSession(state.history);
  if (!session) {
    elements.lastWorkout.innerHTML = '<div class="empty-state">Aún no hay sesiones guardadas</div>';
    return;
  }

  const totals = getSessionTotals(session);
  elements.lastWorkout.innerHTML = `
    <div class="last-session-row">
      <div>
        <strong>${escapeHtml(session.routineName)}</strong>
        <p>${escapeHtml(formatDate(session.completedAt))} · ${totals.done}/${totals.total} series</p>
      </div>
      <div class="last-session-metric">${formatDuration(session.durationSeconds)}</div>
    </div>`;
}

function renderHomeRecords() {
  const records = getPersonalRecords(state.history);
  const relevant = [...records.values()]
    .sort((a, b) => sessionTimestamp(b.session) - sessionTimestamp(a.session))
    .slice(0, 4);

  if (!relevant.length) {
    elements.homeRecords.innerHTML = '<div class="empty-state">Tus mejores series aparecerán aquí</div>';
    return;
  }

  elements.homeRecords.innerHTML = relevant.map((record) => `
    <div class="record-row">
      <div>
        <strong>${escapeHtml(record.name)}</strong>
        <p>${escapeHtml(formatDate(record.date))}</p>
      </div>
      <div class="record-value">${formatRecord(record)}</div>
    </div>`).join("");
}

function handleHomeRoutineSelection(event) {
  const button = event.target.closest("[data-routine-id]");
  if (!button) return;
  state.settings.selectedRoutineId = button.dataset.routineId;
  saveState();
  renderHomeRoutine();
  renderHomeRecords();
}

function startWorkout() {
  const routineId = state.settings.selectedRoutineId;
  const routine = state.routines.find((item) => item.id === routineId);
  if (!routine?.exercises.length) {
    showToast("Añade al menos un ejercicio a la rutina.");
    return;
  }

  try {
    state = createWorkoutSession(state, routineId);
    timerCompletionHandled = false;
    saveState();
    render();
    window.scrollTo({ top: 0 });
  } catch (error) {
    showToast(error.message);
  }
}

function renderSession() {
  const session = state.activeSession;
  if (!session) return;
  const totals = getSessionTotals(session);
  const percentage = totals.total ? Math.round((totals.done / totals.total) * 100) : 0;

  elements.sessionRoutineName.textContent = session.routineName;
  elements.sessionStartedLabel.textContent = `En curso · ${formatClockTime(session.startedAt)}`;
  elements.sessionProgressText.textContent = `${totals.done} de ${totals.total} series`;
  elements.sessionProgressPercent.textContent = `${percentage}%`;
  elements.sessionProgressBar.style.width = `${percentage}%`;
  const wallSit = session.exercises.find(isWallSit);
  const phase = wallSit && wallSitView(wallSit).phase;
  elements.finishWorkoutButton.hidden = Boolean(wallSit && !totals.done);
  elements.finishWorkoutButton.disabled = phase === "work" || phase === "confirm";
  elements.finishWorkoutButton.textContent = wallSit && totals.done < totals.total
    ? "Guardar sesión parcial"
    : "Guardar entrenamiento";
  const openDetails = [...elements.sessionExerciseList.querySelectorAll("details[open]")].map((node) => node.closest("[data-session-exercise-id]").dataset.sessionExerciseId);
  elements.sessionExerciseList.innerHTML = session.exercises.map(sessionExerciseHtml).join("");
  openDetails.forEach((id) => {
    const article = [...elements.sessionExerciseList.children].find((node) => node.dataset.sessionExerciseId === id);
    const details = article?.querySelector("details");
    if (details) details.open = true;
  });
  renderTimer();
}

function sessionExerciseHtml(exercise) {
  if (isWallSit(exercise)) return wallSitHtml(exercise);
  if (isRoundExercise(exercise)) return roundExerciseHtml(exercise);
  const skipButton = `<button class="text-button skip-toggle" type="button" data-exercise-action="skip">${exercise.skipped ? "Deshacer omitir" : "Omitir hoy"}</button>`;

  if (exercise.skipped) {
    return `
      <article class="exercise-card exercise-skipped" data-session-exercise-id="${escapeAttribute(exercise.id)}">
        <div class="exercise-header">
          <div>
            <h2>${escapeHtml(exercise.name)}</h2>
            <p>Omitido hoy</p>
          </div>
          ${skipButton}
        </div>
      </article>`;
  }

  const completed = exercise.sets.filter((set) => set.done).length;
  const unit = exercise.measure === "seconds" ? "seg" : "reps";
  const first = exercise.sets.find((set) => !isWarmupSet(set)) || exercise.sets[0];
  const range = first ? formatRange(first.targetMin, first.targetMax, unit) : "";
  const styleTag = exercise.progression?.style === "tricon" ? " · TRICON" : "";
  const hint = progressionHint(exercise.progression);
  const effortControl = exercise.progression?.hasWarmup ? effortControlHtml(exercise) : "";
  const mini = exercise.sets.find((set) => set.extraWarmup);
  const canAddMini = exercise.progression?.hasWarmup && exercise.progression.style === "volumen"
    && exercise.sets.filter((set) => !isWarmupSet(set)).length >= 2
    && !exercise.sets.some((set) => !isWarmupSet(set) && set.done);
  const miniButton = (mini ? !mini.done : canAddMini)
    ? `<button class="text-button" type="button" data-exercise-action="mini">${mini ? "Quitar media serie" : "Añadir media serie fácil"}</button>` : "";
  const resumeButton = exercise.progression?.progressionPaused
    ? exercise.progressionResumed
      ? '<small>Progresión reanudada para la próxima sesión</small>'
      : '<button class="text-button" type="button" data-exercise-action="resume">Reanudar progresión la próxima sesión</button>'
    : "";
  return `
    <article class="exercise-card" data-session-exercise-id="${escapeAttribute(exercise.id)}">
      <div class="exercise-header">
        <div>
          <h2>${escapeHtml(exercise.name)}</h2>
          <p>${exercise.sets.length} series · ${range}${styleTag}</p>
        </div>
        <span class="exercise-progress">${completed}/${exercise.sets.length}</span>
      </div>
      ${hint ? `<p class="progression-hint ${escapeAttribute(hint.tone)}">${escapeHtml(hint.text)}</p>` : ""}
      ${increaseActionHtml(exercise)}
      <div class="set-list">
        ${exercise.sets.map((set, index) => sessionSetHtml(exercise, set, index)).join("")}
      </div>
      ${effortControl}
      <div class="exercise-footer">${miniButton}${resumeButton}${skipButton}</div>
    </article>`;
}

/** Control compacto, de un toque, sobre cómo fueron las series de trabajo. No se asume nada si no se toca. */
function effortControlHtml(exercise) {
  const value = exercise.effort;
  const option = (v, label) => `<button type="button" data-effort-value="${v}" class="${value === v ? "active" : ""}" aria-pressed="${value === v}">${label}</button>`;
  return `
    <fieldset class="choice-fieldset effort-fieldset">
      <legend>Las series de trabajo</legend>
      <div class="segmented-control">
        ${option("margin", "Con margen (~2)")}
        ${option("easy", "La segunda, floja")}
      </div>
    </fieldset>`;
}

/** Botón explícito para aceptar una subida o un ajuste de solo la segunda serie. Nunca se aplica solo. */
function increaseActionHtml(exercise) {
  const progression = exercise.progression;
  if (!progression) return "";
  if (progression.action === "increase") {
    const to = formatNumber(Number(progression.suggestedWeight));
    return `<button class="secondary-button full accept-increase" type="button" data-exercise-action="accept-increase">Aceptar subida a ${to} kg</button>`;
  }
  if (progression.offerSecondAdjust) {
    const to = formatNumber(Number(progression.suggestedSecondWeight));
    return `<button class="secondary-button full accept-increase" type="button" data-exercise-action="accept-second">Ajustar solo la segunda a ${to} kg</button>`;
  }
  return "";
}

function wallSitHtml(exercise) {
  const { phase, index, target, remaining, running, elapsed } = wallSitView(exercise);
  const { sets } = exercise;
  const finished = phase === "finished";
  const rest = phase === "rest";
  const confirm = phase === "confirm";
  const setup = phase === "ready" && index === 0;
  const height = state.activeSession.wallSitHeightCm;
  const lastHeight = getLastRoutineSession(
    state.history.filter((session) => session.wallSitHeightCm != null), WALL_SIT_ROUTINE_ID
  )?.wallSitHeightCm;
  const status = finished ? "Cuatro series registradas"
    : rest ? `Descanso · antes de la serie ${index + 1} de ${sets.length}`
    : `Trabajo · serie ${index + 1} de ${sets.length}`;
  const toggleLabel = phase === "ready"
    ? (setup ? "Iniciar serie 1" : "Iniciar siguiente serie")
    : (running ? "Pausar" : "Continuar");

  return `<article class="exercise-card round-exercise wall-sit" data-session-exercise-id="${escapeAttribute(exercise.id)}">
    <h2>${escapeHtml(exercise.name)}</h2>
    <div class="wall-sit-fields">
      <label><span>Altura de los glúteos al suelo (cm)</span>
        <input type="number" inputmode="decimal" min="0.1" step="any" value="${height ?? ""}" data-wall-sit-height>
      </label>
      <p class="round-previous">${lastHeight ? `Última altura registrada: ${formatNumber(lastHeight)} cm · ` : ""}Opcional</p>
      ${setup ? `<label><span>Segundos de trabajo por serie</span>
        <input type="number" inputmode="numeric" min="1" max="${WALL_SIT_WORK_SECONDS}" step="1" value="${target}" data-wall-sit-target>
      </label>
      <p class="round-previous" data-wall-sit-plan>${wallSitPlan(sets.length, target)}</p>` : ""}
    </div>
    <div class="round-segments" style="--round-count: ${sets.length}" aria-hidden="true">
      ${sets.map((set, i) => `<span class="${set.done ? "complete" : i === index ? "current" : ""}"></span>`).join("")}
    </div>
    <p class="round-status" aria-live="polite">${status}${confirm && remaining === 0 ? " · Tiempo terminado" : ""}</p>
    ${finished ? "" : `<p class="wall-sit-goal">Objetivo <span data-wall-sit-goal>${formatTimer(rest ? WALL_SIT_REST_SECONDS : target)}</span></p>
      ${confirm ? `<label class="wall-sit-actual"><span>Segundos realizados</span>
        <input type="number" inputmode="numeric" min="1" max="${target}" step="1" value="${elapsed}" data-wall-sit-actual>
      </label>
      <button class="primary-button full round-toggle" type="button" data-wall-sit-action="confirm">Confirmar serie</button>` :
      `<div class="round-clock" role="timer" aria-label="${rest ? "Tiempo de descanso" : "Tiempo de trabajo"}" data-wall-sit-clock>${formatTimer(remaining)}</div>
      <button class="primary-button full round-toggle" type="button" data-wall-sit-action="toggle">${toggleLabel}</button>
      ${phase === "work" ? '<button class="secondary-button full" type="button" data-wall-sit-action="end">Terminar serie</button>' : ""}`}`}
    ${sets.some((set) => set.done) ? `<p class="wall-sit-result">Registrado · ${sets.filter((set) => set.done).map((set) => formatTimer(set.reps)).join(" · ")}</p>` : ""}
  </article>`;
}

function wallSitPlan(count, target) {
  return `${count} × ${formatTimer(target)} · ${count - 1} descansos de ${formatTimer(WALL_SIT_REST_SECONDS)}`;
}

function handleWallSitChange(event) {
  if (!event.target.matches("[data-wall-sit-target]")) return;
  const exercise = state.activeSession?.exercises.find(isWallSit);
  if (!exercise) return;
  if (!setWallSitTarget(exercise, event.target.value)) {
    showToast(`Indica entre 1 y ${WALL_SIT_WORK_SECONDS} segundos de trabajo.`);
  }
  const { target } = wallSitView(exercise);
  const card = event.target.closest(".wall-sit");
  event.target.value = target;
  card.querySelector("[data-wall-sit-clock]").textContent = formatTimer(target);
  card.querySelector("[data-wall-sit-goal]").textContent = formatTimer(target);
  card.querySelector("[data-wall-sit-plan]").textContent = wallSitPlan(exercise.sets.length, target);
  saveState();
}

function handleWallSitClick(button) {
  const exercise = state.activeSession.exercises.find(isWallSit);
  if (!exercise) return;
  const action = button.dataset.wallSitAction;
  if (action === "toggle") toggleWallSitClock(exercise);
  if (action === "end") endWallSitWork(exercise);
  if (action === "confirm") {
    const input = button.closest(".wall-sit").querySelector("[data-wall-sit-actual]");
    if (!confirmWallSitWork(exercise, input.value)) {
      showToast(`Indica entre 1 y ${input.max} segundos realizados.`);
      input.focus();
      return;
    }
  }
  saveState();
  renderSession();
  elements.sessionExerciseList.querySelector(".wall-sit .round-toggle")?.focus({ preventScroll: true });
  if (wallSitView(exercise).phase === "finished") elements.finishWorkoutButton.focus({ preventScroll: true });
}

function roundExerciseHtml(exercise) {
  const index = currentRoundIndex(exercise);
  const completed = exercise.sets.filter((set) => set.done).length;
  const set = exercise.sets[index] || exercise.sets.at(-1);
  const timer = exercise.roundTimer;
  const finished = index < 0;
  const remaining = roundRemaining(exercise);
  return `
    <article class="exercise-card round-exercise" data-session-exercise-id="${escapeAttribute(exercise.id)}">
      <div class="exercise-header"><div><h2>${escapeHtml(exercise.name)}</h2><p>${exercise.sets.length} rondas × ${set.target} seg</p></div><span class="exercise-progress">${completed}/${exercise.sets.length}</span></div>
      <div class="round-fields">
        <label><span>Peso por mano</span><div class="round-input"><input aria-label="Peso por mano" type="number" inputmode="decimal" min="0" step="0.5" value="${escapeAttribute(set.weight)}" data-round-field="weight" ${finished ? "disabled" : ""}><span>kg</span></div></label>
        <label><span>Duración</span><div class="round-input"><input aria-label="Segundos por ronda" type="number" inputmode="numeric" min="1" max="999" value="${set.target}" data-round-field="duration" ${timer || finished ? "disabled" : ""}><span>seg</span></div></label>
        <label><span>Rondas</span><div class="round-input"><input aria-label="Número de rondas" type="number" inputmode="numeric" min="${Math.max(1, completed)}" max="12" value="${exercise.sets.length}" data-round-field="count" ${timer ? "disabled" : ""}></div></label>
      </div>
      <p class="round-previous">${set.previousWeight ? `Anterior: ${escapeHtml(set.previousWeight)} kg por mano` : "Sin peso anterior"}</p>
      <div class="round-segments" style="--round-count: ${exercise.sets.length}" aria-hidden="true">${exercise.sets.map((round, i) => `<span class="${round.done ? "complete" : timer && i === index ? "current" : ""}"></span>`).join("")}</div>
      <p class="round-status" aria-live="polite">${finished ? "Todas las rondas completadas" : `Ronda ${index + 1} de ${exercise.sets.length}`}</p>
      ${finished ? "" : `<div class="round-clock" role="timer" aria-label="Tiempo de ronda">${formatTimer(remaining)}</div>
        <button class="primary-button full round-toggle" type="button" data-round-action="timer" ${remaining === 0 ? "disabled" : ""}>${timer?.running ? "Ⅱ Pausar" : remaining === 0 ? "Tiempo terminado" : timer ? "▶ Continuar" : `▶ Iniciar ronda ${index + 1}`}</button>
        <button class="secondary-button full" type="button" data-round-action="complete">✓ Marcar ronda completada</button>`}
      <button class="text-button round-undo" type="button" data-round-action="undo" ${!completed || timer ? "disabled" : ""}>↶ Deshacer última</button>
      ${completed ? `<details class="round-details"><summary>Ver ${completed} ${completed === 1 ? "ronda completada" : "rondas completadas"}</summary><div class="set-list">${exercise.sets.map((round, i) => round.done ? `<div class="round-completed" data-set-index="${i}"><span>${i + 1}</span><label class="weight-input"><input aria-label="Peso por mano de la ronda ${i + 1}" type="number" inputmode="decimal" min="0" step="0.5" value="${escapeAttribute(round.weight)}" data-session-weight><span>kg/mano</span></label><label class="reps-input"><input aria-label="Segundos de la ronda ${i + 1}" type="number" inputmode="numeric" min="1" max="999" value="${round.reps}" data-session-reps><span>seg</span></label></div>` : "").join("")}</div></details>` : ""}
    </article>`;
}

function roundExerciseFor(target) {
  const article = target.closest("[data-session-exercise-id]");
  return state.activeSession?.exercises.find((exercise) => exercise.id === article?.dataset.sessionExerciseId && isRoundExercise(exercise));
}

function handleRoundChange(event) {
  if (!event.target.matches("[data-round-field]")) return;
  const exercise = roundExerciseFor(event.target);
  if (!exercise) return;
  editPendingRounds(exercise, event.target.dataset.roundField, event.target.value);
  saveState();
  if (event.target.dataset.roundField !== "weight") {
    const article = event.target.closest("[data-session-exercise-id]");
    const index = currentRoundIndex(exercise);
    const set = exercise.sets[index] || exercise.sets.at(-1);
    article.querySelector(".exercise-header p").textContent = `${exercise.sets.length} rondas × ${set.target} seg`;
    article.querySelector(".exercise-progress").textContent = `${exercise.sets.filter((item) => item.done).length}/${exercise.sets.length}`;
    article.querySelector('[data-round-field="count"]').value = exercise.sets.length;
    article.querySelector('[data-round-field="duration"]').value = set.target;
    const segments = article.querySelector(".round-segments");
    segments.style.setProperty("--round-count", exercise.sets.length);
    segments.innerHTML = exercise.sets.map((round) => `<span class="${round.done ? "complete" : ""}"></span>`).join("");
    if (index < 0 || !article.querySelector(".round-clock")) renderSession();
    else {
      article.querySelector(".round-clock").textContent = formatTimer(roundRemaining(exercise));
      article.querySelector(".round-status").textContent = `Ronda ${index + 1} de ${exercise.sets.length}`;
    }
  }
}

function handleRoundClick(event) {
  const button = event.target.closest("[data-round-action]");
  const exercise = button && roundExerciseFor(button);
  if (!exercise) return;
  const action = button.dataset.roundAction;
  if (action === "timer") {
    // Work and rest share the screen, but only one countdown runs at a time.
    state.activeSession.exercises.filter(isRoundExercise).forEach((other) => {
      if (other !== exercise && other.roundTimer?.running) toggleRoundTimer(other);
    });
    const rest = state.activeSession.restTimer;
    if (rest.running) Object.assign(rest, { remaining: effectiveTimerRemaining(rest), running: false, endsAt: null });
    toggleRoundTimer(exercise);
  }
  if (action === "complete" && completeRound(exercise)) startRestTimer();
  if (action === "undo") undoRound(exercise);
  saveState();
  renderSession();
}

function sessionSetHtml(exercise, set, index) {
  const isTime = exercise.measure === "seconds";
  const unit = isTime ? "seg" : "reps";
  const previousParts = [];
  if (!isTime && set.previousWeight) previousParts.push(`${set.previousWeight} kg`);
  if (set.previousReps) previousParts.push(`${set.previousReps} ${unit}`);
  const previous = previousParts.length
    ? `<small class="previous-weight">Anterior ${escapeHtml(previousParts.join(" · "))}</small>`
    : '<small class="previous-weight">Sin referencia anterior</small>';
  const roleTag = isWarmupSet(set) ? `<small class="set-role">${set.extraWarmup ? "Aproximación breve" : "Aproximación · ritmo normal"}</small>` : "";

  return `
    <div class="set-row ${isTime ? "time-row" : ""} ${set.done ? "done" : ""} ${isWarmupSet(set) ? "warmup-row" : ""}" data-set-index="${index}">
      <span class="set-index">${index + 1}</span>
      <div class="set-target">${roleTag}${escapeHtml(formatRange(set.targetMin, set.targetMax, unit))}${previous}</div>
      <label class="reps-input" aria-label="${isTime ? "Segundos" : "Repeticiones"} de la serie ${index + 1}">
        <input type="number" inputmode="numeric" min="0" max="999" step="1" value="${escapeAttribute(set.reps ?? "")}" data-session-reps>
        <span>${unit}</span>
      </label>
      ${isTime ? "" : `
        <label class="weight-input" aria-label="Peso de la serie ${index + 1}">
          <input type="number" inputmode="decimal" min="0" step="0.5" value="${escapeAttribute(set.weight)}" data-session-weight>
          <span>kg</span>
        </label>`}
      <button class="done-button ${set.done ? "done" : ""}" type="button" data-toggle-set aria-label="${set.done ? "Desmarcar" : "Completar"} serie ${index + 1}" aria-pressed="${set.done}">✓</button>
    </div>`;
}

function formatRange(min, max, unit) {
  return min === max ? `${min} ${unit}` : `${min}-${max} ${unit}`;
}

/**
 * Traduce la decisión de progresión a una frase. El motor devuelve datos; el
 * texto se decide aquí para poder cambiarlo sin tocar la lógica.
 */
function progressionHint(progression) {
  if (!progression) return null;
  const weight = progression.suggestedWeight;
  if (progression.action === "increase") {
    return { tone: "up", text: `Toca subir: ${formatNumber(Number(weight))} kg desde ${formatNumber(Number(progression.currentWeight))} kg` };
  }
  if (progression.action === "deload") {
    return { tone: "down", text: `Baja a ${formatNumber(Number(weight))} kg y reconstruye` };
  }
  if (progression.blockedByReadiness) {
    return { tone: "hold", text: "Rango completado, pero hoy no toca subir" };
  }
  if (progression.reason === "progresion-pausada") {
    return { tone: "hold", text: "Progresión en pausa. Puedes omitir el ejercicio." };
  }
  if (progression.reason === "falta-margen") {
    return { tone: "hold", text: "Al tope, pero sin margen confirmado: no se da por hecho" };
  }
  if (progression.reason === "faltan-sesiones-al-tope") {
    const faltan = progression.sessionsRemaining;
    return {
      tone: "hold",
      text: faltan === 1
        ? "Una sesión más con margen y subes peso"
        : `${faltan} sesiones más con margen y subes peso`
    };
  }
  if (progression.style === "tricon") {
    return { tone: "hold", text: `Aproximación a ritmo normal y ${progression.repRange.min} en las dos series de trabajo` };
  }
  if (progression.stale) {
    return { tone: "hold", text: "Tres sesiones iguales: prueba a sumar una repetición" };
  }
  if (progression.reason === "progresando-en-repeticiones") {
    return { tone: "hold", text: `Sube hasta ${progression.repRange.max} antes de tocar el peso` };
  }
  return null;
}

function handleSessionInput(event) {
  if (event.target.matches("[data-wall-sit-height]") && state.activeSession) {
    state.activeSession.wallSitHeightCm = wallSitHeight(event.target.value);
    saveState();
    return;
  }
  if (event.target.matches('[data-round-field="weight"]')) {
    const exercise = roundExerciseFor(event.target);
    if (exercise) { editPendingRounds(exercise, "weight", event.target.value); saveState(); }
    return;
  }
  const isWeight = event.target.matches("[data-session-weight]");
  const isReps = event.target.matches("[data-session-reps]");
  if ((!isWeight && !isReps) || !state.activeSession) return;

  const exerciseElement = event.target.closest("[data-session-exercise-id]");
  const setElement = event.target.closest("[data-set-index]");
  const exercise = state.activeSession.exercises.find((item) => item.id === exerciseElement?.dataset.sessionExerciseId);
  const set = exercise?.sets[Number(setElement?.dataset.setIndex)];
  if (!set) return;

  if (isWeight) {
    set.weight = cleanInputWeight(event.target.value);
  } else {
    const reps = Number.parseInt(event.target.value, 10);
    set.reps = Number.isFinite(reps) && reps > 0 ? Math.min(reps, 999) : null;
  }
  saveState();
}

function handleSessionClick(event) {
  if (event.target.closest("[data-round-action]")) { handleRoundClick(event); return; }
  if (!state.activeSession) return;
  const wallSitButton = event.target.closest("[data-wall-sit-action]");
  if (wallSitButton) { handleWallSitClick(wallSitButton); return; }

  const effortButton = event.target.closest("[data-effort-value]");
  if (effortButton) {
    const exerciseId = effortButton.closest("[data-session-exercise-id]")?.dataset.sessionExerciseId;
    const current = state.activeSession.exercises.find((item) => item.id === exerciseId)?.effort;
    const value = effortButton.dataset.effortValue;
    state = setExerciseEffort(state, exerciseId, current === value ? null : value);
    saveState();
    renderSession();
    return;
  }

  const actionButton = event.target.closest("[data-exercise-action]");
  if (actionButton) {
    const exerciseId = actionButton.closest("[data-session-exercise-id]")?.dataset.sessionExerciseId;
    const action = actionButton.dataset.exerciseAction;
    if (action === "skip") state = toggleExerciseSkipped(state, exerciseId);
    if (action === "accept-increase") state = acceptSuggestedIncrease(state, exerciseId);
    if (action === "accept-second") state = acceptSecondSetAdjustment(state, exerciseId);
    if (action === "mini") state = toggleExtraWarmup(state, exerciseId);
    if (action === "resume") state = resumeExerciseProgression(state, exerciseId);
    saveState();
    renderSession();
    return;
  }

  const button = event.target.closest("[data-toggle-set]");
  if (!button) return;
  const exerciseElement = button.closest("[data-session-exercise-id]");
  const setElement = button.closest("[data-set-index]");
  const exercise = state.activeSession.exercises.find((item) => item.id === exerciseElement?.dataset.sessionExerciseId);
  const set = exercise?.sets[Number(setElement?.dataset.setIndex)];
  if (!set) return;

  set.done = !set.done;
  set.completedAt = set.done ? new Date().toISOString() : null;
  if (set.done) startRestTimer();
  saveState();
  renderSession();
}

function finishWorkout() {
  if (!state.activeSession) return;
  const totals = getSessionTotals(state.activeSession);
  if (!totals.done) {
    showToast("Completa al menos una serie antes de guardar.");
    return;
  }

  state = completeWorkoutSession(state);
  currentView = "history";
  timerCompletionHandled = false;
  saveState();
  render();
  showToast("Entrenamiento guardado.");
  window.scrollTo({ top: 0 });
}

function confirmDiscardWorkout() {
  if (!state.activeSession) return;
  state = discardWorkoutSession(state);
  currentView = "home";
  timerCompletionHandled = false;
  saveState();
  render();
  showToast("Entrenamiento desechado.");
  window.scrollTo({ top: 0 });
}

function startRestTimer() {
  const timer = state.activeSession?.restTimer;
  if (!timer) return;
  const duration = clampNumber(state.settings.restSeconds, 10, 600, 90);
  timer.duration = duration;
  timer.remaining = duration;
  timer.running = true;
  timer.endsAt = Date.now() + duration * 1000;
  timerCompletionHandled = false;
}

function toggleRestTimer() {
  const timer = state.activeSession?.restTimer;
  if (!timer) return;
  if (timer.running) {
    timer.remaining = effectiveTimerRemaining(timer);
    timer.running = false;
    timer.endsAt = null;
  } else {
    if (timer.remaining <= 0) timer.remaining = timer.duration;
    timer.running = true;
    timer.endsAt = Date.now() + timer.remaining * 1000;
    timerCompletionHandled = false;
  }
  saveState();
  renderTimer();
}

function resetRestTimer() {
  const timer = state.activeSession?.restTimer;
  if (!timer) return;
  const duration = clampNumber(state.settings.restSeconds, 10, 600, 90);
  Object.assign(timer, { duration, remaining: duration, running: false, endsAt: null });
  timerCompletionHandled = false;
  saveState();
  renderTimer();
}

function effectiveTimerRemaining(timer) {
  if (!timer?.running || !timer.endsAt) return Math.max(0, Number(timer?.remaining) || 0);
  return Math.max(0, Math.ceil((Number(timer.endsAt) - Date.now()) / 1000));
}

function renderTimer() {
  const timer = state.activeSession?.restTimer;
  if (!timer) return;
  elements.timerDock.hidden = state.activeSession.exercises.some(
    (exercise) => isWallSit(exercise) || (isRoundExercise(exercise) && exercise.roundTimer)
  );
  const remaining = effectiveTimerRemaining(timer);
  elements.timerDisplay.textContent = formatTimer(remaining);
  elements.timerToggleButton.textContent = timer.running ? "Pausar" : remaining === 0 ? "Repetir" : "Iniciar";
}

function tickWallSit() {
  const exercise = state.activeSession?.exercises.find(isWallSit);
  if (!exercise) return;
  const expired = advanceWallSitClock(exercise);
  if (expired) {
    saveState();
    renderSession();
    showToast(expired === "work" ? "Tiempo terminado. Confirma la serie." : "Descanso terminado.");
    if (!document.hidden && navigator.vibrate) navigator.vibrate([120, 80, 120]);
    return;
  }
  const clock = elements.sessionExerciseList.querySelector("[data-wall-sit-clock]");
  if (clock) clock.textContent = formatTimer(wallSitView(exercise).remaining);
}

function tickClocks() {
  const session = state.activeSession;
  if (!session) return;
  tickWallSit();
  session.exercises.filter(isRoundExercise).forEach((exercise) => {
    if (!exercise.roundTimer?.running) return;
    const remaining = roundRemaining(exercise);
    const article = [...elements.sessionExerciseList.children].find((node) => node.dataset.sessionExerciseId === exercise.id);
    const clock = article?.querySelector(".round-clock");
    if (clock) clock.textContent = formatTimer(remaining);
    if (remaining === 0) {
      Object.assign(exercise.roundTimer, { remaining: 0, running: false, endsAt: null });
      saveState();
      renderSession();
      showToast("Ronda terminada. Confirma cuando la hayas completado.");
      if (navigator.vibrate) navigator.vibrate([120, 80, 120]);
    }
  });
  const elapsed = Math.max(0, Math.floor((Date.now() - Date.parse(session.startedAt)) / 1000));
  elements.sessionElapsed.textContent = formatTimer(elapsed, true);
  const timer = session.restTimer;
  if (!timer) return;

  const remaining = effectiveTimerRemaining(timer);
  elements.timerDisplay.textContent = formatTimer(remaining);
  if (timer.running && remaining === 0 && !timerCompletionHandled) {
    timerCompletionHandled = true;
    Object.assign(timer, { remaining: 0, running: false, endsAt: null });
    saveState();
    renderTimer();
    if (navigator.vibrate) navigator.vibrate([120, 80, 120]);
    showToast("Descanso terminado.");
  }
}

function toggleReadinessLayer() {
  const enabled = elements.readinessEnabledInput.checked;
  if (!enabled && state.healthDays.length) {
    const borrar = window.confirm(
      "Readiness desactivado. ¿Borrar también los datos de salud guardados en el dispositivo?"
    );
    if (borrar) {
      state.healthDays = [];
      state.readiness = emptyReadiness();
    }
  }
  state.settings.readinessEnabled = enabled;
  if (enabled) refreshReadinessFromHealth();
  saveState();
  render();
  showToast(enabled ? "Readiness activado." : "Readiness desactivado.");
}

/** Recalcula el score de hoy a partir de los días de salud guardados. */
function refreshReadinessFromHealth() {
  if (!state.settings.readinessEnabled || !state.healthDays?.length) return;
  const today = todayKey();
  const result = computeDailyReadiness(state.healthDays, today)
    || computeDailyReadiness(state.healthDays, state.healthDays.at(-1).date);
  if (!result) return;
  state.readiness = normalizeReadinessPayload(result, state.readiness);
}

/**
 * navigator.clipboard.readText() solo es fiable cuando el contenido lo
 * escribió una página del mismo origen; si viene de una app nativa (el
 * Atajo), WebKit exige un gesto de pegado explícito del sistema, y en una
 * PWA instalada en pantalla de inicio en iOS puede no funcionar en absoluto.
 * Se intenta igualmente por si el contexto lo permite, pero ante cualquier
 * fallo se cae al campo de pegado manual, que usa el gesto nativo de iOS y
 * no depende de esa API.
 */
async function pasteHealthData() {
  if (navigator.clipboard?.readText) {
    try {
      const text = await navigator.clipboard.readText();
      if (text.trim()) {
        ingestHealthDays(parseHealthPayload(text));
        return;
      }
    } catch (error) {
      console.warn("Lectura directa del portapapeles no disponible, se usa pegado manual.", error);
    }
  }
  showPasteFallback();
}

function showPasteFallback() {
  elements.pasteFallback.hidden = false;
  elements.pasteFallbackArea.value = "";
  elements.pasteFallbackArea.focus();
  showToast("Mantén pulsado el campo y elige Pegar.");
}

/** Al pegar se intenta procesar en silencio; si no cuela, queda el botón. */
function handlePasteFallbackInput() {
  if (!elements.pasteFallbackArea.value.trim()) return;
  processPastedHealthText({ quiet: true });
}

function processPastedHealthText({ quiet = false } = {}) {
  const text = elements.pasteFallbackArea.value;
  if (!text.trim()) {
    if (!quiet) showToast("Pega antes el texto del Atajo.");
    return;
  }
  try {
    ingestHealthDays(parseHealthPayload(text));
    elements.pasteFallback.hidden = true;
    elements.pasteFallbackArea.value = "";
  } catch (error) {
    // En silencio mientras se escribe; con aviso si se pidió procesar a mano.
    if (!quiet) {
      console.error("Texto de salud no válido", error);
      showToast("El texto pegado no tiene datos de salud válidos.");
    }
  }
}

async function importHealthFile(event) {
  const file = event.target.files?.[0];
  event.target.value = "";
  if (!file) return;
  try {
    ingestHealthDays(parseHealthPayload(await file.text()));
  } catch (error) {
    console.error("Archivo de salud no válido", error);
    showToast("El archivo no tiene datos de salud válidos.");
  }
}

function ingestHealthDays(days) {
  state.healthDays = normalizeHealthDays(mergeHealthDays(state.healthDays, days));
  refreshReadinessFromHealth();
  saveState();
  renderHome();
  const score = state.readiness?.score;
  const dayLabel = days.length === 1 ? "1 día añadido" : `${days.length} días añadidos`;
  showToast(
    Number.isFinite(score)
      ? `Readiness ${score}. ${dayLabel}.`
      : `${dayLabel}. Aún faltan señales.`
  );
}

function handleReadinessCheckin(event) {
  const field = event.currentTarget.dataset.readinessField;
  const value = event.currentTarget.dataset.value;
  // Solo se ajusta el score de hoy: la interfaz ya impide llegar aquí sin él.
  if (state.readiness.date !== todayKey() || !Number.isFinite(state.readiness.score)) return;
  const nextValue = state.readiness[field] === value ? null : value;
  state.readiness = updateReadinessCheckin(state.readiness, field, nextValue);
  saveState();
  renderReadiness();
}

function renderHistory() {
  const sessions = [...state.history].sort((a, b) => sessionTimestamp(b) - sessionTimestamp(a));
  elements.historyCount.textContent = String(sessions.length);
  elements.historyList.innerHTML = sessions.length
    ? sessions.map(historySessionHtml).join("")
    : '<div class="empty-state">Guarda un entrenamiento para empezar el historial</div>';
  renderProgressOptions();
  renderVolumeSummary();
  if (currentView === "history") requestAnimationFrame(() => {
    renderProgress();
    drawVolumeChart(getWeeklyVolume(state.history));
  });
}

function renderVolumeSummary() {
  const weeks = getWeeklyVolume(state.history, 4);
  const lastWeek = weeks.at(-1);
  elements.volumeSummary.textContent = lastWeek
    ? `${formatNumber(lastWeek.volume)} kg · ${lastWeek.sessions} ${lastWeek.sessions === 1 ? "sesión" : "sesiones"}`
    : "--";
}

function drawVolumeChart(weeks) {
  const canvas = elements.volumeChart;
  const { context, width, height } = prepareCanvas(canvas, 140);
  const padding = { top: 14, right: 12, bottom: 24, left: 12 };
  const plotWidth = width - padding.left - padding.right;
  const plotHeight = height - padding.top - padding.bottom;

  if (!weeks.length) {
    drawEmptyChart(context, width, height, "Guarda sesiones con peso y repeticiones");
    return;
  }

  const max = Math.max(...weeks.map((week) => week.volume), 1);
  const gap = 6;
  // Con una o dos semanas, una barra a todo lo ancho parece un error de dibujo.
  const barWidth = Math.min(56, Math.max(6, plotWidth / weeks.length - gap));
  const usedWidth = weeks.length * barWidth + (weeks.length - 1) * gap;
  const startX = padding.left + Math.max(0, (plotWidth - usedWidth) / 2);

  weeks.forEach((week, index) => {
    const barHeight = (week.volume / max) * plotHeight;
    const x = startX + index * (barWidth + gap);
    const y = padding.top + plotHeight - barHeight;
    context.fillStyle = index === weeks.length - 1 ? "#26735f" : "#a8c4ba";
    context.beginPath();
    context.roundRect(x, y, barWidth, Math.max(barHeight, 2), 3);
    context.fill();
  });

  context.fillStyle = "#68706d";
  context.font = "11px -apple-system, BlinkMacSystemFont, sans-serif";
  context.textAlign = "center";
  const etiqueta = (week) => week.week.replace(/^\d{4}-W/, "sem ");
  context.fillText(etiqueta(weeks[0]), startX + barWidth / 2, height - 7);
  if (weeks.length > 1) {
    context.fillText(etiqueta(weeks.at(-1)), startX + usedWidth - barWidth / 2, height - 7);
  }
}

function historySessionHtml(session) {
  const totals = getSessionTotals(session);
  const readiness = Number.isFinite(session.readiness?.score)
    ? `<span>Readiness ${session.readiness.score}</span>`
    : "";
  const volume = getSessionVolume(session);
  const volumeLabel = volume ? ` · ${formatNumber(volume)} kg` : "";
  return `
    <details class="history-card">
      <summary>
        <div>
          <strong>${escapeHtml(session.routineName)}</strong>
          <p>${escapeHtml(formatDate(session.completedAt))} · ${formatDuration(session.durationSeconds)}${volumeLabel}</p>
        </div>
        <div class="history-score">${totals.done}/${totals.total}${readiness}</div>
      </summary>
      <div class="history-detail">
        ${(session.exercises || []).map((exercise) => historyExerciseHtml(exercise, session.wallSitHeightCm)).join("")}
      </div>
    </details>`;
}

function historyExerciseHtml(exercise, height) {
  const unit = exercise.measure === "seconds" ? "seg" : "reps";
  const first = exercise.sets[0];
  const range = first ? formatRange(first.targetMin, first.targetMax, unit) : "";
  return `
    <div class="history-exercise">
      <strong>${escapeHtml(exercise.name)}</strong>
      <p>${exercise.sets.length} ${isRoundExercise(exercise) ? "rondas" : "series"} · objetivo ${escapeHtml(range)}</p>
      ${isWallSit(exercise) && height != null ? `<p>Altura de los glúteos al suelo · ${formatNumber(height)} cm</p>` : ""}
      <div class="history-set-list">
        ${exercise.sets.map((set, index) => {
          // Se muestra lo realizado; el historial anterior a V3 no lo registró.
          const done = set.reps ? `${set.reps} ${unit}` : `? ${unit}`;
          const value = isRoundExercise(exercise)
            ? `${set.weight || "--"} kg/mano · ${done}`
            : exercise.measure === "seconds"
            ? done
            : `${set.weight || "--"} kg · ${done}`;
          return `<span class="${set.done ? "done" : ""}">${isWarmupSet(set) ? "Aprox." : index + 1}: ${escapeHtml(value)}</span>`;
        }).join("")}
      </div>
    </div>`;
}

function renderProgressOptions() {
  const exercises = new Map();
  for (const routine of state.routines) {
    for (const exercise of routine.exercises) {
      exercises.set(exercise.id, { key: exercise.id, name: exercise.name, routineName: routine.name });
    }
  }
  for (const session of state.history) {
    for (const exercise of session.exercises || []) {
      const key = exercise.templateExerciseId || normalizeName(exercise.name);
      if (!exercises.has(key)) exercises.set(key, { key, name: exercise.name, routineName: session.routineName });
    }
  }

  const options = [...exercises.values()].sort((a, b) => a.name.localeCompare(b.name, "es"));
  const nameCounts = options.reduce((counts, option) => {
    const name = normalizeName(option.name);
    counts.set(name, (counts.get(name) || 0) + 1);
    return counts;
  }, new Map());
  options.forEach((option) => {
    option.label = nameCounts.get(normalizeName(option.name)) > 1 && option.routineName
      ? option.name + " · " + option.routineName
      : option.name;
  });
  if (!options.some((option) => option.key === progressExerciseKey)) {
    const latestExercise = getLatestSession(state.history)?.exercises?.find((exercise) =>
      exercise.sets?.some((set) => set.done)
    );
    const latestKey = latestExercise?.templateExerciseId || normalizeName(latestExercise?.name);
    progressExerciseKey = options.find((option) => option.key === latestKey)?.key
      || options.find((option) => getExerciseProgress(state.history, option.key).length)?.key
      || options[0]?.key
      || "";
  }
  elements.progressExerciseSelect.innerHTML = options.length
    ? options.map((option) => `<option value="${escapeAttribute(option.key)}" ${option.key === progressExerciseKey ? "selected" : ""}>${escapeHtml(option.label)}</option>`).join("")
    : '<option value="">Sin ejercicios</option>';
}

function renderProgress() {
  const points = progressExerciseKey ? getExerciseProgress(state.history, progressExerciseKey) : [];
  const latest = points.at(-1);
  const record = points.length ? points.reduce((best, point) => point.value > best.value ? point : best) : null;
  elements.progressLatest.textContent = latest ? formatProgressValue(latest) : "--";
  elements.progressRecord.textContent = record ? formatProgressValue(record) : "--";
  drawProgressChart(points);
}

function prepareCanvas(canvas, height) {
  const rect = canvas.getBoundingClientRect();
  const width = Math.max(280, Math.round(rect.width || 320));
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  const context = canvas.getContext("2d");
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, width, height);
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, width, height);
  return { context, width, height };
}

function drawEmptyChart(context, width, height, message) {
  context.fillStyle = "#68706d";
  context.font = "13px -apple-system, BlinkMacSystemFont, sans-serif";
  context.textAlign = "center";
  context.fillText(message, width / 2, height / 2 + 4);
}

function drawProgressChart(points) {
  const { context, width, height } = prepareCanvas(elements.progressChart, 168);

  const padding = { top: 16, right: 12, bottom: 28, left: 12 };
  const plotWidth = width - padding.left - padding.right;
  const plotHeight = height - padding.top - padding.bottom;
  context.strokeStyle = "#e1e5e1";
  context.lineWidth = 1;
  for (let row = 0; row <= 3; row += 1) {
    const y = padding.top + (plotHeight / 3) * row;
    context.beginPath();
    context.moveTo(padding.left, y);
    context.lineTo(width - padding.right, y);
    context.stroke();
  }

  if (!points.length) {
    drawEmptyChart(context, width, height, "Completa series para ver tu evolución");
    return;
  }

  const values = points.map((point) => point.value);
  let min = Math.min(...values);
  let max = Math.max(...values);
  if (min === max) {
    min = Math.max(0, min - Math.max(1, min * 0.1));
    max += Math.max(1, max * 0.1);
  }
  const coordinates = points.map((point, index) => ({
    x: points.length === 1 ? width / 2 : padding.left + (plotWidth * index) / (points.length - 1),
    y: padding.top + plotHeight - ((point.value - min) / (max - min)) * plotHeight
  }));

  context.strokeStyle = "#26735f";
  context.lineWidth = 2.5;
  context.lineJoin = "round";
  context.beginPath();
  coordinates.forEach((point, index) => index ? context.lineTo(point.x, point.y) : context.moveTo(point.x, point.y));
  context.stroke();
  coordinates.forEach((point) => {
    context.beginPath();
    context.fillStyle = "#ffffff";
    context.strokeStyle = "#26735f";
    context.lineWidth = 2;
    context.arc(point.x, point.y, 4, 0, Math.PI * 2);
    context.fill();
    context.stroke();
  });

  context.fillStyle = "#68706d";
  context.font = "11px -apple-system, BlinkMacSystemFont, sans-serif";
  context.textAlign = "left";
  context.fillText(formatShortDate(points[0].date), padding.left, height - 7);
  if (points.length > 1) {
    context.textAlign = "right";
    context.fillText(formatShortDate(points.at(-1).date), width - padding.right, height - 7);
  }
}

function renderRoutines() {
  if (!state.routines.some((routine) => routine.id === editorRoutineId)) {
    editorRoutineId = state.settings.selectedRoutineId || state.routines[0]?.id || "";
  }
  const routine = state.routines.find((item) => item.id === editorRoutineId);
  const suggestedId = getSuggestedRoutineId(state);
  elements.editorRoutineSelector.innerHTML = routineSelectorHtml(
    state.routines,
    editorRoutineId,
    suggestedId,
    "editor-routine"
  );
  elements.editorRoutineName.textContent = routine?.name || "Sin rutina";
  const isWallSitRoutine = routine?.id === WALL_SIT_ROUTINE_ID;
  elements.renameRoutineButton.hidden = isWallSitRoutine;
  elements.deleteRoutineButton.hidden = isWallSitRoutine;
  elements.addExerciseForm.hidden = isWallSitRoutine;
  elements.editableExerciseList.innerHTML = routine?.exercises.length
    ? routine.exercises.map((exercise, index) => editableExerciseHtml(exercise, index, routine.exercises.length)).join("")
    : '<div class="empty-state">Añade el primer ejercicio de esta rutina</div>';
  elements.deleteRoutineButton.disabled = state.routines.length <= 1;
}

function editableExerciseHtml(exercise, index, total) {
  if (isWallSit(exercise)) return `<article class="edit-exercise">
    <strong>${escapeHtml(exercise.name)}</strong>
    <p>${wallSitPlan(exercise.setCount, exercise.targetMax)}</p>
    <p>Puedes ajustar el tiempo de trabajo al empezar la sesión.</p>
  </article>`;
  if (isRoundExercise(exercise)) return editableRoundExerciseHtml(exercise, index, total);
  return `
    <article class="edit-exercise" data-template-exercise-id="${escapeAttribute(exercise.id)}">
      <div class="edit-exercise-header">
        <input type="text" value="${escapeAttribute(exercise.name)}" data-edit-field="name" aria-label="Nombre del ejercicio">
        <div class="reorder-actions">
          <button type="button" data-edit-action="move-up" aria-label="Subir ejercicio" ${index === 0 ? "disabled" : ""}>↑</button>
          <button type="button" data-edit-action="move-down" aria-label="Bajar ejercicio" ${index === total - 1 ? "disabled" : ""}>↓</button>
        </div>
      </div>
      <div class="form-grid two-columns">
        <label><span>Series</span><input type="number" min="1" max="12" value="${exercise.setCount}" data-edit-field="setCount"></label>
        <label><span>Unidad</span><select data-edit-field="measure"><option value="reps" ${exercise.measure === "reps" ? "selected" : ""}>Reps</option><option value="seconds" ${exercise.measure === "seconds" ? "selected" : ""}>Seg</option></select></label>
      </div>
      <label>
        <span>Tipo de serie</span>
        <select data-edit-field="style">
          <option value="tricon" ${exercise.style === "tricon" ? "selected" : ""}>TRICON · repeticiones fijas</option>
          <option value="volumen" ${exercise.style === "volumen" ? "selected" : ""}>Volumen · sube repeticiones y luego peso</option>
        </select>
      </label>
      <div class="form-grid two-columns" data-range-fields ${exercise.style === "tricon" ? "hidden" : ""}>
        <label><span>Mín.</span><input type="number" min="1" max="999" value="${exercise.targetMin}" data-edit-field="targetMin"></label>
        <label><span>Máx.</span><input type="number" min="1" max="999" value="${exercise.targetMax}" data-edit-field="targetMax"></label>
      </div>
      <label data-fixed-field ${exercise.style === "tricon" ? "" : "hidden"}>
        <span>Repeticiones</span>
        <input type="number" min="1" max="999" value="${exercise.targetMin}" data-edit-field="fixedReps">
      </label>
      <div class="form-grid two-columns">
        <label class="edit-weight" ${exercise.measure === "seconds" ? "hidden" : ""}>
          <span>Peso inicial (kg)</span>
          <input type="number" inputmode="decimal" min="0" step="0.5" value="${escapeAttribute(exercise.defaultWeight)}" data-edit-field="defaultWeight">
        </label>
        <label>
          <span>Subida (${exercise.measure === "seconds" ? "seg" : "kg"})</span>
          <input type="number" inputmode="numeric" min="1" step="1" value="${escapeAttribute(exercise.increment)}" data-edit-field="increment">
        </label>
      </div>
      <div class="edit-exercise-actions">
        <button class="secondary-button" type="button" data-edit-action="save">Guardar</button>
        <button class="danger-button" type="button" data-edit-action="remove">Quitar</button>
      </div>
    </article>`;
}

function editableRoundExerciseHtml(exercise, index, total) {
  return `<article class="edit-exercise" data-template-exercise-id="${escapeAttribute(exercise.id)}">
    <div class="edit-exercise-header"><input type="text" value="${escapeAttribute(exercise.name)}" data-edit-field="name" aria-label="Nombre del ejercicio"><div class="reorder-actions"><button type="button" data-edit-action="move-up" aria-label="Subir ejercicio" ${index === 0 ? "disabled" : ""}>↑</button><button type="button" data-edit-action="move-down" aria-label="Bajar ejercicio" ${index === total - 1 ? "disabled" : ""}>↓</button></div></div>
    <div class="form-grid two-columns"><label><span>Rondas</span><input type="number" min="1" max="12" value="${exercise.setCount}" data-edit-field="setCount"></label><label><span>Segundos por ronda</span><input type="number" min="1" max="999" value="${exercise.targetMin}" data-edit-field="duration"></label></div>
    <label><span>Peso inicial por mano (kg)</span><input type="number" inputmode="decimal" min="0" step="0.5" value="${escapeAttribute(exercise.defaultWeight)}" data-edit-field="defaultWeight"></label>
    <div class="edit-exercise-actions"><button class="secondary-button" type="button" data-edit-action="save">Guardar</button><button class="danger-button" type="button" data-edit-action="remove">Quitar</button></div>
  </article>`;
}

function handleEditorRoutineSelection(event) {
  const button = event.target.closest("[data-routine-id]");
  if (!button) return;
  editorRoutineId = button.dataset.routineId;
  renderRoutines();
}

function addRoutine() {
  const name = window.prompt("Nombre de la nueva rutina", `Rutina ${state.routines.length + 1}`)?.trim();
  if (!name) return;
  const routine = { id: createId(), name: name.slice(0, 60), exercises: [] };
  state.routines.push(routine);
  editorRoutineId = routine.id;
  state.settings.selectedRoutineId = routine.id;
  saveState();
  render();
  showToast("Rutina añadida.");
}

function renameRoutine() {
  const routine = currentEditorRoutine();
  if (!routine) return;
  const name = window.prompt("Nombre de la rutina", routine.name)?.trim();
  if (!name) return;
  routine.name = name.slice(0, 60);
  saveState();
  render();
}

function deleteRoutine() {
  const routine = currentEditorRoutine();
  if (!routine || state.routines.length <= 1) return;
  if (!window.confirm(`¿Eliminar ${routine.name}? El historial guardado se conservará.`)) return;
  state.routines = state.routines.filter((item) => item.id !== routine.id);
  editorRoutineId = state.routines[0].id;
  if (state.settings.selectedRoutineId === routine.id) {
    state.settings.selectedRoutineId = getSuggestedRoutineId(state) || editorRoutineId;
  }
  saveState();
  render();
  showToast("Rutina eliminada.");
}

function handleRoutineEditorChange(event) {
  const article = event.target.closest("[data-template-exercise-id]");
  if (!article) return;

  if (event.target.matches('[data-edit-field="measure"]')) {
    const weightLabel = article.querySelector(".edit-weight");
    if (weightLabel) weightLabel.hidden = event.target.value === "seconds";
  }
  if (event.target.matches('[data-edit-field="style"]')) {
    const tricon = event.target.value === "tricon";
    article.querySelector("[data-range-fields]").hidden = tricon;
    article.querySelector("[data-fixed-field]").hidden = !tricon;
  }
}

function handleRoutineEditorClick(event) {
  const button = event.target.closest("[data-edit-action]");
  if (!button) return;
  const routine = currentEditorRoutine();
  const article = button.closest("[data-template-exercise-id]");
  const exerciseIndex = routine?.exercises.findIndex((item) => item.id === article?.dataset.templateExerciseId) ?? -1;
  if (!routine || exerciseIndex < 0) return;
  const action = button.dataset.editAction;

  if (action === "move-up" && exerciseIndex > 0) {
    [routine.exercises[exerciseIndex - 1], routine.exercises[exerciseIndex]] = [routine.exercises[exerciseIndex], routine.exercises[exerciseIndex - 1]];
  } else if (action === "move-down" && exerciseIndex < routine.exercises.length - 1) {
    [routine.exercises[exerciseIndex + 1], routine.exercises[exerciseIndex]] = [routine.exercises[exerciseIndex], routine.exercises[exerciseIndex + 1]];
  } else if (action === "remove") {
    if (!window.confirm(`¿Quitar ${routine.exercises[exerciseIndex].name} de la plantilla?`)) return;
    routine.exercises.splice(exerciseIndex, 1);
  } else if (action === "save") {
    const values = Object.fromEntries(
      [...article.querySelectorAll("[data-edit-field]")].map((input) => [input.dataset.editField, input.value])
    );
    const name = values.name.trim();
    if (!name) {
      showToast("El ejercicio necesita un nombre.");
      return;
    }
    if (isRoundExercise(routine.exercises[exerciseIndex])) {
      const duration = clampNumber(values.duration, 1, 999, 30);
      Object.assign(routine.exercises[exerciseIndex], {
        name: name.slice(0, 80), setCount: clampNumber(values.setCount, 1, 12, 6),
        targetMin: duration, targetMax: duration, defaultWeight: cleanInputWeight(values.defaultWeight)
      });
      saveState();
      renderRoutines();
      showToast("Ejercicio actualizado.");
      return;
    }
    const measure = values.measure === "seconds" ? "seconds" : "reps";
    const style = values.style === "tricon" ? "tricon" : "volumen";
    const increment = Number(values.increment);
    // TRICON no tiene rango: mínimo y máximo son el mismo número.
    const targetMin = style === "tricon"
      ? clampNumber(values.fixedReps, 1, 999, EXERCISE_STYLES.tricon.reps)
      : clampNumber(values.targetMin, 1, 999, EXERCISE_STYLES.volumen.repsMin);
    routine.exercises[exerciseIndex] = {
      ...routine.exercises[exerciseIndex],
      name: name.slice(0, 80),
      setCount: clampNumber(values.setCount, 1, 12, 3),
      style,
      targetMin,
      targetMax: style === "tricon"
        ? targetMin
        : clampNumber(values.targetMax, targetMin, 999, defaultVolumeRange(targetMin, measure).max),
      measure,
      increment: Number.isFinite(increment) && increment > 0
        ? measure === "reps" ? Math.max(1, Math.floor(increment)) : increment
        : defaultIncrement({ name, measure }),
      defaultWeight: measure === "seconds" ? "" : cleanInputWeight(values.defaultWeight)
    };
    showToast("Ejercicio actualizado.");
  } else {
    return;
  }

  saveState();
  renderRoutines();
}

function addExercise(event) {
  event.preventDefault();
  const routine = currentEditorRoutine();
  if (!routine) return;
  const name = elements.exerciseNameInput.value.trim();
  if (!name) return;
  const measure = elements.exerciseMeasureInput.value === "seconds" ? "seconds" : "reps";
  const style = elements.exerciseStyleInput.value === "tricon" ? "tricon" : "volumen";
  const targetMin = style === "tricon"
    ? EXERCISE_STYLES.tricon.reps
    : clampNumber(elements.exerciseTargetMinInput.value, 1, 999, EXERCISE_STYLES.volumen.repsMin);
  routine.exercises.push({
    id: createId(),
    name: name.slice(0, 80),
    setCount: clampNumber(elements.exerciseSetsInput.value, 1, 12, 3),
    style,
    targetMin,
    targetMax: style === "tricon"
      ? targetMin
      : clampNumber(elements.exerciseTargetMaxInput.value, targetMin, 999, defaultVolumeRange(targetMin, measure).max),
    measure,
    increment: defaultIncrement({ name, measure }),
    defaultWeight: measure === "seconds" ? "" : cleanInputWeight(elements.exerciseWeightInput.value)
  });
  saveState();
  elements.addExerciseForm.reset();
  elements.exerciseSetsInput.value = "3";
  elements.exerciseTargetMinInput.value = "10";
  elements.exerciseTargetMaxInput.value = "12";
  updateAddExerciseFields();
  renderRoutines();
  showToast("Ejercicio añadido.");
}

function updateAddExerciseFields() {
  elements.exerciseWeightLabel.hidden = elements.exerciseMeasureInput.value === "seconds";
  const tricon = elements.exerciseStyleInput.value === "tricon";
  elements.exerciseTargetMinInput.closest("label").hidden = tricon;
  elements.exerciseTargetMaxInput.closest("label").hidden = tricon;
}

function currentEditorRoutine() {
  return state.routines.find((routine) => routine.id === editorRoutineId);
}

function openSettings() {
  elements.restSecondsInput.value = String(state.settings.restSeconds);
  elements.readinessEnabledInput.checked = Boolean(state.settings.readinessEnabled);
  renderBackupHint();
  openDialog(elements.settingsDialog);
}

function saveSettings() {
  const restSeconds = clampNumber(elements.restSecondsInput.value, 10, 600, state.settings.restSeconds);
  state.settings.restSeconds = restSeconds;
  if (state.activeSession && !state.activeSession.restTimer.running) {
    state.activeSession.restTimer.duration = restSeconds;
    state.activeSession.restTimer.remaining = restSeconds;
  }
  saveState();
  if (state.activeSession) renderTimer();
}

function backupJson() {
  return JSON.stringify({
    ...cloneData(state),
    exportedAt: new Date().toISOString(),
    app: "Gym Tracker"
  }, null, 2);
}

function backupFile() {
  return new File([backupJson()], `gym-tracker-${todayKey()}.json`, { type: "application/json" });
}

/** Comparte donde se puede (iPhone) y descarga donde no (escritorio). */
async function shareBackup() {
  const file = backupFile();
  try {
    if (navigator.share && (!navigator.canShare || navigator.canShare({ files: [file] }))) {
      await navigator.share({ title: "Copia de Gym Tracker", files: [file] });
      markBackupDone();
      return;
    }
    downloadFile(file);
    markBackupDone();
    showToast("Copia descargada.");
  } catch (error) {
    if (error.name !== "AbortError") showToast("No se pudo compartir la copia.");
  }
}

/** Una fila por serie completada: legible en cualquier hoja de cálculo. */
function historyCsv() {
  const rows = [[
    "fecha", "rutina", "ejercicio", "medida", "serie",
    "objetivo_min", "objetivo_max", "realizado", "peso_kg", "volumen_kg", "readiness"
  ]];

  for (const session of [...state.history].sort((a, b) => sessionTimestamp(a) - sessionTimestamp(b))) {
    const date = (session.completedAt || "").slice(0, 10);
    const readiness = Number.isFinite(session.readiness?.score) ? session.readiness.score : "";
    for (const exercise of session.exercises || []) {
      exercise.sets.forEach((set, index) => {
        if (!set.done || isWarmupSet(set)) return;
        const weight = Number(set.weight);
        const reps = Number(set.reps);
        const volume = exercise.measure === "seconds" || !Number.isFinite(weight) || !Number.isFinite(reps)
          ? ""
          : Math.round(weight * reps);
        rows.push([
          date, session.routineName, exercise.name, exercise.measure, index + 1,
          set.targetMin ?? "", set.targetMax ?? "", set.reps ?? "", set.weight ?? "", volume, readiness
        ]);
      });
    }
  }

  return rows.map((row) => row.map(csvCell).join(",")).join("\n");
}

function csvCell(value) {
  const text = String(value ?? "");
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function downloadCsv() {
  if (!state.history.length) {
    showToast("Aún no hay sesiones que exportar.");
    return;
  }
  downloadFile(new File([historyCsv()], `gym-tracker-${todayKey()}.csv`, { type: "text/csv" }));
  showToast("CSV descargado.");
}

function markBackupDone() {
  state.settings.lastBackupAt = new Date().toISOString();
  saveState();
  renderBackupHint();
}

const BACKUP_REMINDER_DAYS = 30;

function renderBackupHint() {
  if (!state.history.length) {
    elements.backupHint.hidden = true;
    return;
  }
  const last = Date.parse(state.settings.lastBackupAt || "");
  const days = Number.isFinite(last)
    ? Math.floor((Date.now() - last) / 86400000)
    : null;

  if (days === null) {
    elements.backupHint.hidden = false;
    elements.backupHint.textContent = "Nunca has guardado una copia. Los datos viven solo en este dispositivo.";
    return;
  }
  elements.backupHint.hidden = days < BACKUP_REMINDER_DAYS;
  elements.backupHint.textContent = `Última copia hace ${days} días.`;
}

function downloadFile(file) {
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = file.name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function importBackup(event) {
  const file = event.target.files?.[0];
  event.target.value = "";
  if (!file) return;
  try {
    const imported = normalizeState(JSON.parse(await file.text()));
    if (!window.confirm("¿Sustituir los datos actuales por esta copia?")) return;
    state = imported;
    elements.restSecondsInput.value = String(imported.settings.restSeconds);
    elements.readinessEnabledInput.checked = Boolean(imported.settings.readinessEnabled);
    editorRoutineId = state.settings.selectedRoutineId;
    currentView = state.activeSession ? "session" : "home";
    saveState();
    if (elements.settingsDialog.open) elements.settingsDialog.close();
    render();
    showToast("Copia importada.");
  } catch (error) {
    console.error("Copia no válida", error);
    showToast("El archivo no es una copia válida.");
  }
}

function routineSelectorHtml(routines, selectedId, suggestedId, source) {
  return routines.map((routine) => `
    <button class="routine-button ${routine.id === selectedId ? "active" : ""} ${routine.id === suggestedId ? "suggested" : ""}"
      type="button" data-routine-id="${escapeAttribute(routine.id)}" data-source="${source}"
      aria-pressed="${routine.id === selectedId}" title="${escapeAttribute(routine.name)}">
      ${escapeHtml(shortRoutineName(routine.name))}
    </button>`).join("");
}

function processServiceWorker(registration) {
  if (registration.waiting) showServiceWorkerUpdate(registration.waiting);
  registration.addEventListener("updatefound", () => {
    const worker = registration.installing;
    worker?.addEventListener("statechange", () => {
      if (worker.state === "installed" && navigator.serviceWorker.controller) {
        showServiceWorkerUpdate(worker);
      }
    });
  });
}

async function registerServiceWorker() {
  if (!("serviceWorker" in navigator) || !window.isSecureContext) return;
  try {
    const registration = await navigator.serviceWorker.register("./service-worker.js");
    processServiceWorker(registration);
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (reloadingForUpdate) return;
      reloadingForUpdate = true;
      window.location.reload();
    });
  } catch (error) {
    console.warn("Service worker no disponible", error);
  }
}

function showServiceWorkerUpdate(worker) {
  waitingServiceWorker = worker;
  elements.updateToast.hidden = false;
  window.setTimeout(() => {
    if (waitingServiceWorker === worker) elements.updateToast.hidden = true;
  }, 8000);
}

function applyServiceWorkerUpdate() {
  waitingServiceWorker?.postMessage({ type: "SKIP_WAITING" });
}

function openDialog(dialog) {
  if (typeof dialog.showModal === "function") dialog.showModal();
  else dialog.setAttribute("open", "");
}

function showToast(message) {
  clearTimeout(toastTimeout);
  elements.appToast.textContent = message;
  elements.appToast.hidden = false;
  toastTimeout = setTimeout(() => {
    elements.appToast.hidden = true;
  }, 2800);
}

function formatRecord(record) {
  return record.measure === "seconds"
    ? `${formatNumber(record.value)} seg`
    : `${formatNumber(record.value)} kg · ${formatNumber(record.target)} reps`;
}

function formatProgressValue(point) {
  return point.measure === "seconds" ? `${formatNumber(point.value)} seg` : `${formatNumber(point.value)} kg`;
}

function formatDate(value) {
  const date = parseDate(value);
  return Number.isNaN(date.getTime()) ? "Fecha desconocida" : dateFormatter.format(date);
}

function formatShortDate(value) {
  const date = parseDate(value);
  return Number.isNaN(date.getTime()) ? "" : new Intl.DateTimeFormat("es-ES", { day: "numeric", month: "short" }).format(date);
}

function formatClockTime(value) {
  const date = parseDate(value);
  return Number.isNaN(date.getTime()) ? "" : new Intl.DateTimeFormat("es-ES", { hour: "2-digit", minute: "2-digit" }).format(date);
}

function parseDate(value) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(value || ""))) return new Date(`${value}T12:00:00`);
  return new Date(value);
}

function formatDuration(seconds) {
  const safe = Math.max(0, Number(seconds) || 0);
  const minutes = Math.round(safe / 60);
  if (minutes < 1) return "<1 min";
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

function formatTimer(seconds, allowHours = false) {
  const safe = Math.max(0, Math.floor(Number(seconds) || 0));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const remainder = safe % 60;
  if (allowHours && hours) return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`;
  return `${String(hours * 60 + minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`;
}

function formatNumber(value) {
  return new Intl.NumberFormat("es-ES", { maximumFractionDigits: 2 }).format(Number(value) || 0);
}

function shortRoutineName(name) {
  const match = String(name).match(/^rutina\s+(.+)$/i);
  return match ? match[1] : name;
}

function sessionTimestamp(session) {
  return Date.parse(session?.completedAt || session?.date || session?.startedAt || 0) || 0;
}

function cleanInputWeight(value) {
  const normalized = String(value ?? "").trim().replace(",", ".");
  if (!normalized) return "";
  const number = Number(normalized);
  return Number.isFinite(number) && number >= 0 ? String(number) : "";
}

function clampNumber(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, Math.round(number)));
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function escapeAttribute(value) {
  return escapeHtml(value);
}

document.title = "Gym Tracker";
elements.todayLabel.textContent = weekdayFormatter.format(new Date());
