/* global KillerEngine, KILLER_PUZZLES */
(function () {
  "use strict";

  const E = window.KillerEngine;
  const RAW_PUZZLES = window.KILLER_PUZZLES || [];
  const STORAGE_KEY = "killer-sudoku-classroom-v1";
  const DIFFICULTY_ORDER = ["入门", "进阶", "挑战"];
  const DIFFICULTY_NOTES = {
    入门: "充足的起点与轻巧的笼子，先熟悉规则。",
    进阶: "起点减少，开始真正用笼子与 45 法则推理。",
    挑战: "起点很少，留给耐心和推理。",
  };
  const MAX_LOGS = 120;
  const MAX_UNDO = 160;
  const TOAST_MS = 3000;
  const COMPACT_CHROME_MEDIA =
    "(max-width: 940px), (orientation: landscape) and (any-pointer: coarse)";
  const SIDE_PAD_MEDIA =
    "(orientation: landscape) and (any-pointer: coarse), " +
    "(min-width: 1100px) and (orientation: landscape) and (any-pointer: fine)";
  if (!E || !RAW_PUZZLES.length) {
    document.body.innerHTML =
      '<div style="padding:40px;font-family:sans-serif;line-height:1.7">游戏数据没有加载成功。请确认 data.js 与 index.html 在同一个文件夹中。</div>';
    return;
  }

  const puzzles = RAW_PUZZLES.map((raw, index) => {
    const puzzle = E.buildPuzzle(raw);
    puzzle.order = index;
    return puzzle;
  });
  const puzzleById = new Map(puzzles.map((puzzle) => [puzzle.id, puzzle]));
  const puzzleGroups = DIFFICULTY_ORDER.map((level) => ({
    level,
    puzzles: puzzles.filter((puzzle) => puzzle.difficulty === level),
  }));

  const $ = (id) => document.getElementById(id);
  const ui = {
    board: $("board"),
    givenSummary: $("givenSummary"),
    cageSummary: $("cageSummary"),
    puzzleTitle: $("puzzleTitle"),
    puzzleNumber: $("puzzleNumber"),
    mobilePuzzleLabel: $("mobilePuzzleLabel"),
    difficultyBadge: $("difficultyBadge"),
    timerText: $("timerText"),
    progressText: $("progressText"),
    progressFill: $("progressFill"),
    mistakeCount: $("mistakeCount"),
    hintCount: $("hintCount"),
    numberPad: $("numberPad"),
    notesToggle: $("notesToggle"),
    digitModeBtn: $("digitModeBtn"),
    boardModeBadge: $("boardModeBadge"),
    eraseBtn: $("eraseBtn"),
    undoBtn: $("undoBtn"),
    selectionReadout: $("selectionReadout"),
    playBody: document.querySelector(".play-body"),
    boardFrame: document.querySelector(".board-frame"),
    inputArea: document.querySelector(".input-area"),
    gameHeading: $("gameHeading"),
    gameHeadingSide: $("gameHeadingSide"),
    playToolbarRight: $("playToolbarRight"),
    coachCard: $("coachCard"),
    coachState: $("coachState"),
    hintIdle: $("hintIdle"),
    hintResult: $("hintResult"),
    hintBtn: $("hintBtn"),
    hintBtnLabel: $("hintBtnLabel"),
    coachFootnote: $("coachFootnote"),
    quickHintBtn: $("quickHintBtn"),
    logTab: $("logTab"),
    manualTab: $("manualTab"),
    logPanel: $("logPanel"),
    manualPanel: $("manualPanel"),
    logList: $("logList"),
    logEmpty: $("logEmpty"),
    logCount: $("logCount"),
    restartBtn: $("restartBtn"),
    nextPuzzleBtn: $("nextPuzzleBtn"),
    puzzleBookBtn: $("puzzleBookBtn"),
    tutorialOpenBtn: $("tutorialOpenBtn"),
    tutorialDialog: $("tutorialDialog"),
    tutorialStage: $("tutorialStage"),
    tutorialProgress: $("tutorialProgress"),
    tutorialCount: $("tutorialCount"),
    tutorialPrevBtn: $("tutorialPrevBtn"),
    tutorialNextBtn: $("tutorialNextBtn"),
    tutorialCloseBtn: $("tutorialCloseBtn"),
    tutorialSkipBtn: $("tutorialSkipBtn"),
    puzzleBookDialog: $("puzzleBookDialog"),
    puzzleBookCloseBtn: $("puzzleBookCloseBtn"),
    puzzleGroups: $("puzzleGroups"),
    completionDialog: $("completionDialog"),
    completionTitle: $("completionTitle"),
    completionTime: $("completionTime"),
    completionHints: $("completionHints"),
    completionMistakes: $("completionMistakes"),
    completionStayBtn: $("completionStayBtn"),
    completionNextBtn: $("completionNextBtn"),
    confettiCanvas: $("confettiCanvas"),
    confirmDialog: $("confirmDialog"),
    confirmTitle: $("confirmTitle"),
    confirmText: $("confirmText"),
    confirmCancelBtn: $("confirmCancelBtn"),
    confirmAcceptBtn: $("confirmAcceptBtn"),
    toast: $("toast"),
    brand: document.querySelector(".brand"),
  };

  let cellEls = [];
  let numKeyEls = [];
  let activeCageHalo = null;
  let activeCageOutline = null;
  let cageSumEls = new Map();
  let toastTimer = null;
  let tutorialPage = 0;
  let pendingConfirm = null;
  let confettiFrame = 0;
  let completionTimer = null;
  let boardSquareFrame = 0;
  let boardResizeObserver = null;

  const state = {
    puzzle: null,
    board: new Array(81).fill(0),
    notes: new Array(81).fill(0),
    selected: null,
    noteMode: false,
    undoStack: [],
    logs: [],
    mistakes: 0,
    hintsUsed: 0,
    elapsedMs: 0,
    timerStarted: false,
    runningSince: null,
    solved: false,
    hint: null,
    hintStale: false,
    analyzing: false,
  };
  let analysisTimer = 0;
  let analysisToken = 0;

  let store = readStore();

  /* ------------------------------------------------------------------ */
  /* Storage                                                            */
  /* ------------------------------------------------------------------ */

  function readStore() {
    const fallback = { activePuzzleId: null, saves: {}, tutorialSeen: false };
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") return fallback;
      return {
        activePuzzleId:
          typeof parsed.activePuzzleId === "string" ? parsed.activePuzzleId : null,
        saves: parsed.saves && typeof parsed.saves === "object" ? parsed.saves : {},
        tutorialSeen: Boolean(parsed.tutorialSeen),
      };
    } catch (_) {
      return fallback;
    }
  }

  function writeStore() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
    } catch (_) {
      /* A full or locked storage should never interrupt the puzzle. */
    }
  }

  function saveCurrent() {
    if (!state.puzzle) return;
    const save = {
      values: state.board.join(""),
      notes: state.notes.map((mask) => mask & E.ALL),
      elapsedMs: Math.max(0, elapsedNow()),
      started: Boolean(state.timerStarted),
      mistakes: Math.max(0, Math.floor(state.mistakes)),
      hintsUsed: Math.max(0, Math.floor(state.hintsUsed)),
      solved: Boolean(state.solved),
      logs: state.logs.slice(-MAX_LOGS),
      updatedAt: Date.now(),
    };
    store.saves[state.puzzle.id] = save;
    store.activePuzzleId = state.puzzle.id;
    writeStore();
  }

  /* ------------------------------------------------------------------ */
  /* Small helpers                                                      */
  /* ------------------------------------------------------------------ */

  function escapeHtml(value) {
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }

  function formatTime(ms) {
    const totalSeconds = Math.max(0, Math.floor(ms / 1000));
    const seconds = totalSeconds % 60;
    const minutes = Math.floor(totalSeconds / 60) % 60;
    const hours = Math.floor(totalSeconds / 3600);
    if (hours > 0) {
      return hours + ":" + String(minutes).padStart(2, "0") + ":" + String(seconds).padStart(2, "0");
    }
    return String(minutes).padStart(2, "0") + ":" + String(seconds).padStart(2, "0");
  }

  function clockLabel() {
    return new Date().toLocaleTimeString("zh-CN", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  }

  function coord(index) {
    return E.coord(index);
  }

  function levelIndex(level) {
    return DIFFICULTY_ORDER.indexOf(level);
  }

  function isAnyDialogOpen() {
    return Boolean(document.querySelector("dialog[open]"));
  }

  function elapsedNow() {
    return state.elapsedMs + (state.runningSince ? Date.now() - state.runningSince : 0);
  }

  function startTimer() {
    if (state.solved) return;
    state.timerStarted = true;
    if (!state.runningSince) state.runningSince = Date.now();
    updateTimer();
  }

  function pauseTimer() {
    if (state.runningSince) {
      state.elapsedMs += Date.now() - state.runningSince;
      state.runningSince = null;
    }
    updateTimer();
  }

  function updateTimer() {
    if (!ui.timerText) return;
    ui.timerText.textContent = formatTime(elapsedNow());
  }

  function showToast(message, kind) {
    window.clearTimeout(toastTimer);
    ui.toast.textContent = message;
    ui.toast.classList.toggle("is-warn", kind === "warn");
    ui.toast.classList.add("is-visible");
    toastTimer = window.setTimeout(() => {
      ui.toast.classList.remove("is-visible");
    }, TOAST_MS);
  }

  function flashCell(cell, className, duration) {
    const el = cellEls[cell];
    if (!el) return;
    el.classList.add(className);
    window.setTimeout(() => el.classList.remove(className), duration || 550);
  }

  function scrollToBoard() {
    const behavior = prefersReducedMotion() ? "auto" : "smooth";
    ui.board.scrollIntoView({ behavior, block: "center" });
  }

  function prefersReducedMotion() {
    return window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  /* ------------------------------------------------------------------ */
  /* Logs                                                               */
  /* ------------------------------------------------------------------ */

  function pushLog(kind, label, text, options) {
    const allowed = new Set(["user", "coach", "success", "warn", "system"]);
    state.logs.push({
      kind: allowed.has(kind) ? kind : "system",
      label: String(label || "课堂"),
      text: String(text || ""),
      formula: options && options.formula ? String(options.formula) : "",
      time: clockLabel(),
    });
    if (state.logs.length > MAX_LOGS) state.logs = state.logs.slice(-MAX_LOGS);
    renderLogs(true);
  }

  function renderLogs(scrollToEnd) {
    ui.logCount.textContent = String(state.logs.length);
    ui.logList.replaceChildren();
    ui.logEmpty.hidden = state.logs.length > 0;

    const fragment = document.createDocumentFragment();
    for (const entry of state.logs) {
      const item = document.createElement("article");
      const kind = ["user", "coach", "success", "warn", "system"].includes(entry.kind)
        ? entry.kind
        : "system";
      item.className = "log-entry log-entry--" + kind;

      const top = document.createElement("div");
      top.className = "log-entry__top";
      const time = document.createElement("span");
      time.className = "log-time";
      time.textContent = entry.time || "";
      const label = document.createElement("span");
      label.className = "log-label log-label--" + kind;
      label.textContent = entry.label || "";
      top.append(time, label);

      const body = document.createElement("div");
      body.className = "log-entry__body";
      body.textContent = entry.text || "";

      item.append(top, body);
      if (entry.formula) {
        const formula = document.createElement("span");
        formula.className = "log-entry__formula";
        formula.textContent = entry.formula;
        item.append(formula);
      }
      fragment.append(item);
    }
    ui.logList.append(fragment);

    if (scrollToEnd && !ui.logPanel.hidden) {
      window.requestAnimationFrame(() => {
        ui.logList.scrollTop = ui.logList.scrollHeight;
      });
    }
  }

  function initialLogText() {
    const puzzle = state.puzzle;
    return (
      "欢迎来到「" +
      puzzle.name +
      "」。这盘有 " +
      puzzle.raw.givens.length +
      " 个起点数字和 " +
      puzzle.cages.length +
      " 个笼子。卡住时点「提示」（或按 H），让我把当前最容易的一步讲给你听。"
    );
  }

  /* ------------------------------------------------------------------ */
  /* Board construction                                                 */
  /* ------------------------------------------------------------------ */

  // Render each cage's border inside that cage. Adjacent cages no longer
  // share one dashed line, so it is visually unambiguous which cells belong
  // together. The offset is expressed in SVG units (900 = board width).
  function insetCageBoundaryPath(puzzle, cage, inset) {
    const horizontal = new Map();
    const vertical = new Map();
    const add = (map, coord, from, to) => {
      if (!map.has(coord)) map.set(coord, []);
      map.get(coord).push([from, to]);
    };

    for (const cell of cage.cells) {
      const row = Math.floor(cell / 9);
      const col = cell % 9;
      if (col > 0 && puzzle.cellCage[cell - 1] !== cage.index) {
        add(vertical, col * 100 + inset, row * 100, (row + 1) * 100);
      }
      if (col < 8 && puzzle.cellCage[cell + 1] !== cage.index) {
        add(vertical, (col + 1) * 100 - inset, row * 100, (row + 1) * 100);
      }
      if (row > 0 && puzzle.cellCage[cell - 9] !== cage.index) {
        add(horizontal, row * 100 + inset, col * 100, (col + 1) * 100);
      }
      if (row < 8 && puzzle.cellCage[cell + 9] !== cage.index) {
        add(horizontal, (row + 1) * 100 - inset, col * 100, (col + 1) * 100);
      }
    }

    let d = "";
    const appendRuns = (map, isHorizontal) => {
      for (const [coord, intervals] of map) {
        intervals.sort((a, b) => a[0] - b[0]);
        let start = intervals[0][0];
        let end = intervals[0][1];
        const flush = () => {
          let from = start;
          let to = end;
          if (from > 0) from += inset;
          if (to < 900) to -= inset;
          if (to <= from) return;
          d += isHorizontal
            ? "M" + from + " " + coord + "H" + to
            : "M" + coord + " " + from + "V" + to;
        };
        for (let i = 1; i < intervals.length; i++) {
          const [a, b] = intervals[i];
          if (a <= end + 0.5) {
            end = Math.max(end, b);
          } else {
            flush();
            start = a;
            end = b;
          }
        }
        flush();
      }
    };
    appendRuns(horizontal, true);
    appendRuns(vertical, false);
    return d;
  }

  function buildBoard() {
    ui.board.replaceChildren();
    cellEls = [];
    const puzzle = state.puzzle;
    const fragment = document.createDocumentFragment();
    const anchors = new Set(puzzle.cages.map((cage) => Math.min.apply(null, cage.cells)));

    for (let i = 0; i < 81; i++) {
      const row = Math.floor(i / 9);
      const col = i % 9;
      const cell = document.createElement("div");
      cell.className = "cell";
      cell.dataset.cell = String(i);
      cell.setAttribute("role", "gridcell");
      cell.setAttribute("aria-rowindex", String(row + 1));
      cell.setAttribute("aria-colindex", String(col + 1));
      cell.setAttribute("tabindex", "-1");
      if (col === 2 || col === 5) cell.classList.add("box-right");
      if (row === 2 || row === 5) cell.classList.add("box-bottom");
      if (col === 8) cell.classList.add("is-col-last");
      if (row === 8) cell.classList.add("is-row-last");
      if (state.puzzle.givens.has(i)) cell.classList.add("is-given");

      const value = document.createElement("span");
      value.className = "cell-value";
      value.setAttribute("aria-hidden", "true");

      const notes = document.createElement("div");
      notes.className = "cell-notes";
      notes.setAttribute("aria-hidden", "true");
      for (let d = 1; d <= 9; d++) {
        const note = document.createElement("span");
        note.className = "cell-note";
        note.dataset.digit = String(d);
        note.textContent = String(d);
        notes.append(note);
      }

      cell.append(value, notes);

      if (anchors.has(i)) cell.classList.add("has-sum");

      cellEls.push(cell);
      fragment.append(cell);
    }

    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("class", "cage-overlay");
    svg.setAttribute("viewBox", "0 0 900 900");
    svg.setAttribute("preserveAspectRatio", "none");
    svg.setAttribute("aria-hidden", "true");

    // Halo first, then the separate cage dashes, then the active cage outline.
    // This keeps the neighbouring dashed borders intact when a cage is chosen.
    activeCageHalo = document.createElementNS("http://www.w3.org/2000/svg", "path");
    activeCageHalo.setAttribute("class", "cage-active-halo");
    svg.append(activeCageHalo);

    const inset = 5;
    for (const cage of puzzle.cages) {
      const path = insetCageBoundaryPath(puzzle, cage, inset);
      if (!path) continue;
      const border = document.createElementNS("http://www.w3.org/2000/svg", "path");
      border.setAttribute("class", "cage-line");
      border.setAttribute("data-cage", String(cage.index));
      border.setAttribute("d", path);
      svg.append(border);
    }

    activeCageOutline = document.createElementNS("http://www.w3.org/2000/svg", "path");
    activeCageOutline.setAttribute("class", "cage-active-line");
    svg.append(activeCageOutline);

    // Cage sums live above the SVG border layer. Keeping them in a small
    // overlay layer prevents a dashed cage edge from visually cutting through
    // a sum such as 16 and making it read like 10.
    const labelLayer = document.createElement("div");
    labelLayer.className = "cage-label-layer";
    labelLayer.setAttribute("aria-hidden", "true");
    cageSumEls = new Map();
    for (const cage of puzzle.cages) {
      const anchor = Math.min.apply(null, cage.cells);
      const row = Math.floor(anchor / 9);
      const col = anchor % 9;
      const label = document.createElement("span");
      label.className = "cell-sum";
      label.dataset.cage = String(cage.index);
      label.textContent = String(cage.sum);
      label.style.left = "calc(" + (col * 100) / 9 + "% + 4px)";
      label.style.top = "calc(" + (row * 100) / 9 + "% + 2px)";
      labelLayer.append(label);
      cageSumEls.set(cage.index, label);
    }

    ui.board.append(fragment, svg, labelLayer);
    updateAllCells();
    paintBoard();
    keepBoardSquare();
  }

  function selectedCagePath(cellIndex) {
    const puzzle = state.puzzle;
    const cage = puzzle.cages[puzzle.cellCage[cellIndex]];
    const members = new Set(cage.cells);
    let path = "";
    for (const cell of cage.cells) {
      const row = Math.floor(cell / 9);
      const col = cell % 9;
      const x = col * 100;
      const y = row * 100;
      if (row === 0 || !members.has(cell - 9)) path += "M" + x + " " + y + "H" + (x + 100);
      if (col === 8 || !members.has(cell + 1)) path += "M" + (x + 100) + " " + y + "V" + (y + 100);
      if (row === 8 || !members.has(cell + 9)) path += "M" + x + " " + (y + 100) + "H" + (x + 100);
      if (col === 0 || !members.has(cell - 1)) path += "M" + x + " " + y + "V" + (y + 100);
    }
    return path;
  }

  function cellAriaLabel(index) {
    const puzzle = state.puzzle;
    const row = Math.floor(index / 9) + 1;
    const col = (index % 9) + 1;
    const value = state.board[index];
    const cage = puzzle.cages[puzzle.cellCage[index]];
    let content;
    if (value) {
      content = "数字 " + value + (puzzle.givens.has(index) ? "，起点数字" : "，已填入");
    } else {
      const notes = E.maskDigits(state.notes[index]);
      content = notes.length ? "空，笔记为 " + notes.join("、") : "空";
    }
    return "第 " + row + " 行第 " + col + " 列，" + content + "，笼子和为 " + cage.sum + "。";
  }

  function updateCell(index) {
    const cell = cellEls[index];
    if (!cell) return;
    const value = state.board[index];
    const given = state.puzzle.givens.has(index);
    const valueEl = cell.querySelector(".cell-value");
    const notesEl = cell.querySelector(".cell-notes");

    cell.classList.toggle("is-given", Boolean(given));
    cell.classList.toggle("has-value", Boolean(value));
    valueEl.textContent = value ? String(value) : "";
    valueEl.classList.toggle("is-user", Boolean(value) && !given);
    notesEl.hidden = Boolean(value);

    const mask = state.notes[index] & E.ALL;
    for (let d = 1; d <= 9; d++) {
      const note = cell.querySelector('.cell-note[data-digit="' + d + '"]');
      if (note) note.classList.toggle("is-on", Boolean(mask & E.BITS[d]));
    }

    cell.setAttribute("aria-label", cellAriaLabel(index));
    cell.setAttribute("aria-readonly", given ? "true" : "false");
    cell.setAttribute("aria-selected", state.selected === index ? "true" : "false");
    cell.setAttribute("tabindex", state.selected === index ? "0" : "-1");
  }

  function updateAllCells() {
    for (let i = 0; i < 81; i++) updateCell(i);
  }

  function paintBoard() {
    for (const cell of cellEls) {
      cell.classList.remove(
        "is-peer",
        "is-cage",
        "is-cage-empty",
        "is-cage-filled",
        "is-same",
        "is-selected",
        "is-hint-unit",
        "is-hint-cage",
        "is-hint-target",
        "is-hint-related"
      );
    }

    const selected = state.selected;
    if (selected != null) {
      const row = Math.floor(selected / 9);
      const col = selected % 9;
      const box = Math.floor(row / 3) * 3 + Math.floor(col / 3);
      const cage = state.puzzle.cellCage[selected];
      const value = state.board[selected];
      for (let i = 0; i < 81; i++) {
        const r = Math.floor(i / 9);
        const c = i % 9;
        const b = Math.floor(r / 3) * 3 + Math.floor(c / 3);
        if (r === row || c === col || b === box) cellEls[i].classList.add("is-peer");
        if (state.puzzle.cellCage[i] === cage) {
          cellEls[i].classList.add("is-cage");
          cellEls[i].classList.add(state.board[i] ? "is-cage-filled" : "is-cage-empty");
        }
        if (value && state.board[i] === value && i !== selected) cellEls[i].classList.add("is-same");
      }
      cellEls[selected].classList.add("is-selected");
    }

    const hint = state.hint;
    if (hint) {
      if (hint.context && hint.context.unit) {
        for (const cell of hint.context.unit.cells) cellEls[cell].classList.add("is-hint-unit");
      }
      const cageIndexes = new Set();
      if (hint.context && hint.context.cage != null) cageIndexes.add(hint.context.cage);
      if (hint.context && Array.isArray(hint.context.fullCages)) {
        for (const index of hint.context.fullCages) cageIndexes.add(index);
      }
      if (hint.context && Array.isArray(hint.context.crossingCages)) {
        for (const index of hint.context.crossingCages) cageIndexes.add(index);
      }
      for (const index of cageIndexes) {
        const cage = state.puzzle.cages[index];
        if (!cage) continue;
        for (const cell of cage.cells) cellEls[cell].classList.add("is-hint-cage");
      }
      if (hint.context && Array.isArray(hint.context.outside)) {
        for (const cell of hint.context.outside) {
          if (cell !== hint.cell) cellEls[cell].classList.add("is-hint-related");
        }
      }
      if (state.board[hint.cell] === 0) {
        cellEls[hint.cell].classList.add("is-hint-target");
      }
    }

    for (let i = 0; i < 81; i++) {
      cellEls[i].setAttribute("aria-selected", state.selected === i ? "true" : "false");
      cellEls[i].setAttribute("tabindex", state.selected === i ? "0" : "-1");
    }

    if (activeCageHalo && activeCageOutline) {
      const path = state.selected == null ? "" : selectedCagePath(state.selected);
      activeCageHalo.setAttribute("d", path);
      activeCageOutline.setAttribute("d", path);
    }

    const activeCage = state.selected == null ? null : state.puzzle.cellCage[state.selected];
    for (const [cageIndex, label] of cageSumEls) {
      label.classList.toggle("is-active", cageIndex === activeCage);
    }
  }

  /* ------------------------------------------------------------------ */
  /* Rendering the rest of the page                                     */
  /* ------------------------------------------------------------------ */

  function renderPuzzleMeta() {
    const puzzle = state.puzzle;
    ui.puzzleTitle.textContent = puzzle.name;
    ui.puzzleNumber.textContent = String(puzzle.order + 1).padStart(2, "0");
    ui.mobilePuzzleLabel.textContent = puzzle.name + " · " + puzzle.difficulty;
    ui.givenSummary.textContent = puzzle.raw.givens.length + " 个起点数字";
    ui.cageSummary.textContent = puzzle.cages.length + " 个笼子";
    ui.difficultyBadge.textContent = puzzle.difficulty;
    ui.difficultyBadge.dataset.level = puzzle.difficulty;
    document.title = puzzle.name + " · 杀手数独教室";
  }

  function buildNumberPad() {
    ui.numberPad.replaceChildren();
    numKeyEls = [];
    const fragment = document.createDocumentFragment();
    for (let digit = 1; digit <= 9; digit++) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "num-key";
      button.dataset.digit = String(digit);
      button.setAttribute("aria-label", "数字 " + digit);

      const number = document.createElement("span");
      number.className = "num-key__digit";
      number.textContent = String(digit);
      const left = document.createElement("span");
      left.className = "num-key__left";
      left.textContent = "剩 9";
      button.append(number, left);
      numKeyEls.push(button);
      fragment.append(button);
    }
    ui.numberPad.append(fragment);
  }

  function renderNumberPad() {
    const counts = new Array(10).fill(0);
    for (const value of state.board) if (value) counts[value]++;
    for (let digit = 1; digit <= 9; digit++) {
      const button = numKeyEls[digit - 1];
      const left = 9 - counts[digit];
      const disabled = left <= 0;
      button.disabled = disabled;
      button.classList.toggle("is-done", disabled);
      button.classList.toggle("is-note-mode", state.noteMode);
      button.querySelector(".num-key__left").textContent = disabled ? "完成" : "剩 " + left;
      button.setAttribute(
        "aria-label",
        "数字 " +
          digit +
          (disabled
            ? "，已全部填好"
            : state.noteMode
              ? "，添加为候选笔记"
              : "，填入棋盘，还剩 " + left + " 个")
      );
    }
  }

  function renderStats() {
    let filled = 0;
    for (const value of state.board) if (value) filled++;
    const percent = Math.round((filled / 81) * 100);
    ui.progressText.textContent = filled + " / 81";
    ui.progressFill.style.width = percent + "%";
    ui.mistakeCount.textContent = String(state.mistakes);
    ui.hintCount.textContent = String(state.hintsUsed);
    ui.undoBtn.disabled = state.undoStack.length === 0 || state.solved;
    ui.quickHintBtn.disabled = state.solved;
    ui.hintBtn.disabled = state.solved;
    applyInputMode();
    renderNumberPad();
    updateTimer();
  }

  function applyInputMode() {
    const note = Boolean(state.noteMode);
    ui.board.classList.toggle("is-note-mode", note);
    ui.numberPad.classList.toggle("is-note-mode", note);
    ui.notesToggle.setAttribute("aria-pressed", note ? "true" : "false");
    ui.digitModeBtn.setAttribute("aria-pressed", note ? "false" : "true");
    ui.notesToggle.title = note ? "退出笔记模式（N）" : "笔记模式：数字写成候选（N）";
    ui.digitModeBtn.title = note ? "切换到填数模式" : "填数模式：数字直接写入棋盘";
    ui.boardModeBadge.classList.toggle("is-note-mode", note);
    const label = ui.boardModeBadge.querySelector("b");
    if (label) label.textContent = note ? "笔记模式" : "填数模式";
    ui.board.setAttribute(
      "aria-label",
      note ? "9 乘 9 杀手数独棋盘，当前为笔记模式" : "9 乘 9 杀手数独棋盘，当前为填数模式"
    );
    ui.numberPad.setAttribute(
      "aria-label",
      note ? "数字键盘，当前为笔记模式" : "数字键盘，当前为填数模式"
    );
  }

  function renderSelectionReadout() {
    ui.selectionReadout.replaceChildren();
    ui.selectionReadout.classList.toggle("is-note-mode", state.noteMode);
    const dot = document.createElement("span");
    dot.className = "selection-dot";
    ui.selectionReadout.append(dot);

    if (state.selected == null) {
      ui.selectionReadout.append(
        document.createTextNode(
          state.noteMode
            ? "笔记模式 · 选择空格记录候选"
            : "填数模式 · 选择一个空格开始"
        )
      );
      ui.selectionReadout.classList.remove("is-active");
      return;
    }

    ui.selectionReadout.classList.add("is-active");
    const selected = state.selected;
    const strong = document.createElement("strong");
    strong.textContent = coord(selected);
    ui.selectionReadout.append(strong);

    const value = state.board[selected];
    const given = state.puzzle.givens.has(selected);
    const cage = state.puzzle.cages[state.puzzle.cellCage[selected]];
    let detail = "";
    if (value) {
      detail = " · " + (given ? "起点数字" : "已填入 " + value);
    } else if (state.noteMode) {
      detail = " · 笔记模式";
    } else {
      const noteCount = E.popcount(state.notes[selected]);
      detail = noteCount
        ? " · 已记 " + noteCount + " 个候选"
        : " · 笼子和 " + cage.sum;
    }
    ui.selectionReadout.append(document.createTextNode(detail));
  }

  function renderCoach() {
    if (state.solved) {
      ui.hintIdle.hidden = true;
      ui.hintResult.hidden = false;
      ui.hintResult.innerHTML =
        '<div class="hint-done">' +
        '<div class="done-mark">✦</div>' +
        "<h3>这一盘已经完成。</h3>" +
        "<p>你用了 " +
        escapeHtml(formatTime(state.elapsedMs)) +
        "，请了 " +
        state.hintsUsed +
        " 次提示。可以从题册里挑下一道，或在日志里回看整条推理线。</p>" +
        "</div>";
      ui.coachState.innerHTML = "<i></i> 已完成";
      ui.hintBtn.disabled = true;
      ui.hintBtnLabel.textContent = "本题已完成";
      ui.quickHintBtn.disabled = true;
      ui.coachFootnote.textContent = "去题册看看下一道吧";
      return;
    }

    if (state.analyzing) {
      ui.hintIdle.hidden = true;
      ui.hintResult.hidden = false;
      ui.hintResult.innerHTML =
        '<div class="hint-analyzing" role="status" aria-live="polite">' +
        '<span class="hint-analyzing__spinner" aria-hidden="true"></span>' +
        "<h3>正在分析这一步</h3>" +
        "<p>教练正在检查候选、笼子组合和分情况验证，难题可能需要一点时间。</p>" +
        "</div>";
      ui.coachState.innerHTML = "<i></i> 分析中";
      ui.hintBtn.disabled = true;
      ui.quickHintBtn.disabled = true;
      ui.hintBtnLabel.textContent = "分析中…";
      ui.coachFootnote.textContent = "正在逐项验证，请稍候";
      return;
    }

    ui.hintBtn.disabled = false;
    ui.quickHintBtn.disabled = false;

    if (!state.hint) {
      ui.hintIdle.hidden = false;
      ui.hintResult.hidden = true;
      ui.hintResult.replaceChildren();
      ui.coachState.innerHTML = "<i></i> 待命";
      ui.hintBtnLabel.textContent = "分析下一步";
      ui.coachFootnote.textContent = "提示会从当前盘面实时推导";
      return;
    }

    const hint = state.hint;
    ui.hintIdle.hidden = true;
    ui.hintResult.hidden = false;
    ui.coachState.innerHTML = "<i></i> 已找到一步";
    ui.hintBtnLabel.textContent = state.hintStale ? "重新分析" : "定位提示";
    ui.coachFootnote.textContent = state.hintStale
      ? "盘面已经变化，可以让教练重新看一遍"
      : "教练只给方向，不替你解题";

    const techClass = hint.isFallback ? " technique-tag is-fallback" : " technique-tag";
    const candidateChips = [];
    for (let digit = 1; digit <= 9; digit++) {
      const possible = Boolean(hint.candidates & E.BITS[digit]);
      const forced = digit === hint.digit;
      const className =
        "candidate-chip" +
        (forced ? " is-forced" : possible ? " is-possible" : " is-excluded");
      candidateChips.push('<span class="' + className + '">' + digit + "</span>");
    }

    let combos = "";
    if (Array.isArray(hint.combos) && hint.combos.length) {
      const shown = hint.combos.slice(0, 4);
      combos =
        '<div class="combo-line"><span>' + escapeHtml(hint.combosLabel || "可行组合") + '</span>' +
        shown
          .map((combo) => '<span class="combo-pill">' + escapeHtml(combo) + "</span>")
          .join("") +
        (hint.combos.length > 4 ? "<span>等 " + hint.combos.length + " 种</span>" : "") +
        "</div>";
    }

    let contextBits = [E.friendlyCoord(hint.cell)];
    if (hint.context && hint.context.unit) contextBits.push(E.unitLabel(hint.context.unit));
    const targetCage = state.puzzle.cages[state.puzzle.cellCage[hint.cell]];
    contextBits.push("笼子和 " + targetCage.sum);

    const staleMarkup = state.hintStale
      ? '<div class="hint-stale"><span>盘面已更新，这条提示仍然成立。</span><button type="button" data-hint-action="refresh">重新分析</button></div>'
      : "";

    const fallbackMarkup = hint.isFallback
      ? '<div class="hint-stale"><span>这一步需要分情况验证。下面的详细过程会逐条说明每个候选为什么失败。</span></div>'
      : "";

    const fillLabel = "填入 " + hint.digit;
    ui.hintResult.innerHTML =
      '<div class="hint-result__inner">' +
      '<div class="hint-meta">' +
      '<span class="hint-kicker">' +
      (hint.isFallback ? "需要逐项验证的一步" : "当前最易一步") +
      "</span>" +
      '<span class="' +
      techClass.trim() +
      '">' +
      escapeHtml(hint.technique) +
      " · " +
      escapeHtml(hint.gear) +
      "</span>" +
      "</div>" +
      '<div class="hint-focus">' +
      '<div class="hint-digit">' +
      hint.digit +
      "</div>" +
      '<div class="hint-focus-copy">' +
      '<p class="hint-coord">' +
      coord(hint.cell) +
      "</p>" +
      '<p class="hint-unit-caption">' +
      escapeHtml(contextBits.join(" · ")) +
      "</p>" +
      "</div>" +
      "</div>" +
      '<p class="hint-summary">' +
      escapeHtml(hint.summary) +
      "</p>" +
      fallbackMarkup +
      (hint.steps.length > 5
        ? '<p class="hint-scroll-note">详细验证过程 · 上下滚动查看全部候选</p>' +
          '<ol class="hint-steps is-long" tabindex="0" aria-label="分情况验证的详细过程">'
        : '<ol class="hint-steps">') +
      hint.steps.map((step) => "<li>" + escapeHtml(step) + "</li>").join("") +
      "</ol>" +
      '<div class="candidate-strip" aria-label="这一格的候选数字">' +
      candidateChips.join("") +
      "</div>" +
      combos +
      (hint.equation
        ? '<div class="equation-card">' + escapeHtml(hint.equation) + "</div>"
        : "") +
      '<div class="hint-actions">' +
      '<button class="hint-action" type="button" data-hint-action="locate">在棋盘上定位</button>' +
      '<button class="hint-action hint-action--primary" type="button" data-hint-action="fill">' +
      escapeHtml(fillLabel) +
      "</button>" +
      "</div>" +
      staleMarkup +
      "</div>";

    const fillButton = ui.hintResult.querySelector('[data-hint-action="fill"]');
    const locateButton = ui.hintResult.querySelector('[data-hint-action="locate"]');
    const refreshButton = ui.hintResult.querySelector('[data-hint-action="refresh"]');
    if (fillButton) {
      fillButton.addEventListener("click", () => {
        if (!state.hint || state.solved) return;
        const target = state.hint.cell;
        const digit = state.hint.digit;
        placeDigit(target, digit, "hint");
        if (!isElementVisible(ui.board)) scrollToBoard();
      });
    }
    if (locateButton) {
      locateButton.addEventListener("click", () => {
        if (!state.hint) return;
        selectCell(state.hint.cell, { focus: true, scroll: false });
        scrollToBoard();
      });
    }
    if (refreshButton) {
      refreshButton.addEventListener("click", () => requestHint("refresh"));
    }
  }

  function renderAll() {
    renderPuzzleMeta();
    updateAllCells();
    paintBoard();
    renderStats();
    renderSelectionReadout();
    renderLogs(true);
    renderCoach();
  }

  function setTab(tabName, shouldScroll) {
    const isLog = tabName === "log";
    ui.logTab.classList.toggle("is-active", isLog);
    ui.manualTab.classList.toggle("is-active", !isLog);
    ui.logTab.setAttribute("aria-selected", isLog ? "true" : "false");
    ui.manualTab.setAttribute("aria-selected", isLog ? "false" : "true");
    ui.logPanel.hidden = !isLog;
    ui.logPanel.classList.toggle("is-active", isLog);
    ui.manualPanel.hidden = isLog;
    ui.manualPanel.classList.toggle("is-active", !isLog);
    if (isLog && shouldScroll) {
      window.requestAnimationFrame(() => {
        ui.logList.scrollTop = ui.logList.scrollHeight;
      });
    }
  }

  /* ------------------------------------------------------------------ */
  /* Loading puzzles                                                    */
  /* ------------------------------------------------------------------ */

  function sanitizeLogs(rawLogs) {
    if (!Array.isArray(rawLogs)) return [];
    const kinds = new Set(["user", "coach", "success", "warn", "system"]);
    return rawLogs
      .slice(-MAX_LOGS)
      .filter((log) => log && typeof log === "object")
      .map((log) => ({
        kind: kinds.has(log.kind) ? log.kind : "system",
        label: String(log.label || "课堂").slice(0, 40),
        text: String(log.text || "").slice(0, 600),
        formula: String(log.formula || "").slice(0, 80),
        time: String(log.time || "").slice(0, 12),
      }));
  }

  function loadPuzzle(puzzle, options) {
    const opts = options || {};
    if (!puzzle) return;
    if (state.puzzle && state.puzzle.id !== puzzle.id) {
      pauseTimer();
      saveCurrent();
    }

    state.puzzle = puzzle;
    state.selected = null;
    state.noteMode = false;
    state.undoStack = [];
    state.hint = null;
    state.hintStale = false;
    state.analyzing = false;
    analysisToken++;
    window.clearTimeout(analysisTimer);
    window.clearTimeout(completionTimer);
    ui.completionDialog.close();
    ui.board.classList.remove("is-celebrating");

    const save = opts.reset ? null : store.saves[puzzle.id];
    let restored = false;

    if (save && typeof save === "object") {
      const values = typeof save.values === "string" ? save.values : "";
      if (values.length === 81) {
        restored = true;
        state.board = values.split("").map((ch, index) => {
          const digit = Number(ch);
          if (!digit) return 0;
          return digit === puzzle.solution[index] ? digit : 0;
        });
        for (const [cell, digit] of puzzle.givens) state.board[cell] = digit;
        state.notes = Array.from({ length: 81 }, (_, index) => {
          const value = Array.isArray(save.notes) ? Number(save.notes[index]) : 0;
          return Number.isFinite(value) ? Math.max(0, Math.floor(value)) & E.ALL : 0;
        });
        for (let i = 0; i < 81; i++) if (state.board[i]) state.notes[i] = 0;
        state.elapsedMs = Math.max(0, Number(save.elapsedMs) || 0);
        state.timerStarted = Boolean(save.started) || state.elapsedMs > 0;
        state.mistakes = Math.max(0, Math.floor(Number(save.mistakes) || 0));
        state.hintsUsed = Math.max(0, Math.floor(Number(save.hintsUsed) || 0));
        state.solved = E.isSolved(puzzle, state.board);
        state.logs = sanitizeLogs(save.logs);
        if (!state.logs.length) {
          state.logs = [
            {
              kind: "coach",
              label: "开课",
              text: initialLogText(),
              formula: "",
              time: clockLabel(),
            },
          ];
        }
      }
    }

    if (!restored) {
      state.board = new Array(81).fill(0);
      for (const [cell, digit] of puzzle.givens) state.board[cell] = digit;
      state.notes = new Array(81).fill(0);
      state.elapsedMs = 0;
      state.timerStarted = false;
      state.mistakes = 0;
      state.hintsUsed = 0;
      state.solved = false;
      state.logs = [
        {
          kind: "coach",
          label: "开课",
          text: initialLogText(),
          formula: "",
          time: clockLabel(),
        },
      ];
    }

    state.runningSince = null;
    if (state.timerStarted && !state.solved) {
      state.runningSince = Date.now();
    }

    buildBoard();
    renderAll();
    setTab("log", false);
    renderCoach();
    store.activePuzzleId = puzzle.id;
    saveCurrent();

    if (opts.scroll) {
      window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? "auto" : "smooth" });
    }
  }

  function findFirstEmpty() {
    for (let i = 0; i < 81; i++) if (!state.board[i]) return i;
    return 0;
  }

  /* ------------------------------------------------------------------ */
  /* Selection and input                                                */
  /* ------------------------------------------------------------------ */

  function selectCell(index, options) {
    const opts = options || {};
    if (index == null || index < 0 || index > 80) return;
    state.selected = index;
    for (let i = 0; i < 81; i++) {
      cellEls[i].setAttribute("aria-selected", state.selected === i ? "true" : "false");
      cellEls[i].tabIndex = state.selected === i ? 0 : -1;
    }
    paintBoard();
    renderSelectionReadout();
    if (opts.focus && cellEls[index]) {
      cellEls[index].focus({ preventScroll: true });
    }
    if (opts.scroll) {
      cellEls[index].scrollIntoView({
        behavior: prefersReducedMotion() ? "auto" : "smooth",
        block: "center",
      });
    }
  }

  function pushUndo(cell) {
    state.undoStack.push({
      board: state.board.slice(),
      notes: state.notes.slice(),
      cell: cell == null ? null : cell,
    });
    if (state.undoStack.length > MAX_UNDO) state.undoStack.shift();
  }

  function markHintStale() {
    if (state.hint && !state.hintStale) {
      state.hintStale = true;
      renderCoach();
    }
  }

  function clearPeersNotes(index, digit) {
    const bit = E.BITS[digit];
    const removal = new Set(E.PEERS[index]);
    const cage = state.puzzle.cages[state.puzzle.cellCage[index]];
    for (const cell of cage.cells) removal.add(cell);
    removal.delete(index);
    for (const cell of removal) state.notes[cell] &= ~bit;
  }

  function placeDigit(cell, digit, source) {
    if (!state.puzzle) return;
    if (state.solved) {
      showToast("这道题已经完成了。按“换一题”或打开题册继续。");
      return;
    }
    startTimer();
    const given = state.puzzle.givens.has(cell);
    if (given) {
      showToast("这是题目给出的起点数字，不能修改。");
      return;
    }
    if (state.board[cell]) {
      if (state.board[cell] !== digit) {
        showToast("这一格已经填好了。想修改的话，先用擦除键清空。");
      }
      return;
    }

    if (digit !== state.puzzle.solution[cell]) {
      const reason = E.conflictReason(state.puzzle, state.board, cell, digit);
      state.mistakes++;
      pushLog(
        "warn",
        "学习模式",
        coord(cell) + " 不能填 " + digit + "：" + reason.text
      );
      renderStats();
      flashCell(cell, "is-wrong", 620);
      showToast(reason.text, "warn");
      saveCurrent();
      return;
    }

    const beforeUnits = new Set(
      E.completedUnits(state.puzzle, state.board).map((unit) => unit.type + "-" + unit.index)
    );
    const beforeCages = new Set(
      E.completedCages(state.puzzle, state.board).map((cage) => cage.index)
    );

    pushUndo(cell);
    state.selected = cell;
    state.board[cell] = digit;
    state.notes[cell] = 0;
    clearPeersNotes(cell, digit);

    const completedHint =
      state.hint && state.hint.cell === cell && state.hint.digit === digit;
    if (completedHint) {
      state.hint = null;
      state.hintStale = false;
    } else if (state.hint) {
      state.hintStale = true;
    }

    pushLog(
      source === "hint" ? "user" : "user",
      source === "hint" ? "采纳提示" : "填入",
      coord(cell) + " = " + digit + "。" + (source === "hint" ? " 顺着教练指出的线索，把它放进了盘面。" : "")
    );

    const afterUnits = E.completedUnits(state.puzzle, state.board);
    const afterCages = E.completedCages(state.puzzle, state.board);
    const unitLabels = afterUnits
      .filter((unit) => !beforeUnits.has(unit.type + "-" + unit.index))
      .map((unit) => E.unitLabel(unit));
    const cageLabels = afterCages
      .filter((cage) => !beforeCages.has(cage.index))
      .map((cage) => "笼子（和 " + cage.sum + "）");
    if (unitLabels.length || cageLabels.length) {
      const parts = [];
      if (unitLabels.length) parts.push(unitLabels.join("、"));
      if (cageLabels.length) parts.push(cageLabels.join("、"));
      pushLog("success", "完成一小块", parts.join(" 与 ") + " 已经填满。" );
    }

    state.selected = cell;
    updateAllCells();
    paintBoard();
    renderSelectionReadout();

    if (E.isSolved(state.puzzle, state.board)) {
      finishPuzzle();
      return;
    }

    renderStats();
    renderCoach();
    updateCell(cell);
    flashCell(cell, "just-placed", 320);
    if (source === "hint") showToast("提示落子完成，下一步交给你。");
    saveCurrent();
  }

  function enterSelectedDigit(digit, forceNote) {
    if (!state.puzzle) return;
    if (state.selected == null) {
      showToast("先点选一个空格，再填入数字。");
      return;
    }
    const cell = state.selected;
    if (state.puzzle.givens.has(cell)) {
      showToast("起点数字不能修改，换一个空格试试。");
      return;
    }
    if (state.board[cell]) {
      showToast("这一格已经填好了。按退格键可以清空它。");
      return;
    }
    const note = forceNote || state.noteMode;
    if (!note) {
      const placed = state.board.filter((value) => value === digit).length;
      if (placed >= 9) {
        showToast("数字 " + digit + " 已经全部出现过了，换一个数字试试。");
        return;
      }
    }
    if (note) {
      pushUndo(cell);
      state.notes[cell] ^= E.BITS[digit];
      startTimer();
      updateCell(cell);
      renderSelectionReadout();
      renderStats();
      saveCurrent();
      return;
    }
    placeDigit(cell, digit, "user");
  }

  function eraseSelected() {
    if (!state.puzzle) return;
    if (state.selected == null) {
      showToast("先点选一个格子。");
      return;
    }
    const cell = state.selected;
    if (state.puzzle.givens.has(cell)) {
      showToast("起点数字不能擦除。");
      return;
    }
    if (!state.board[cell] && !state.notes[cell]) {
      showToast("这个格子已经是空的。");
      return;
    }
    startTimer();
    pushUndo(cell);
    const hadValue = Boolean(state.board[cell]);
    state.board[cell] = 0;
    state.notes[cell] = 0;
    markHintStale();
    pushLog(
      "user",
      "擦除",
      coord(cell) + (hadValue ? " 的数字已清空。" : " 的候选笔记已清空。")
    );
    updateAllCells();
    paintBoard();
    renderSelectionReadout();
    renderStats();
    renderCoach();
    saveCurrent();
  }

  function undo() {
    if (!state.puzzle) return;
    if (state.solved) {
      showToast("这道题已经完成，不能再撤销了。");
      return;
    }
    if (!state.undoStack.length) {
      showToast("还没有可以撤销的操作。");
      return;
    }
    startTimer();
    const snapshot = state.undoStack.pop();
    state.board = snapshot.board.slice();
    state.notes = snapshot.notes.slice();
    if (snapshot.cell != null) state.selected = snapshot.cell;
    markHintStale();
    pushLog("system", "撤销", "退回到上一步操作前的盘面。");
    updateAllCells();
    paintBoard();
    renderSelectionReadout();
    renderStats();
    renderCoach();
    saveCurrent();
  }

  function setNoteMode(enabled) {
    const next = Boolean(enabled);
    if (state.noteMode === next) return;
    state.noteMode = next;
    renderStats();
    renderSelectionReadout();
  }

  function toggleNoteMode() {
    setNoteMode(!state.noteMode);
  }

  /* ------------------------------------------------------------------ */
  /* Hints                                                              */
  /* ------------------------------------------------------------------ */

  function requestHint(source) {
    if (!state.puzzle) return;
    if (state.solved) {
      showToast("这道题已经完成。去题册挑下一道吧。");
      return;
    }
    startTimer();

    if (state.hint && !state.hintStale && state.board[state.hint.cell] === 0) {
      selectCell(state.hint.cell, { focus: true, scroll: false });
      if (!isElementVisible(ui.board)) scrollToBoard();
      showToast(
        "已定位到 " +
          coord(state.hint.cell) +
          " 的提示：填入 " +
          state.hint.digit +
          " 就能继续。"
      );
      return;
    }

    if (state.analyzing) return;
    const targetPuzzle = state.puzzle;
    state.hint = null;
    state.hintStale = false;
    state.analyzing = true;
    renderCoach();
    const token = ++analysisToken;
    window.clearTimeout(analysisTimer);

    // Yield one frame so the loading state can paint before the synchronous
    // reasoning engine runs, which can take around a second on the hardest
    // what-if boards.
    analysisTimer = window.setTimeout(() => {
      if (token !== analysisToken || state.puzzle !== targetPuzzle) return;
      const hint = E.findHint(state.puzzle, state.board);
      state.analyzing = false;
      if (!hint) {
        renderCoach();
        if (E.isSolved(state.puzzle, state.board)) finishPuzzle();
        else showToast("暂时找不到下一步，试试点选其他格子看看。");
        return;
      }

      state.hint = hint;
      state.hintStale = false;
      state.hintsUsed++;
      state.selected = hint.cell;
      // The coach is pointing at a concrete digit; make a tap on the number pad
      // enter it rather than silently toggling a candidate note.
      state.noteMode = false;
      pushLog(
        "coach",
        "教练 · " + hint.technique,
        coord(hint.cell) + " = " + hint.digit + "。" + hint.summary,
        { formula: hint.equation }
      );
      state.selected = hint.cell;
      updateAllCells();
      paintBoard();
      renderSelectionReadout();
      renderStats();
      renderCoach();
      saveCurrent();

      const stackedLayout = window.matchMedia
        ? window.matchMedia("(max-width: 940px)").matches
        : window.innerWidth <= 940;
      const shouldRevealCoach =
        !isElementVisible(ui.coachCard) || (stackedLayout && source !== "coach");
      if (shouldRevealCoach) {
        ui.coachCard.scrollIntoView({
          behavior: prefersReducedMotion() ? "auto" : "smooth",
          block: "start",
        });
      }
    }, 45);
  }

  function isElementVisible(element) {
    const rect = element.getBoundingClientRect();
    return rect.top < window.innerHeight * 0.9 && rect.bottom > 40;
  }

  /* ------------------------------------------------------------------ */
  /* Completion                                                         */
  /* ------------------------------------------------------------------ */

  function finishPuzzle() {
    if (state.solved) return;
    state.solved = true;
    state.hint = null;
    state.hintStale = false;
    state.elapsedMs = elapsedNow();
    state.runningSince = null;
    ui.timerText.textContent = formatTime(state.elapsedMs);
    ui.board.classList.add("is-celebrating");
    pushLog(
      "success",
      "全部完成",
      "完成「" +
        state.puzzle.name +
        "」！用时 " +
        formatTime(state.elapsedMs) +
        "，使用提示 " +
        state.hintsUsed +
        " 次，被拦下 " +
        state.mistakes +
        " 次尝试。"
    );
    updateAllCells();
    paintBoard();
    renderStats();
    renderSelectionReadout();
    renderCoach();
    saveCurrent();
    window.clearTimeout(completionTimer);
    completionTimer = window.setTimeout(showCompletion, 520);
  }

  function showCompletion() {
    if (!state.solved) return;
    ui.completionTitle.textContent = state.puzzle.name + " · 完成";
    ui.completionTime.textContent = formatTime(state.elapsedMs);
    ui.completionHints.textContent = String(state.hintsUsed);
    ui.completionMistakes.textContent = String(state.mistakes);
    if (!ui.completionDialog.open) {
      ui.completionDialog.showModal();
      window.requestAnimationFrame(() => launchConfetti());
    }
  }

  function launchConfetti() {
    if (prefersReducedMotion()) return;
    const canvas = ui.confettiCanvas;
    const rect = ui.completionDialog.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(rect.width * dpr);
    canvas.height = Math.round(rect.height * dpr);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const colors = ["#d4a548", "#c25b42", "#92ad9a", "#f2ddae", "#e9c983"];
    const pieces = Array.from({ length: 64 }, () => ({
      x: Math.random() * rect.width,
      y: -20 - Math.random() * rect.height * 0.4,
      w: 4 + Math.random() * 5,
      h: 3 + Math.random() * 6,
      vy: 1.2 + Math.random() * 2.1,
      vx: -0.5 + Math.random(),
      rot: Math.random() * Math.PI,
      vr: -0.08 + Math.random() * 0.16,
      color: colors[Math.floor(Math.random() * colors.length)],
      sway: Math.random() * Math.PI * 2,
    }));
    let start = 0;
    window.cancelAnimationFrame(confettiFrame);

    function draw(now) {
      if (!start) start = now;
      const elapsed = now - start;
      ctx.clearRect(0, 0, rect.width, rect.height);
      for (const p of pieces) {
        p.sway += 0.03;
        p.x += p.vx + Math.sin(p.sway) * 0.4;
        p.y += p.vy;
        p.rot += p.vr;
        if (p.y > rect.height + 20) p.y = -10;
        ctx.save();
        ctx.globalAlpha = Math.max(0, 1 - elapsed / 3600);
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        ctx.restore();
      }
      if (elapsed < 3400) confettiFrame = window.requestAnimationFrame(draw);
      else ctx.clearRect(0, 0, rect.width, rect.height);
    }
    confettiFrame = window.requestAnimationFrame(draw);
  }

  function findNextPuzzle(after, options) {
    const opts = options || {};
    const sameLevel = puzzleGroups
      .find((group) => group.level === after.difficulty)
      .puzzles.filter((p) => p.id !== after.id);
    const sameLevelUnsolved = sameLevel.filter((p) => !isPuzzleSolved(p));
    const allUnsolved = puzzles.filter((p) => p.id !== after.id && !isPuzzleSolved(p));
    if (opts.anyLevel) {
      return sameLevelUnsolved[0] || allUnsolved[0] || sameLevel[0] || null;
    }
    const group = puzzleGroups.find((g) => g.level === after.difficulty).puzzles;
    const position = group.findIndex((p) => p.id === after.id);
    if (group.length <= 1) return null;
    for (let step = 1; step < group.length; step++) {
      const candidate = group[(position + step) % group.length];
      if (!isPuzzleSolved(candidate) && candidate.id !== after.id) return candidate;
    }
    for (let step = 1; step < group.length; step++) {
      const candidate = group[(position + step) % group.length];
      if (candidate.id !== after.id) return candidate;
    }
    return null;
  }

  function isPuzzleSolved(puzzle) {
    if (state.puzzle && state.puzzle.id === puzzle.id) return state.solved;
    const save = store.saves[puzzle.id];
    return Boolean(save && save.solved);
  }

  function goToNextPuzzle() {
    if (!state.puzzle) return;
    saveCurrent();
    const next = findNextPuzzle(state.puzzle, { anyLevel: false });
    if (!next) {
      openPuzzleBook();
      return;
    }
    loadPuzzle(next, { scroll: true });
    showToast("已切换到「" + next.name + "」。");
  }

  function goToNextFromCompletion() {
    if (!state.puzzle) return;
    const next = findNextPuzzle(state.puzzle, { anyLevel: true });
    ui.completionDialog.close();
    if (!next) {
      showToast("题册里的题目都完成了。可以从题册重玩任意一道。");
      openPuzzleBook();
      return;
    }
    loadPuzzle(next, { scroll: true });
    showToast("新的题目已经打开：「" + next.name + "」。");
  }

  /* ------------------------------------------------------------------ */
  /* Puzzle book                                                        */
  /* ------------------------------------------------------------------ */

  function getPuzzleProgress(puzzle) {
    let values = new Array(81).fill(0);
    let solved = false;
    let started = false;
    let elapsed = 0;
    const current = state.puzzle && state.puzzle.id === puzzle.id;
    if (current) {
      values = state.board;
      solved = state.solved;
      started = state.timerStarted;
      elapsed = elapsedNow();
    } else {
      const save = store.saves[puzzle.id];
      if (save && typeof save.values === "string" && save.values.length === 81) {
        values = save.values.split("").map(Number);
        solved = Boolean(save.solved);
        started = Boolean(save.started) || (Number(save.elapsedMs) || 0) > 0;
        elapsed = Number(save.elapsedMs) || 0;
      }
    }
    let userFilled = 0;
    for (let i = 0; i < 81; i++) {
      if (!puzzle.givens.has(i) && values[i]) userFilled++;
    }
    const totalEmpty = 81 - puzzle.givens.size;
    const percent = solved ? 100 : Math.round((userFilled / totalEmpty) * 100);
    return {
      solved,
      started,
      userFilled,
      totalEmpty,
      percent,
      current,
      elapsed,
    };
  }

  function openPuzzleBook() {
    if (state.puzzle) saveCurrent();
    renderPuzzleBook();
    if (!ui.puzzleBookDialog.open) ui.puzzleBookDialog.showModal();
  }

  function renderPuzzleBook() {
    ui.puzzleGroups.replaceChildren();
    const fragment = document.createDocumentFragment();

    for (const group of puzzleGroups) {
      if (!group.puzzles.length) continue;
      const section = document.createElement("section");
      section.className = "puzzle-group";

      const title = document.createElement("div");
      title.className = "puzzle-group__title";
      title.dataset.level = group.level;
      title.innerHTML =
        "<span></span>" +
        escapeHtml(group.level) +
        " <small>" +
        escapeHtml(DIFFICULTY_NOTES[group.level] || "") +
        "</small>";
      section.append(title);

      const options = document.createElement("div");
      options.className = "puzzle-options";

      for (const puzzle of group.puzzles) {
        const progress = getPuzzleProgress(puzzle);
        const button = document.createElement("button");
        button.type = "button";
        button.className = "puzzle-option" + (progress.current ? " is-current" : "");
        if (progress.current) button.setAttribute("aria-current", "true");

        const nameExtra =
          progress.current && !progress.solved
            ? '<span class="difficulty-badge" data-level="' +
              escapeHtml(puzzle.difficulty) +
              '">正在解</span>'
            : "";
        let stateMarkup;
        if (progress.solved) {
          stateMarkup =
            '<span class="puzzle-option__state is-done"><span class="puzzle-tick">✓</span> 已完成</span>';
        } else if (progress.current) {
          stateMarkup =
            '<span class="puzzle-option__state is-progress"><strong>当前</strong> · ' +
            progress.percent +
            "%</span>";
        } else if (progress.started) {
          stateMarkup =
            '<span class="puzzle-option__state is-progress">进行中 ' +
            progress.percent +
            "%</span>";
        } else {
          stateMarkup = '<span class="puzzle-option__state">未开始</span>';
        }

        const timeText = progress.started
          ? "<i></i><span>" + escapeHtml(formatTime(progress.elapsed)) + "</span>"
          : "";
        button.innerHTML =
          '<span class="puzzle-option__number">' +
          String(puzzle.order + 1).padStart(2, "0") +
          "</span>" +
          '<span class="puzzle-option__main">' +
          '<span class="puzzle-option__name">' +
          escapeHtml(puzzle.name) +
          " " +
          nameExtra +
          "</span>" +
          '<span class="puzzle-option__meta"><span>' +
          puzzle.raw.givens.length +
          " 个起点</span><i></i><span>" +
          puzzle.cages.length +
          " 个笼子</span>" +
          timeText +
          "</span>" +
          "</span>" +
          stateMarkup;

        button.addEventListener("click", () => {
          ui.puzzleBookDialog.close();
          if (state.puzzle && puzzle.id === state.puzzle.id) return;
          loadPuzzle(puzzle, { scroll: true });
          showToast("已打开「" + puzzle.name + "」。");
        });
        options.append(button);
      }

      section.append(options);
      fragment.append(section);
    }

    const note = document.createElement("p");
    note.className = "puzzle-book__note";
    note.textContent =
      "进度保存在这台设备的浏览器中 · 换题、刷新都不会丢失 · 清除浏览器数据会一并清空";
    fragment.append(note);
    ui.puzzleGroups.append(fragment);
  }

  /* ------------------------------------------------------------------ */
  /* Tutorial                                                           */
  /* ------------------------------------------------------------------ */

  function nineGridDemo() {
    const cells = [];
    for (let row = 0; row < 9; row++) {
      for (let col = 0; col < 9; col++) {
        const classes = [];
        if (col === 2 || col === 5) classes.push("box-r");
        if (row === 2 || row === 5) classes.push("box-b");
        if (row === 4) classes.push("row-tint");
        if (col === 3) classes.push("col-tint");
        if (row >= 3 && row <= 5 && col >= 3 && col <= 5) classes.push("box-tint");
        cells.push("<i" + (classes.length ? ' class="' + classes.join(" ") + '"' : "") + "></i>");
      }
    }
    return (
      '<div class="lesson-grid-nine" aria-hidden="true">' +
      cells.join("") +
      "</div>" +
      '<div class="lesson-caption">第 5 行 · 第 4 列 · 第 5 宫</div>'
    );
  }

  const tutorialSlides = [
    {
      eyebrow: "规则 · 01 / 三条线",
      title: "先看三条线：行、列、宫",
      body:
        "杀手数独首先是一道标准数独：每一行、每一列、每一个 3×3 宫内，" +
        "<strong>1–9 都要恰好出现一次</strong>。笼子只是额外的线索，不会改变这条底层规则。",
      note: "把行、列、宫想成三张「已用数字清单」。每落一子，三张清单会同时更新。",
      visual: nineGridDemo,
    },
    {
      eyebrow: "规则 · 02 / 笼子",
      title: "虚线围住的，是一个「和」",
      body:
        "虚线框起来的相邻格子叫作<strong>笼子</strong>。左上角的数字是笼内所有数字的总和，" +
        "而且<strong>笼子里不能出现重复数字</strong>——即使它们不在同一行、列或宫。",
      note: "先看小笼子：两格和为 3 只能是 1 + 2；两格和为 17 只能是 8 + 9。",
      visual:
        '<div class="cage-lesson-wrap">' +
        '<div class="cage-lesson-grid" aria-hidden="true">' +
        '<span class="lesson-cell">3</span><span class="lesson-cell"></span><span class="lesson-cell"></span>' +
        '<span class="lesson-cell">9</span><span class="lesson-cell"></span><span class="lesson-cell"></span>' +
        '<span class="lesson-cell"></span><span class="lesson-cell"></span><span class="lesson-cell"></span>' +
        "</div>" +
        '<span class="cage-sumtag">12</span>' +
        '<span class="cage-lesson-outline"></span>' +
        "</div>" +
        '<div class="lesson-caption">两格之和为 12 · 数字不能重复</div>',
    },
    {
      eyebrow: "技巧 · 03 / 组合",
      title: "笼子越紧，线索越强",
      body:
        "知道一个笼子的和，就能反推它可能的组合。组合越少，限制就越强；再结合行、列、宫，就能确定某个数字只能落在某一格。",
      note: "不必背组合表。打开笔记，把小笼子的可能组合写下来，很多答案会自己浮现。",
      visual:
        '<div class="lesson-combo-stack">' +
        '<div class="lesson-combo"><div class="lesson-combo__sum">3</div><div class="lesson-combo__meta"><strong>两格笼</strong><span>唯一组合</span></div><div class="lesson-combo__digits">1 + 2</div></div>' +
        '<div class="lesson-combo"><div class="lesson-combo__sum">17</div><div class="lesson-combo__meta"><strong>两格笼</strong><span>唯一组合</span></div><div class="lesson-combo__digits">8 + 9</div></div>' +
        '<div class="lesson-combo"><div class="lesson-combo__sum">7</div><div class="lesson-combo__meta"><strong>三格笼</strong><span>唯一组合</span></div><div class="lesson-combo__digits">1 + 2 + 4</div></div>' +
        "</div>",
    },
    {
      eyebrow: "技巧 · 04 / 45 法则",
      title: "记住一个数：45",
      body:
        "每一行、每一列、每一宫都有 1 到 9，总和固定是 <strong>45</strong>。减去完整落在这个单元里的笼子，" +
        "剩余部分的和就知道了；如果只剩一个格子，答案就出来了。",
      note: "教练提示里出现「45 法则」时，先找完整笼子，再把它们从 45 里减掉。",
      visual:
        '<div class="lesson-formula">' +
        '<div class="lesson-formula__row"><span>整行</span><strong>45</strong></div>' +
        '<div class="lesson-formula__row"><span>完整笼子</span><strong>16 + 21</strong></div>' +
        '<div class="lesson-formula__line"></div>' +
        '<div class="lesson-formula__row"><span>剩余一格</span><strong>= 8</strong></div>' +
        "<p>45 − 16 − 21 = 8<br />剩余部分只有一个格子时，它的数字就被确定了。</p>" +
        "</div>",
    },
    {
      eyebrow: "技巧 · 05 / 假设排除",
      title: "单步走不通时，逐个排除",
      body:
        "选一个候选较少的空格，逐个假设它。每假设一个数字，就继续用唯一候选、单元唯一和笼内组合往后推；" +
        "一旦某格没有候选、某个单元没有位置，或某个笼子凑不出和，这个假设就被排除。",
      note: "这不是猜。每条失败分支都要指出具体矛盾；把所有其他候选都排除后，剩下的那个才是答案。",
      visual:
        '<div class="lesson-formula">' +
        '<div class="lesson-formula__row"><span>R8C5 候选</span><strong>1 2 3 4 8 9</strong></div>' +
        '<div class="lesson-formula__row"><span>假设 1</span><strong>笼子无解</strong></div>' +
        '<div class="lesson-formula__row"><span>假设 2</span><strong>第 8 宫无位置</strong></div>' +
        '<div class="lesson-formula__line"></div>' +
        '<div class="lesson-formula__row"><span>只剩</span><strong>4</strong></div>' +
        '<p>每条失败分支都要有具体矛盾，不能只写“试出来”。</p>' +
        "</div>",
    },
    {
      eyebrow: "开始 · 06 / 使用教室",
      title: "卡住时，先问「为什么」",
      body:
        "选中空格后按数字填入，错误答案会被学习模式温和拦下。" +
        "按 <strong>N</strong> 或底部的「填数 / 笔记」开关切换模式；进入笔记模式时，<strong>整张棋盘会变成笔记本般的暖杏色</strong>，数字只会记成候选。" +
        "按 <strong>H</strong> 让教练找出当前最容易的一步，每次提示都会写进右侧日志。",
      note: "手机上点棋盘右上角的灯泡按钮，也能请出教练。提示只展示数字、候选和推理，不会自动落子。真正的最后一步，永远留给你。",
      visual:
        '<div class="lesson-shortcuts">' +
        '<div class="lesson-shortcut"><kbd>N</kbd><span>切换填数 / 笔记，笔记时整板变暖色</span></div>' +
        '<div class="lesson-shortcut"><kbd>H</kbd><span>让教练分析当前最易一步</span></div>' +
        '<div class="lesson-shortcut"><kbd>⌘Z</kbd><span>撤销上一次填入或笔记</span></div>' +
        '<div class="lesson-shortcut"><kbd>?</kbd><span>随时再看一遍这节教学</span></div>' +
        "</div>",
    },
  ];

  function openTutorial() {
    tutorialPage = 0;
    renderTutorial();
    if (!ui.tutorialDialog.open) ui.tutorialDialog.showModal();
  }

  function renderTutorial() {
    const slide = tutorialSlides[tutorialPage];
    ui.tutorialStage.innerHTML =
      '<article class="lesson">' +
      '<div class="lesson__copy">' +
      '<div class="lesson__eyebrow">' +
      escapeHtml(slide.eyebrow) +
      "</div>" +
      '<h2 id="tutorialTitle">' +
      escapeHtml(slide.title) +
      "</h2>" +
      '<p class="lesson__lead">' +
      slide.body +
      "</p>" +
      '<div class="lesson-note"><span>✦</span><div>' +
      slide.note +
      "</div></div>" +
      "</div>" +
      '<div class="lesson__visual">' +
      (typeof slide.visual === "function" ? slide.visual() : slide.visual) +
      "</div>" +
      "</article>";

    ui.tutorialProgress.innerHTML = tutorialSlides
      .map((_, index) => '<span class="' + (index <= tutorialPage ? "is-done" : "") + '"></span>')
      .join("");
    ui.tutorialCount.textContent = tutorialPage + 1 + " / " + tutorialSlides.length;
    ui.tutorialPrevBtn.disabled = tutorialPage === 0;
    ui.tutorialPrevBtn.style.visibility = tutorialPage === 0 ? "hidden" : "visible";
    ui.tutorialNextBtn.textContent =
      tutorialPage === tutorialSlides.length - 1 ? "开始解题 →" : "继续";
    ui.tutorialStage.scrollTop = 0;
    ui.tutorialDialog.setAttribute("aria-labelledby", "tutorialTitle");
  }

  function closeTutorial() {
    if (!store.tutorialSeen) {
      store.tutorialSeen = true;
      writeStore();
    }
    if (ui.tutorialDialog.open) ui.tutorialDialog.close();
  }

  /* ------------------------------------------------------------------ */
  /* Confirm and resets                                                 */
  /* ------------------------------------------------------------------ */

  function requestConfirm(title, text, acceptLabel, onAccept) {
    ui.confirmTitle.textContent = title;
    ui.confirmText.textContent = text;
    ui.confirmAcceptBtn.textContent = acceptLabel;
    pendingConfirm = typeof onAccept === "function" ? onAccept : null;
    if (!ui.confirmDialog.open) ui.confirmDialog.showModal();
  }

  function resetCurrentPuzzle() {
    if (!state.puzzle) return;
    const puzzle = state.puzzle;
    delete store.saves[puzzle.id];
    writeStore();
    state.hint = null;
    state.hintStale = false;
    loadPuzzle(puzzle, { reset: true, scroll: true });
    showToast("「" + puzzle.name + "」已经回到起点。");
  }

  /* ------------------------------------------------------------------ */
  /* Event wiring                                                       */
  /* ------------------------------------------------------------------ */

  function bindEvents() {
    buildNumberPad();

    ui.board.addEventListener("click", (event) => {
      const target = event.target.closest(".cell");
      if (!target || !ui.board.contains(target)) return;
      const index = Number(target.dataset.cell);
      if (Number.isInteger(index)) selectCell(index, { focus: true });
    });

    ui.numberPad.addEventListener("click", (event) => {
      const button = event.target.closest(".num-key");
      if (!button || button.disabled) return;
      const digit = Number(button.dataset.digit);
      if (Number.isInteger(digit)) enterSelectedDigit(digit, false);
    });

    ui.notesToggle.addEventListener("click", () => setNoteMode(!state.noteMode));
    ui.digitModeBtn.addEventListener("click", () => setNoteMode(false));
    ui.eraseBtn.addEventListener("click", eraseSelected);
    ui.undoBtn.addEventListener("click", undo);
    ui.hintBtn.addEventListener("click", () => requestHint("coach"));
    ui.quickHintBtn.addEventListener("click", () => requestHint("board"));
    ui.restartBtn.addEventListener("click", () => {
      if (state.solved) {
        requestConfirm(
          "重开这道题？",
          "你已经完成了这道题。重新开始会把盘面、用时和日志一起清零。",
          "重新开始",
          resetCurrentPuzzle
        );
      } else {
        requestConfirm(
          "重新开始本题？",
          "当前已填的数字、笔记和日志都会被清空。这道题会回到起点。",
          "重新开始",
          resetCurrentPuzzle
        );
      }
    });

    ui.nextPuzzleBtn.addEventListener("click", goToNextPuzzle);
    ui.puzzleBookBtn.addEventListener("click", openPuzzleBook);
    ui.tutorialOpenBtn.addEventListener("click", () => openTutorial());

    ui.logTab.addEventListener("click", () => setTab("log", true));
    ui.manualTab.addEventListener("click", () => setTab("manual", false));

    ui.tutorialCloseBtn.addEventListener("click", closeTutorial);
    ui.tutorialSkipBtn.addEventListener("click", closeTutorial);
    ui.tutorialPrevBtn.addEventListener("click", () => {
      if (tutorialPage > 0) {
        tutorialPage--;
        renderTutorial();
      }
    });
    ui.tutorialNextBtn.addEventListener("click", () => {
      if (tutorialPage < tutorialSlides.length - 1) {
        tutorialPage++;
        renderTutorial();
      } else {
        closeTutorial();
      }
    });
    ui.tutorialDialog.addEventListener("close", () => {
      if (!store.tutorialSeen) {
        store.tutorialSeen = true;
        writeStore();
      }
    });

    ui.puzzleBookCloseBtn.addEventListener("click", () => ui.puzzleBookDialog.close());

    ui.confirmCancelBtn.addEventListener("click", () => {
      pendingConfirm = null;
      ui.confirmDialog.close();
    });
    ui.confirmAcceptBtn.addEventListener("click", () => {
      const action = pendingConfirm;
      pendingConfirm = null;
      ui.confirmDialog.close();
      if (action) action();
    });
    ui.confirmDialog.addEventListener("close", () => {
      pendingConfirm = null;
    });

    ui.completionStayBtn.addEventListener("click", () => ui.completionDialog.close());
    ui.completionNextBtn.addEventListener("click", goToNextFromCompletion);

    ui.brand.addEventListener("click", (event) => {
      event.preventDefault();
      window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? "auto" : "smooth" });
    });

    document.addEventListener("keydown", (event) => {
      if (isAnyDialogOpen()) return;
      if (event.target instanceof HTMLElement) {
        const tag = event.target.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA" || event.target.isContentEditable) return;
      }

      if (event.key === "?" || (event.key === "/" && event.shiftKey)) {
        event.preventDefault();
        openTutorial();
        return;
      }
      if (event.key === "h" || event.key === "H") {
        event.preventDefault();
        requestHint("keyboard");
        return;
      }
      if (event.key === "n" || event.key === "N") {
        event.preventDefault();
        toggleNoteMode();
        return;
      }
      if (
        (event.metaKey || event.ctrlKey) &&
        !event.shiftKey &&
        (event.key === "z" || event.key === "Z")
      ) {
        event.preventDefault();
        undo();
        return;
      }
      if (event.key === "Backspace" || event.key === "Delete") {
        event.preventDefault();
        eraseSelected();
        return;
      }
      if (/^[1-9]$/.test(event.key)) {
        event.preventDefault();
        const forceNote = event.shiftKey;
        enterSelectedDigit(Number(event.key), forceNote);
        return;
      }
      if (/^Arrow(Up|Down|Left|Right)$/.test(event.key)) {
        event.preventDefault();
        if (state.selected == null) {
          selectCell(findFirstEmpty(), { focus: true });
          return;
        }
        let row = Math.floor(state.selected / 9);
        let col = state.selected % 9;
        if (event.key === "ArrowUp") row = Math.max(0, row - 1);
        if (event.key === "ArrowDown") row = Math.min(8, row + 1);
        if (event.key === "ArrowLeft") col = Math.max(0, col - 1);
        if (event.key === "ArrowRight") col = Math.min(8, col + 1);
        selectCell(row * 9 + col, { focus: true });
      }
    });

    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        pauseTimer();
        saveCurrent();
      } else if (state.timerStarted && !state.solved) {
        state.runningSince = Date.now();
        updateTimer();
      }
    });

    window.addEventListener("beforeunload", () => {
      pauseTimer();
      saveCurrent();
    });

    window.addEventListener("resize", () => {
      if (ui.completionDialog.open) {
        const canvas = ui.confettiCanvas;
        const ctx = canvas.getContext("2d");
        if (ctx) {
          canvas.width = canvas.offsetWidth;
          canvas.height = canvas.offsetHeight;
        }
      }
    });
  }

  /* ------------------------------------------------------------------ */
  /* Boot                                                               */
  /* ------------------------------------------------------------------ */

  function keepBoardSquare() {
    window.cancelAnimationFrame(boardSquareFrame);
    boardSquareFrame = window.requestAnimationFrame(() => {
      if (!ui.board || !state.puzzle) return;
      const sidePad =
        window.matchMedia && window.matchMedia(SIDE_PAD_MEDIA).matches;

      if (sidePad && ui.playBody && ui.boardFrame && ui.inputArea) {
        const computed = window.getComputedStyle(ui.playBody);
        const gap = parseFloat(computed.columnGap) || 14;
        const railWidth = ui.inputArea.getBoundingClientRect().width;
        const maxWidth = ui.playBody.clientWidth - railWidth - gap;
        const absoluteTop =
          ui.boardFrame.getBoundingClientRect().top + window.scrollY;
        const maxHeight = window.innerHeight - absoluteTop - 16;
        const size = Math.max(
          140,
          Math.floor(Math.min(maxWidth, maxHeight, 620))
        );
        const px = size + "px";
        if (ui.board.style.width !== px) ui.board.style.width = px;
        if (ui.board.style.height !== px) ui.board.style.height = px;
        return;
      }

      if (ui.board.style.width) ui.board.style.width = "";
      const rect = ui.board.getBoundingClientRect();
      if (!rect.width) return;
      if (Math.abs(rect.width - rect.height) > 0.5) {
        ui.board.style.height = rect.width + "px";
      }
    });
  }

  function syncCompactChrome() {
    const compact =
      window.matchMedia && window.matchMedia(COMPACT_CHROME_MEDIA).matches;
    if (compact) {
      if (ui.gameHeadingSide.parentNode !== ui.playToolbarRight) {
        ui.playToolbarRight.prepend(ui.gameHeadingSide);
      }
    } else if (ui.gameHeadingSide.parentNode !== ui.gameHeading) {
      ui.gameHeading.append(ui.gameHeadingSide);
    }
    keepBoardSquare();
  }

  function init() {
    const active =
      (store.activePuzzleId && puzzleById.get(store.activePuzzleId)) || puzzles[0];
    bindEvents();
    syncCompactChrome();
    const compactMedia = window.matchMedia
      ? window.matchMedia(COMPACT_CHROME_MEDIA)
      : null;
    if (compactMedia) {
      if (compactMedia.addEventListener) compactMedia.addEventListener("change", syncCompactChrome);
      else if (compactMedia.addListener) compactMedia.addListener(syncCompactChrome);
    }
    window.addEventListener("resize", keepBoardSquare);
    window.addEventListener("orientationchange", keepBoardSquare);
    if (window.ResizeObserver) {
      boardResizeObserver = new ResizeObserver(keepBoardSquare);
      boardResizeObserver.observe(ui.board);
    }
    const hadPriorProgress =
      Boolean(store.activePuzzleId) &&
      Boolean(store.saves[active.id]) &&
      (Number(store.saves[active.id].elapsedMs) > 0 || Boolean(store.saves[active.id].started)) &&
      !Boolean(store.saves[active.id].solved);
    loadPuzzle(active, { scroll: false });
    setTab("log", false);

    window.setInterval(() => {
      if (state.runningSince) updateTimer();
    }, 1000);

    window.setInterval(() => {
      if (state.timerStarted && !state.solved) saveCurrent();
    }, 10000);

    if (hadPriorProgress) {
      window.setTimeout(() => showToast("已恢复上次的进度，继续吧。"), 650);
    }

    if (!store.tutorialSeen) {
      window.setTimeout(() => {
        if (!isAnyDialogOpen()) openTutorial();
      }, 520);
    }
  }

  init();
})();
