#!/usr/bin/env node
/* Validate every shipped puzzle, then solve it using only the in-game hint
 * engine. Run from the project root: `node tools/check_hints.js`. */
const path = require("path");

global.window = global;
require(path.join(__dirname, "..", "data.js"));
const Engine = require(path.join(__dirname, "..", "engine.js"));

const rawPuzzles = window.KILLER_PUZZLES || [];
let failures = 0;

function fail(message) {
  failures++;
  console.error("  FAIL: " + message);
}

for (const raw of rawPuzzles) {
  const puzzle = Engine.buildPuzzle(raw);
  console.log(`\n${raw.name} · ${raw.difficulty}`);

  for (let unit = 0; unit < 27; unit++) {
    const digits = Engine.UNITS[unit].cells.map((cell) => puzzle.solution[cell]);
    if (new Set(digits).size !== 9) fail("solution violates unit " + unit);
  }
  for (const cage of puzzle.cages) {
    const digits = cage.cells.map((cell) => puzzle.solution[cell]);
    if (digits.reduce((sum, d) => sum + d, 0) !== cage.sum)
      fail("cage " + cage.index + " has the wrong sum");
    if (new Set(digits).size !== digits.length)
      fail("cage " + cage.index + " repeats a digit in the solution");
  }
  for (const [cell, digit] of puzzle.givens) {
    if (puzzle.solution[cell] !== digit) fail("given does not match solution at " + cell);
  }

  const board = new Array(81).fill(0);
  for (const [cell, digit] of puzzle.givens) board[cell] = digit;
  const counts = {};
  let steps = 0;

  while (!Engine.isSolved(puzzle, board)) {
    if (steps > 100) {
      fail("hint loop did not finish");
      break;
    }
    const hint = Engine.findHint(puzzle, board);
    if (!hint) {
      fail("no hint returned with " + (81 - steps) + " cells left");
      break;
    }
    counts[hint.kind] = (counts[hint.kind] || 0) + 1;
    if (board[hint.cell] !== 0) fail("hint targeted a filled cell at " + hint.cell);
    if (hint.digit !== puzzle.solution[hint.cell]) {
      fail(
        "wrong hint " +
          hint.kind +
          " at " +
          Engine.coord(hint.cell) +
          ": got " +
          hint.digit +
          ", expected " +
          puzzle.solution[hint.cell]
      );
    }
    if (!hint.summary || !Array.isArray(hint.steps) || !hint.steps.length)
      fail("hint is missing its explanation");
    board[hint.cell] = hint.digit;
    steps++;
  }

  const usedFallback = counts.lookahead || 0;
  console.log(
    `  ${puzzle.givens.size} givens · ${puzzle.cages.length} cages · ${steps} hint steps` +
      (usedFallback ? ` · ${usedFallback} look-ahead step(s)` : " · no look-ahead")
  );
  console.log("  techniques: " + JSON.stringify(counts));
}

if (failures) {
  console.error(`\n${failures} failure(s).`);
  process.exit(1);
}
console.log(`\nAll ${rawPuzzles.length} puzzles validated and solved by the hint engine.`);
