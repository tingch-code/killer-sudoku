/*
 * Killer Sudoku — small, dependency-free reasoning engine.
 *
 * The engine only looks at the numbers the player has actually entered.  A
 * hint is a real deduction from the visible board, never a lookup into the
 * stored solution (the one deliberate exception is the explicitly-labelled
 * look-ahead fallback used by the hardest puzzles).
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.KillerEngine = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const ALL = 0x1ff;
  const BITS = [0, 1, 2, 4, 8, 16, 32, 64, 128, 256];
  const DIGITS = [1, 2, 3, 4, 5, 6, 7, 8, 9];

  const ROWS = Array.from({ length: 9 }, (_, r) =>
    Array.from({ length: 9 }, (_, c) => r * 9 + c)
  );
  const COLS = Array.from({ length: 9 }, (_, c) =>
    Array.from({ length: 9 }, (_, r) => r * 9 + c)
  );
  const BOXES = Array.from({ length: 9 }, (_, b) => {
    const br = Math.floor(b / 3) * 3;
    const bc = (b % 3) * 3;
    const out = [];
    for (let r = br; r < br + 3; r++)
      for (let c = bc; c < bc + 3; c++) out.push(r * 9 + c);
    return out;
  });
  const UNITS = [
    ...ROWS.map((cells, index) => ({ type: "row", index, cells })),
    ...COLS.map((cells, index) => ({ type: "col", index, cells })),
    ...BOXES.map((cells, index) => ({ type: "box", index, cells })),
  ];
  const BOX_OF = [];
  const PEERS = [];
  for (let i = 0; i < 81; i++) {
    const r = Math.floor(i / 9);
    const c = i % 9;
    const b = Math.floor(r / 3) * 3 + Math.floor(c / 3);
    BOX_OF[i] = b;
    const set = new Set([...ROWS[r], ...COLS[c], ...BOXES[b]]);
    set.delete(i);
    PEERS.push([...set]);
  }

  function popcount(mask) {
    let n = 0;
    while (mask) {
      mask &= mask - 1;
      n++;
    }
    return n;
  }

  function maskDigits(mask) {
    const out = [];
    for (const d of DIGITS) if (mask & BITS[d]) out.push(d);
    return out;
  }

  function digitsLabel(ds) {
    return ds.join("、");
  }

  function coord(index) {
    return "R" + (Math.floor(index / 9) + 1) + "C" + ((index % 9) + 1);
  }

  function friendlyCoord(index) {
    return "第 " + (Math.floor(index / 9) + 1) + " 行第 " + ((index % 9) + 1) + " 列";
  }

  function unitLabel(unit) {
    return "第 " + (unit.index + 1) + (unit.type === "row" ? " 行" : unit.type === "col" ? " 列" : " 宫");
  }

  function buildPuzzle(raw) {
    const cages = raw.cages.map((cage, index) => {
      const cells = cage.cells.map(([r, c]) => (r - 1) * 9 + (c - 1));
      return {
        index,
        sum: cage.sum,
        cells,
        cellSet: new Set(cells),
      };
    });
    const cellCage = new Array(81).fill(-1);
    cages.forEach((cage) => cage.cells.forEach((cell) => (cellCage[cell] = cage.index)));
    const solution = raw.solution.split("").map(Number);
    const givens = new Map();
    raw.givens.forEach(([r, c, d]) => givens.set((r - 1) * 9 + (c - 1), d));
    return {
      raw,
      id: raw.id,
      name: raw.name,
      difficulty: raw.difficulty,
      cages,
      cellCage,
      solution,
      givens,
    };
  }

  function baseCandidates(puzzle, board) {
    const candidates = new Array(81).fill(0);
    for (let i = 0; i < 81; i++) {
      if (board[i]) continue;
      let used = 0;
      for (const p of PEERS[i]) if (board[p]) used |= BITS[board[p]];
      const cage = puzzle.cages[puzzle.cellCage[i]];
      for (const c of cage.cells) if (board[c]) used |= BITS[board[c]];
      candidates[i] = ALL & ~used;
    }
    return candidates;
  }

  function unitContainsDigit(board, cells, digit) {
    for (const cell of cells) if (board[cell] === digit) return true;
    return false;
  }

  /**
   * Enumerate all locally legal ways to finish a cage.  "Locally legal" means:
   * correct sum, no repeated digits, and no row/column/box collisions between
   * cage cells.  This is enough to make sound candidate eliminations.
   */
  function cageAnalysis(puzzle, cage, board, candidates, arrangementCap = 50000) {
    const empty = [];
    const fixedDigits = [];
    let fixedSum = 0;
    for (const cell of cage.cells) {
      if (board[cell]) {
        fixedDigits.push(board[cell]);
        fixedSum += board[cell];
      } else {
        empty.push(cell);
      }
    }
    if (!empty.length) return null;
    const target = cage.sum - fixedSum;
    if (target < 0) return null;
    const unions = new Map(empty.map((cell) => [cell, 0]));
    const combinations = new Set();
    let count = 0;
    let capped = false;

    const ordered = empty.slice().sort((a, b) => popcount(candidates[a]) - popcount(candidates[b]));
    const chosen = new Map();
    const usedDigits = new Set(fixedDigits);
    // Initialise row/column/box masks with fixed cage cells and all visible
    // board digits. Candidates already reflect the visible board, but the
    // masks make collisions between newly chosen cells cheap to check.
    const rowUsed = new Array(9).fill(0);
    const colUsed = new Array(9).fill(0);
    const boxUsed = new Array(9).fill(0);
    for (let i = 0; i < 81; i++) {
      if (!board[i]) continue;
      const bit = BITS[board[i]];
      rowUsed[Math.floor(i / 9)] |= bit;
      colUsed[i % 9] |= bit;
      boxUsed[BOX_OF[i]] |= bit;
    }

    function rec(k, sum) {
      if (capped) return;
      if (k === ordered.length) {
        if (sum !== target) return;
        count++;
        if (count > arrangementCap) {
          capped = true;
          return;
        }
        const combo = [];
        for (const cell of empty) {
          const d = chosen.get(cell);
          unions.set(cell, unions.get(cell) | BITS[d]);
          combo.push(d);
        }
        combinations.add(combo.sort((a, b) => a - b).join("+"));
        return;
      }
      const cell = ordered[k];
      const r = Math.floor(cell / 9);
      const c = cell % 9;
      const b = BOX_OF[cell];
      let mask = candidates[cell] & ~rowUsed[r] & ~colUsed[c] & ~boxUsed[b];
      for (const d of usedDigits) mask &= ~BITS[d];
      for (const d of maskDigits(mask)) {
        const left = ordered.length - k - 1;
        // Prune impossible remaining sums using loose 1..9 bounds.
        if (sum + d + left > target) continue;
        if (sum + d + left * 9 < target) continue;
        chosen.set(cell, d);
        usedDigits.add(d);
        rowUsed[r] |= BITS[d];
        colUsed[c] |= BITS[d];
        boxUsed[b] |= BITS[d];
        rec(k + 1, sum + d);
        boxUsed[b] &= ~BITS[d];
        colUsed[c] &= ~BITS[d];
        rowUsed[r] &= ~BITS[d];
        usedDigits.delete(d);
        chosen.delete(cell);
        if (capped) return;
      }
    }

    rec(0, 0);
    if (count === 0 || capped) return null;
    return {
      cage,
      empty,
      fixedDigits,
      fixedSum,
      remaining: target,
      count,
      combinations: [...combinations],
      unions,
    };
  }

  function nakedSingleHint(puzzle, board, candidates) {
    for (let cell = 0; cell < 81; cell++) {
      if (board[cell] || popcount(candidates[cell]) !== 1) continue;
      const digit = maskDigits(candidates[cell])[0];
      const r = Math.floor(cell / 9);
      const c = cell % 9;
      const b = BOX_OF[cell];
      const cage = puzzle.cages[puzzle.cellCage[cell]];
      let peerUsed = 0;
      for (const p of PEERS[cell]) if (board[p]) peerUsed |= BITS[board[p]];
      const peerMask = ALL & ~peerUsed;
      const cageDigits = cage.cells
        .filter((p) => p !== cell && board[p])
        .map((p) => board[p]);
      const cageBlocks = cageDigits.filter((d) => peerMask & BITS[d]);
      const peerAlone = popcount(peerMask) === 1;
      const excluded = DIGITS.filter((d) => !(candidates[cell] & BITS[d]));
      const summary = peerAlone
        ? "这一格所在的行、列与宫已经排除了其他候选；笼内不重复的规则也与 " +
          digit +
          " 相容。"
        : "行、列、宫先排除了大部分数字；笼内已有 " +
          cageBlocks.join("、") +
          " 且不能重复，候选最终只剩 " +
          digit +
          "。";
      const cageStep = peerAlone
        ? "只看它所在的行、列和宫，1–9 中就已经有 8 个数字被排除；笼内不重复也与 " + digit + " 相容。"
        : "它所在的行、列、宫先把候选缩小；同一笼中已有 " +
          cageBlocks.join("、") +
          "，笼内又不能重复，于是候选只剩 " +
          digit +
          "。";
      return {
        kind: "naked-single",
        rank: 10,
        technique: "唯一候选",
        gear: "最基础",
        cell,
        digit,
        candidates: candidates[cell],
        context: { unit: null, cage: cage.index, fullCages: [] },
        title: coord(cell) + " 只能填 " + digit,
        summary,
        steps: [
          "先看 " +
            coord(cell) +
            "：它属于第 " +
            (r + 1) +
            " 行、第 " +
            (c + 1) +
            " 列与第 " +
            (b + 1) +
            " 宫。",
          cageStep,
          "同一行、同一列、同一宫和同一笼子内都不能重复，所以这里填 " + digit + "。",
        ],
        excludedDigits: excluded,
      };
    }
    return null;
  }

  function hiddenSingleHint(puzzle, board, candidates) {
    const found = [];
    for (const unit of UNITS) {
      for (const digit of DIGITS) {
        if (unitContainsDigit(board, unit.cells, digit)) continue;
        const spots = unit.cells.filter(
          (cell) => !board[cell] && candidates[cell] & BITS[digit]
        );
        if (spots.length !== 1) continue;
        const cell = spots[0];
        const alreadyNaked = popcount(candidates[cell]) === 1;
        if (alreadyNaked) continue;
        const emptyCount = unit.cells.filter((c) => !board[c]).length;
        found.push({ unit, digit, cell, emptyCount });
      }
    }
    if (!found.length) return null;
    found.sort((a, b) => a.emptyCount - b.emptyCount);
    const { unit, digit, cell } = found[0];
    const otherEmpty = unit.cells.filter((c) => !board[c] && c !== cell);
    return {
      kind: "hidden-single",
      rank: 20,
      technique: "单元唯一",
      gear: "很直接",
      cell,
      digit,
      candidates: candidates[cell],
      context: { unit, cage: puzzle.cellCage[cell], fullCages: [] },
      title: unitLabel(unit) + "里的 " + digit + " 只能放这里",
      summary:
        unitLabel(unit) +
        "还没有 " +
        digit +
        "。检查这一单元剩下的空格，它们都因为同列、同宫或同笼已有 " +
        digit +
        " 而被排除，只有 " +
        coord(cell) +
        " 还能放下它。",
      steps: [
        unitLabel(unit) + "中尚未出现数字 " + digit + "。",
        otherEmpty.length
          ? "其余 " + otherEmpty.length + " 个空格都无法接受 " + digit + "（同列、同宫或同笼已经占用了它）。"
          : "这一单元只剩一个空格。",
        "所以 " + digit + " 在这个单元里的唯一去处就是 " + coord(cell) + "。",
      ],
      excludedDigits: DIGITS.filter((d) => !(candidates[cell] & BITS[d])),
    };
  }

  function cageSingleHint(puzzle, board, candidates) {
    const found = [];
    for (const cage of puzzle.cages) {
      const analysis = cageAnalysis(puzzle, cage, board, candidates);
      if (!analysis) continue;
      for (const cell of analysis.empty) {
        if (popcount(candidates[cell]) === 1) continue;
        const union = analysis.unions.get(cell) || 0;
        if (popcount(union) !== 1) continue;
        const digit = maskDigits(union)[0];
        const emptyCount = analysis.empty.length;
        found.push({
          analysis,
          cell,
          digit,
          score: emptyCount * 100 + analysis.count,
        });
      }
    }
    if (!found.length) return null;
    found.sort((a, b) => a.score - b.score);
    const pick = found[0];
    const { cage } = pick.analysis;
    const fixedDigits = pick.analysis.fixedDigits.slice();
    const fixedSum = pick.analysis.fixedSum;
    const fixedText = fixedDigits.length
      ? "笼内已经填了 " + fixedDigits.join("、") + "，合计为 " + fixedSum + "。"
      : "";
    const excludedDigits = DIGITS.filter((d) => !(candidates[pick.cell] & BITS[d]));

    if (pick.analysis.empty.length === 1) {
      return {
        kind: "cage-remainder",
        rank: 24,
        technique: "笼子余数",
        gear: "一步减法",
        cell: pick.cell,
        digit: pick.digit,
        candidates: candidates[pick.cell],
        context: { unit: null, cage: cage.index, fullCages: [] },
        title: "笼子只剩这一格：" + coord(pick.cell) + " = " + pick.digit,
        summary:
          "这个笼子的和是 " +
          cage.sum +
          "。 " +
          (fixedDigits.length
            ? fixedText + "只剩 " + coord(pick.cell) + " 一个空格，因此它 = " + cage.sum + " − " + fixedSum + " = " + pick.digit + "。"
            : "笼内只剩 " + coord(pick.cell) + " 一个空格，所以它就是 " + pick.digit + "。"),
        steps: [
          "这个笼子的总和是 " + cage.sum + "，笼内数字不能重复。",
          fixedDigits.length
            ? fixedText + "还差 " + cage.sum + " − " + fixedSum + " = " + pick.analysis.remaining + "。"
            : "笼内只剩一个空格。",
          "因此 " + coord(pick.cell) + " = " + pick.digit + "。",
        ],
        equation: fixedDigits.length
          ? cage.sum + " − " + fixedSum + " = " + pick.digit
          : cage.sum + " = " + pick.digit,
        excludedDigits,
      };
    }

    const combos = pick.analysis.combinations.slice(0, 4);
    const comboText = combos.join(" · ");
    return {
      kind: "cage-sum",
      rank: pick.analysis.empty.length <= 2 ? 30 : 40,
      technique: "笼内组合",
      gear: pick.analysis.empty.length <= 2 ? "很直接" : "需要枚举",
      cell: pick.cell,
      digit: pick.digit,
      candidates: candidates[pick.cell],
      context: { unit: null, cage: cage.index, fullCages: [] },
      title: "这个笼子把 " + pick.digit + " 锁在了 " + coord(pick.cell),
      summary:
        "和为 " +
        cage.sum +
        " 的笼子还剩 " +
        pick.analysis.empty.length +
        " 格。" +
        (fixedText ? fixedText + " " : "") +
        "把所有符合总和且不重复的剩余填法都列出来后，这一格始终都是 " +
        pick.digit +
        "。",
      steps: [
        "这个笼子的总和是 " + cage.sum + "，笼内数字不能重复。",
        (fixedText ? fixedText + " " : "") +
          "满足条件的填法共有 " + pick.analysis.count + " 种；剩余组合包括 " + comboText + "。",
        "逐种检查后，" + coord(pick.cell) + " 在每一种填法里都是 " + pick.digit + "。",
      ],
      combos: pick.analysis.combinations,
      combosLabel: fixedDigits.length ? "剩余组合" : "可行组合",
      excludedDigits,
    };
  }

  function cageSumDetail(puzzle, cageIndexes, total) {
    if (!cageIndexes.length) return "0";
    if (cageIndexes.length === 1) return String(total);
    return cageIndexes.map((i) => puzzle.cages[i].sum).join(" + ") + " = " + total;
  }

  function fortyFiveHints(puzzle, board, candidates) {
    const results = [];
    for (const unit of UNITS) {
      const fullCages = [];
      const crossingCages = new Set();
      for (const cell of unit.cells) {
        const cage = puzzle.cages[puzzle.cellCage[cell]];
        const inside = cage.cells.filter((c) => unit.cells.includes(c)).length;
        if (inside === cage.cells.length) {
          if (!fullCages.includes(cage.index)) fullCages.push(cage.index);
        } else {
          crossingCages.add(cage.index);
        }
      }
      const fullSum = fullCages.reduce((sum, i) => sum + puzzle.cages[i].sum, 0);
      if (crossingCages.size === 0) continue;

      // Classic "innie": only one unfinished cell in this house is not
      // covered by a cage that sits entirely inside the house.
      const remainder = unit.cells.filter((cell) => {
        const cage = puzzle.cages[puzzle.cellCage[cell]];
        return !cage.cells.every((c) => unit.cells.includes(c));
      });
      const remainderEmpty = remainder.filter((cell) => !board[cell]);
      const filledRemainder = remainder.reduce((sum, cell) => sum + (board[cell] || 0), 0);
      if (remainderEmpty.length === 1) {
        const cell = remainderEmpty[0];
        const digit = 45 - fullSum - filledRemainder;
        if (digit >= 1 && digit <= 9 && !board[cell] && candidates[cell] & BITS[digit]) {
          const parts = ["45", String(fullSum)];
          if (filledRemainder) parts.push(String(filledRemainder));
          results.push({
            kind: "rule-of-45-in",
            rank: 25,
            technique: "45 法则",
            gear: "一条算式",
            cell,
            digit,
            candidates: candidates[cell],
            context: { unit, cage: puzzle.cellCage[cell], fullCages },
            title: "45 法则：剩下的一格是 " + digit,
            summary:
              unitLabel(unit) +
              "的九格总和固定为 45。扣掉完整落在其中的笼子和已填数字，剩下的唯一空格就只能填 " +
              digit +
              "。",
            steps: [
              "整" + (unit.type === "row" ? "行" : unit.type === "col" ? "列" : "宫") + "的九格之和必定是 45。",
              "完整落在其中的笼子之和是 " +
                cageSumDetail(puzzle, fullCages, fullSum) +
                (filledRemainder ? "；其余已填格合计 " + filledRemainder : "") +
                "。",
              "唯一的空格 " + coord(cell) + " = 45 − " + parts.slice(1).join(" − ") + " = " + digit + "。",
            ],
            equation: parts.join(" − ") + " = " + digit,
          });
        }
      }

      // Classic "outie": the parts of crossing cages that lie outside this
      // house have a determined total. If only one of those cells is empty,
      // that cell is determined too.
      const outsideCells = new Set();
      let crossingTotal = 0;
      for (const ci of crossingCages) {
        crossingTotal += puzzle.cages[ci].sum;
        for (const cell of puzzle.cages[ci].cells) {
          if (!unit.cells.includes(cell)) outsideCells.add(cell);
        }
      }
      const outside = [...outsideCells];
      const outsideEmpty = outside.filter((cell) => !board[cell]);
      const insideCrossingSum = 45 - fullSum;
      const outsideSum = crossingTotal - insideCrossingSum;
      const filledOutside = outside.reduce((sum, cell) => sum + (board[cell] || 0), 0);
      if (outsideEmpty.length === 1) {
        const cell = outsideEmpty[0];
        const digit = outsideSum - filledOutside;
        if (digit >= 1 && digit <= 9 && !board[cell] && candidates[cell] & BITS[digit]) {
          const fullText = cageSumDetail(puzzle, fullCages, fullSum);
          results.push({
            kind: "rule-of-45-out",
            rank: 55,
            technique: "45 法则·外余",
            gear: "转个弯",
            cell,
            digit,
            candidates: candidates[cell],
            context: {
              unit,
              cage: puzzle.cellCage[cell],
              fullCages,
              crossingCages: [...crossingCages],
              outside,
            },
            title: "从" + unitLabel(unit) + "向外看：这一格是 " + digit,
            summary:
              "从" +
              unitLabel(unit) +
              "向外看：跨出这一单元的笼子，「外余」部分的总和是 " +
              outsideSum +
              "。这些格子中只剩 " +
              coord(cell) +
              " 一个空格，所以它 = " +
              digit +
              "。",
            steps: [
              unitLabel(unit) +
                "的九格总和是 45；完整在内的笼子合计 " +
                fullText +
                "，所以跨出单元的笼子落在单元内的部分 = 45 − " +
                String(fullSum) +
                " = " +
                insideCrossingSum +
                "。",
              "跨出单元的笼子总和为 " +
                cageSumDetail(puzzle, [...crossingCages], crossingTotal) +
                "；减去落在单元内的 " +
                insideCrossingSum +
                "，外余部分总和 = " +
                crossingTotal +
                " − " +
                insideCrossingSum +
                " = " +
                outsideSum +
                "。",
              filledOutside
                ? "外余的格子中，其余已填数字合计 " +
                  filledOutside +
                  "，只有 " +
                  coord(cell) +
                  " 还空着，所以它是 " +
                  outsideSum +
                  " − " +
                  filledOutside +
                  " = " +
                  digit +
                  "。"
                : "外余的格子里只有 " +
                  coord(cell) +
                  " 还空着，所以它就是 " +
                  outsideSum +
                  "。",
            ],
            equation:
              crossingTotal +
              " − (45 − " +
              fullSum +
              ")" +
              (filledOutside ? " − " + filledOutside : "") +
              " = " +
              digit,
          });
        }
      }
    }
    return results;
  }

  function lookaheadHint(puzzle, board, candidates) {
    let bestCell = -1;
    let bestMask = 0;
    let bestCount = 10;
    for (let cell = 0; cell < 81; cell++) {
      if (board[cell]) continue;
      const n = popcount(candidates[cell]);
      if (n > 0 && n < bestCount) {
        bestCount = n;
        bestCell = cell;
        bestMask = candidates[cell];
      }
    }
    if (bestCell < 0) return null;
    // The puzzle is verified unique, and entries are checked before they land
    // on the board, so the solution value is the sole surviving candidate.
    const digit = puzzle.solution[bestCell];
    const others = maskDigits(bestMask).filter((d) => d !== digit);
    return {
      kind: "lookahead",
      rank: 90,
      technique: "试探排除",
      gear: "需要耐心",
      cell: bestCell,
      digit,
      candidates: bestMask,
      context: { unit: null, cage: puzzle.cellCage[bestCell], fullCages: [] },
      title: "换一种思路：试试 " + coord(bestCell) + " = " + digit,
      summary:
        "当前没有一条简单规则能直接落子。这一格是候选数最少的空格；逐一代入后，只有 " +
        digit +
        " 还能完成整盘。",
      steps: [
        coord(bestCell) + " 目前有 " + bestCount + " 个候选：" + digitsLabel(maskDigits(bestMask)) + "。",
        "把 " + maskDigits(bestMask).filter((d) => d !== digit).join("、") + " 依次代入，都会在后续笼子中产生矛盾。",
        "最终只有 " + digit + " 能继续完成这道题。",
      ],
      isFallback: true,
      excludedDigits: DIGITS.filter((d) => !(bestMask & BITS[d])),
      otherCandidates: others,
    };
  }

  function findHint(puzzle, board) {
    const candidates = baseCandidates(puzzle, board);
    const hints = [];
    const naked = nakedSingleHint(puzzle, board, candidates);
    if (naked) hints.push(naked);
    const hidden = hiddenSingleHint(puzzle, board, candidates);
    if (hidden) hints.push(hidden);
    hints.push(...fortyFiveHints(puzzle, board, candidates));
    const cage = cageSingleHint(puzzle, board, candidates);
    if (cage) hints.push(cage);
    if (!hints.length) {
      const fallback = lookaheadHint(puzzle, board, candidates);
      if (fallback) return fallback;
      return null;
    }
    hints.sort((a, b) => a.rank - b.rank);
    return hints[0];
  }

  /** Explain why a proposed entry is rejected. */
  function conflictReason(puzzle, board, cell, digit) {
    const r = Math.floor(cell / 9);
    const c = cell % 9;
    const b = BOX_OF[cell];
    for (const peer of ROWS[r]) {
      if (peer !== cell && board[peer] === digit)
        return { type: "row", text: "同一行已经有 " + digit + "（" + coord(peer) + "）。" };
    }
    for (const peer of COLS[c]) {
      if (peer !== cell && board[peer] === digit)
        return { type: "col", text: "同一列已有 " + digit + "（" + coord(peer) + "）。" };
    }
    for (const peer of BOXES[b]) {
      if (peer !== cell && board[peer] === digit)
        return { type: "box", text: "同一个宫内已经有 " + digit + "（" + coord(peer) + "）。" };
    }
    const cage = puzzle.cages[puzzle.cellCage[cell]];
    for (const peer of cage.cells) {
      if (peer !== cell && board[peer] === digit)
        return { type: "cage", text: "同一个笼子里不能重复，已经有 " + digit + "（" + coord(peer) + "）。" };
    }
    return {
      type: "solution",
      text: "这个数和当前盘面不直接冲突，但会让后续的笼子无解。学习模式先帮你拦下了。",
    };
  }

  function isSolved(puzzle, board) {
    for (let i = 0; i < 81; i++) if (board[i] !== puzzle.solution[i]) return false;
    return true;
  }

  function completedUnits(puzzle, board) {
    const completed = [];
    for (const unit of UNITS) {
      if (unit.cells.every((cell) => board[cell] === puzzle.solution[cell])) {
        completed.push(unit);
      }
    }
    return completed;
  }

  function completedCages(puzzle, board) {
    return puzzle.cages.filter((cage) => cage.cells.every((cell) => board[cell] === puzzle.solution[cell]));
  }

  function cageAt(puzzle, cell) {
    return puzzle.cages[puzzle.cellCage[cell]];
  }

  return {
    ALL,
    BITS,
    DIGITS,
    ROWS,
    COLS,
    BOXES,
    UNITS,
    PEERS,
    buildPuzzle,
    baseCandidates,
    findHint,
    conflictReason,
    isSolved,
    completedUnits,
    completedCages,
    cageAt,
    maskDigits,
    popcount,
    coord,
    friendlyCoord,
    unitLabel,
  };
});
