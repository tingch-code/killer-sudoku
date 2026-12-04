/*
 * Killer Sudoku — small, dependency-free reasoning engine.
 *
 * The engine only looks at the numbers the player has actually entered.  A
 * hint is a real deduction from the visible board, never a lookup into the
 * stored solution.  The deepest technique, what-if elimination, proves every
 * rejected candidate with a concrete propagation contradiction.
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
      const peerDigits = maskDigits(peerUsed);
      const cageExtra = cageDigits.filter((d) => !(peerUsed & BITS[d]));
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
          "这个位置所在的行、列、宫已经出现 " +
            (peerDigits.length ? digitsLabel(peerDigits) : "暂无其他数字") +
            "；" +
            (cageExtra.length
              ? "同一笼里还额外有 " + digitsLabel(cageExtra) + "，也不能重复；"
              : "同一笼里没有额外的新数字；") +
            "划掉这些数字后，只剩 " +
            digit +
            "。",
          "同一行、同一列、同一宫和同一笼子内都不能重复，所以这里填 " + digit + "。",
        ],
        excludedDigits: excluded,
      };
    }
    return null;
  }

  function hiddenSingleBlockers(unit) {
    if (unit.type === "row") return "同列、同宫或同笼";
    if (unit.type === "col") return "同行、同宫或同笼";
    return "同行、同列或同笼";
  }

  function hiddenBlocker(puzzle, board, cell, digit) {
    const r = Math.floor(cell / 9);
    const c = cell % 9;
    const b = BOX_OF[cell];
    const cage = puzzle.cages[puzzle.cellCage[cell]];
    const groups = [
      { cells: ROWS[r], label: "同行" },
      { cells: COLS[c], label: "同列" },
      { cells: BOXES[b], label: "同宫" },
      { cells: cage.cells, label: "同笼" },
    ];
    for (const group of groups) {
      for (const peer of group.cells) {
        if (peer !== cell && board[peer] === digit) {
          return { cell: peer, label: group.label };
        }
      }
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
    const blockers = hiddenSingleBlockers(unit);
    const blockerDetails = otherEmpty.map((other) => {
      const blocker = hiddenBlocker(puzzle, board, other, digit);
      return blocker
        ? coord(other) + " 被" + blocker.label + "的 " + digit + "（" + coord(blocker.cell) + "）挡住"
        : coord(other) + " 的候选里也没有 " + digit;
    });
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
        "。检查这一单元剩下的空格，它们都因为各自的" +
        blockers +
        "已有 " +
        digit +
        " 而被排除，只有 " +
        coord(cell) +
        " 还能放下它。",
      steps: [
        unitLabel(unit) + "中尚未出现数字 " + digit + "。",
        otherEmpty.length
          ? "其余 " +
            otherEmpty.length +
            " 个空格都无法接受 " +
            digit +
            "：" +
            blockerDetails.join("；") +
            "。"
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
        "检查所有满足总和、笼内不重复，并且避开同行、同列、同宫冲突的摆法后，这一格始终都是 " +
        pick.digit +
        "。",
      steps: [
        "这个笼子的总和是 " + cage.sum + "，笼内数字不能重复。",
        (fixedText ? fixedText + " " : "") +
          "满足总和、笼内不重复，并且避开同行、同列、同宫冲突的摆法共有 " +
            pick.analysis.count +
            " 种；剩余组合包括 " +
            comboText +
            "。",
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

  /**
   * One propagation pass used by the what-if explainer.  This is deliberately
   * stricter than cageAnalysis(): it works with a live domain mask for every
   * cell and keeps applying naked singles, hidden singles and cage-sum
   * filtering until one of them fails.  A failure is a real contradiction for
   * the assumed value, so the resulting explanation is not a guess.
   */
  function cageProbeAssignments(puzzle, cage, values, domains, arrangementCap) {
    const fixedDigits = [];
    const empty = [];
    let fixedSum = 0;
    for (const cell of cage.cells) {
      if (values[cell]) {
        fixedDigits.push(values[cell]);
        fixedSum += values[cell];
      } else {
        empty.push(cell);
      }
    }
    if (new Set(fixedDigits).size !== fixedDigits.length) return null;
    const remaining = cage.sum - fixedSum;
    if (!empty.length) {
      return remaining === 0
        ? { empty, fixedDigits, fixedSum, remaining, count: 1, unions: new Map(), combinations: [], capped: false }
        : null;
    }
    const n = empty.length;
    const minPossible = (n * (n + 1)) / 2;
    const maxPossible = (n * (19 - n)) / 2;
    if (remaining < minPossible || remaining > maxPossible) return null;

    const unions = new Map(empty.map((cell) => [cell, 0]));
    const combinations = new Set();
    const rowUsed = new Array(9).fill(0);
    const colUsed = new Array(9).fill(0);
    const boxUsed = new Array(9).fill(0);
    for (let i = 0; i < 81; i++) {
      if (!values[i]) continue;
      const bit = BITS[values[i]];
      rowUsed[Math.floor(i / 9)] |= bit;
      colUsed[i % 9] |= bit;
      boxUsed[BOX_OF[i]] |= bit;
    }
    let cageUsed = 0;
    for (const d of fixedDigits) cageUsed |= BITS[d];

    const ordered = empty
      .slice()
      .sort((a, b) => popcount(domains[a]) - popcount(domains[b]));
    const chosen = new Map();
    let count = 0;
    let capped = false;

    function rec(k, sum) {
      if (capped) return;
      if (k === ordered.length) {
        if (sum !== remaining) return;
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
      const left = ordered.length - k - 1;
      const mask =
        domains[cell] & ~cageUsed & ~rowUsed[r] & ~colUsed[c] & ~boxUsed[b];
      for (const d of maskDigits(mask)) {
        if (sum + d + left > remaining) continue;
        if (sum + d + left * 9 < remaining) continue;
        chosen.set(cell, d);
        cageUsed |= BITS[d];
        rowUsed[r] |= BITS[d];
        colUsed[c] |= BITS[d];
        boxUsed[b] |= BITS[d];
        rec(k + 1, sum + d);
        boxUsed[b] &= ~BITS[d];
        colUsed[c] &= ~BITS[d];
        rowUsed[r] &= ~BITS[d];
        cageUsed &= ~BITS[d];
        chosen.delete(cell);
        if (capped) return;
      }
    }

    rec(0, 0);
    if (!count) return null;
    return {
      empty,
      fixedDigits,
      fixedSum,
      remaining,
      count,
      unions,
      combinations: [...combinations],
      capped,
    };
  }

  function probeContradictionText(contradiction, targetCage) {
    if (!contradiction) return "后续推导无法继续";
    if (contradiction.type === "domain") {
      const after =
        contradiction.source >= 0
          ? "在 " + coord(contradiction.source) + " 填入 " + contradiction.digit + " 后，"
          : "";
      return after + coord(contradiction.cell) + " 已没有任何可填的数字";
    }
    if (contradiction.type === "unit") {
      return unitLabel(contradiction.unit) + "里已经没有位置能放 " + contradiction.digit;
    }
    if (contradiction.type === "cage") {
      const where =
        targetCage && contradiction.cage.index === targetCage.index
          ? "它所在的 " + contradiction.cage.sum + " 笼"
          : "另一处和为 " + contradiction.cage.sum + " 的笼子";
      return (
        where +
        "（" +
        contradiction.cage.cells.map(coord).join("、") +
        "）的剩余格已经凑不出所需的和"
      );
    }
    if (contradiction.type === "cage-cell") {
      const where =
        targetCage && contradiction.cage.index === targetCage.index
          ? "它所在的 " + contradiction.cage.sum + " 笼"
          : "和为 " + contradiction.cage.sum + " 的笼子";
      return where + "里的 " + coord(contradiction.cell) + " 已没有可选数字";
    }
    if (contradiction.type === "value") {
      return coord(contradiction.cell) + " 与已填的 " + contradiction.digit + " 冲突";
    }
    if (contradiction.type === "candidate") {
      return coord(contradiction.cell) + " 本来就不能填 " + contradiction.digit;
    }
    return "后续推导无法继续";
  }

  function describeProbeTrace(trace) {
    const placements = trace.filter((entry) => entry.kind !== "assume");
    if (!placements.length) return "";
    const shown =
      placements.length <= 4
        ? placements
        : placements.slice(0, 2).concat(placements.slice(-2));
    const labels = shown.map((entry) => coord(entry.cell) + "=" + entry.digit);
    if (placements.length <= 4) return labels.join("、");
    return labels.slice(0, 2).join("、") + "……" + labels.slice(2).join("、");
  }

  function probeAssumption(puzzle, board, candidates, assumedCell, assumedDigit, arrangementCap) {
    const assumedBit = BITS[assumedDigit];
    if (!(candidates[assumedCell] & assumedBit)) {
      return {
        ok: false,
        trace: [],
        contradiction: { type: "candidate", cell: assumedCell, digit: assumedDigit },
      };
    }
    const values = board.slice();
    const domains = candidates.slice();
    const trace = [];
    let contradiction = null;

    function fail(reason) {
      contradiction = reason;
      return false;
    }

    function place(cell, digit, reason) {
      if (values[cell] === digit) return true;
      if (values[cell]) {
        return fail({ type: "value", cell, digit, source: cell });
      }
      const bit = BITS[digit];
      if (!(domains[cell] & bit)) {
        return fail({ type: "candidate", cell, digit });
      }
      values[cell] = digit;
      domains[cell] = 0;
      const cage = puzzle.cages[puzzle.cellCage[cell]];
      const touched = new Set([...PEERS[cell], ...cage.cells]);
      for (const peer of touched) {
        if (peer === cell || values[peer]) continue;
        if (!(domains[peer] & bit)) continue;
        domains[peer] &= ~bit;
        if (!domains[peer]) {
          return fail({ type: "domain", cell: peer, digit, source: cell });
        }
      }
      if (reason) trace.push(Object.assign({ cell, digit }, reason));
      return true;
    }

    if (!place(assumedCell, assumedDigit, null)) {
      return { ok: false, trace, contradiction };
    }

    let changed = true;
    let guard = 0;
    while (changed && guard++ < 80) {
      changed = false;

      for (let cell = 0; cell < 81; cell++) {
        if (values[cell]) continue;
        if (domains[cell] === 0) {
          return {
            ok: false,
            trace,
            contradiction: { type: "domain", cell, digit: 0, source: -1 },
          };
        }
        if (popcount(domains[cell]) === 1) {
          const digit = maskDigits(domains[cell])[0];
          if (!place(cell, digit, { kind: "naked" })) {
            return { ok: false, trace, contradiction };
          }
          changed = true;
        }
      }

      for (const unit of UNITS) {
        for (const digit of DIGITS) {
          if (unitContainsDigit(values, unit.cells, digit)) continue;
          const spots = [];
          for (const cell of unit.cells) {
            if (!values[cell] && domains[cell] & BITS[digit]) spots.push(cell);
          }
          if (!spots.length) {
            return {
              ok: false,
              trace,
              contradiction: { type: "unit", unit, digit },
            };
          }
          if (spots.length === 1) {
            if (!place(spots[0], digit, { kind: "hidden", unit })) {
              return { ok: false, trace, contradiction };
            }
            changed = true;
          }
        }
      }

      for (const cage of puzzle.cages) {
        const result = cageProbeAssignments(
          puzzle,
          cage,
          values,
          domains,
          arrangementCap
        );
        if (!result) {
          return {
            ok: false,
            trace,
            contradiction: { type: "cage", cage, values, domains },
          };
        }
        if (result.capped) continue;
        for (const cell of result.empty) {
          const allowed = domains[cell] & (result.unions.get(cell) || 0);
          if (!allowed) {
            return {
              ok: false,
              trace,
              contradiction: { type: "cage-cell", cage, cell },
            };
          }
          if (allowed !== domains[cell]) {
            domains[cell] = allowed;
            changed = true;
          }
        }
      }
    }

    return { ok: true, trace, values, domains };
  }

  function whatIfBranchText(puzzle, board, assumedCell, assumedDigit, outcome) {
    const cage = puzzle.cages[puzzle.cellCage[assumedCell]];
    const assumedBoard = board.slice();
    assumedBoard[assumedCell] = assumedDigit;
    const assumedCandidates = baseCandidates(puzzle, assumedBoard);
    const cageDetails = cageProbeAssignments(
      puzzle,
      cage,
      assumedBoard,
      assumedCandidates,
      50000
    );
    let text = "假设 " + coord(assumedCell) + " = " + assumedDigit + "。";

    if (!cageDetails) {
      return text + "它所在的 " + cage.sum + " 笼在剩余候选下没有合法组合，直接矛盾。";
    }
    const combos = cageDetails.combinations.slice(0, 3);
    if (combos.length) {
      text +=
        "它所在的 " +
        cage.sum +
        " 笼还剩 " +
        cageDetails.empty.length +
        " 格，需要凑 " +
        cageDetails.remaining +
        "；当前候选下的组合" +
        (cageDetails.capped ? "很多，例如" : "是") +
        " " +
        combos.join("、") +
        (cageDetails.capped || cageDetails.combinations.length <= 3
          ? ""
          : " 等 " + cageDetails.combinations.length + " 种") +
        "。";
    }

    const traceText = describeProbeTrace(outcome.trace);
    if (traceText) text += "继续推导会得到 " + traceText + "。";
    text +=
      "最终" +
      probeContradictionText(outcome.contradiction, cage) +
      "，所以 " +
      assumedDigit +
      " 被排除。";
    return text;
  }

  function whatIfHint(puzzle, board, candidates) {
    const cells = [];
    for (let cell = 0; cell < 81; cell++) {
      if (board[cell]) continue;
      const count = popcount(candidates[cell]);
      if (count >= 2) cells.push({ cell, count });
    }
    cells.sort((a, b) => a.count - b.count || a.cell - b.cell);

    for (const entry of cells) {
      const digits = maskDigits(candidates[entry.cell]);
      const outcomes = digits.map((digit) => ({
        digit,
        outcome: probeAssumption(
          puzzle,
          board,
          candidates,
          entry.cell,
          digit,
          50000
        ),
      }));
      const survivors = outcomes.filter((item) => item.outcome.ok);
      if (survivors.length !== 1) continue;
      const forced = survivors[0];
      const branchOutcomes = outcomes.filter((item) => item !== forced);
      const branches = branchOutcomes.map((item) => ({
        digit: item.digit,
        text: whatIfBranchText(puzzle, board, entry.cell, item.digit, item.outcome),
        contradiction: item.outcome.contradiction,
      }));
      const eliminatedDisplay = branchOutcomes.map((item) => item.digit);
      const eliminatedPhrase =
        eliminatedDisplay.length === 1
          ? eliminatedDisplay[0] + " 会造成矛盾"
          : eliminatedDisplay.join("、") + " 都会造成矛盾";
      const remainingPhrase =
        branchOutcomes.length === 1
          ? "另一个候选已被排除"
          : "其余 " + branchOutcomes.length + " 个候选都已被排除";
      const steps = [
        coord(entry.cell) + " 目前有 " + digits.length + " 个候选：" + digitsLabel(digits) + "。",
        ...branches.map((branch) => branch.text),
        "假设 " +
          forced.digit +
          " 时没有推出任何矛盾；" +
          remainingPhrase +
          "，因此 " +
          coord(entry.cell) +
          " 只能是 " +
          forced.digit +
          "。",
      ];
      return {
        kind: "lookahead",
        rank: 90,
        technique: "假设排除",
        gear: "逐项验证",
        cell: entry.cell,
        digit: forced.digit,
        candidates: candidates[entry.cell],
        context: { unit: null, cage: puzzle.cellCage[entry.cell], fullCages: [] },
        title: "分情况验证：" + coord(entry.cell) + " 只能填 " + forced.digit,
        summary:
          "当前没有单步规则能直接落子。把这一格的 " +
          digits.length +
          " 个候选逐个假设并继续推导，" +
          eliminatedPhrase +
          "，只有 " +
          forced.digit +
          " 留下来。",
        steps,
        isFallback: true,
        excludedDigits: DIGITS.filter((d) => !(candidates[entry.cell] & BITS[d])),
        otherCandidates: branchOutcomes.map((item) => item.digit),
        branches,
      };
    }
    return null;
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
      return whatIfHint(puzzle, board, candidates);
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
