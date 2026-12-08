#!/usr/bin/env python3
"""Turn tools/puzzles.json into the compact browser data file.

The JSON file is the editable source of truth; data.js is what the game loads.
Run from this directory:

    python3 build_data.py
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import generate  # noqa: E402  (local generator/solver)

ROOT = Path(__file__).resolve().parent.parent
PUZZLES_JSON = Path(__file__).resolve().parent / "puzzles.json"
DATA_JS = ROOT / "data.js"

IDS = {
    "晨光": "morning",
    "青苔": "moss",
    "远山": "ridge",
    "潮汐": "tide",
    "星图": "starmap",
    "竹影": "bamboo",
    "溪桥": "brook",
    "松风": "pine",
    "归鸟": "homing",
    "云海": "cloudsea",
    "极光": "aurora",
    "夜航": "night",
    "霜林": "frost",
    "石阶": "stairs",
    "暮色": "dusk",
    "长河": "river",
    "回声": "echo",
}


def verify(puzzle):
    grid = list(map(int, puzzle["solution"]))
    if len(grid) != 81:
        raise ValueError("solution must contain 81 digits")
    for r in range(9):
        if sorted(grid[r * 9 : r * 9 + 9]) != list(range(1, 10)):
            raise ValueError("solution has a broken row")
    for c in range(9):
        if sorted(grid[c::9]) != list(range(1, 10)):
            raise ValueError("solution has a broken column")
    for br in range(3):
        for bc in range(3):
            values = [
                grid[(br * 3 + r) * 9 + bc * 3 + c]
                for r in range(3)
                for c in range(3)
            ]
            if sorted(values) != list(range(1, 10)):
                raise ValueError("solution has a broken 3x3 box")
    cages = [
        generate.Cage(tuple((r - 1) * 9 + c - 1 for r, c in cage["cells"]), cage["sum"])
        for cage in puzzle["cages"]
    ]
    givens = {(r - 1) * 9 + c - 1: d for r, c, d in puzzle["givens"]}
    for cell, digit in givens.items():
        if grid[cell] != digit:
            raise ValueError(f"given at {cell} does not match solution")
    for cage in cages:
        values = [grid[cell] for cell in cage.cells]
        if sum(values) != cage.total or len(set(values)) != len(values):
            raise ValueError(f"cage {cage.cells} does not match solution")

    solver = generate.Killer(cages, givens)
    solutions, complete = solver.solutions(2, max_nodes=50000)
    if not complete or len(solutions) != 1 or solutions[0] != grid:
        raise ValueError(f"puzzle {puzzle['name']} is not uniquely solvable")

    return {
        "id": IDS[puzzle["name"]],
        "name": puzzle["name"],
        "difficulty": puzzle["difficulty"],
        "givens": puzzle["givens"],
        "cages": puzzle["cages"],
        "solution": puzzle["solution"],
    }


def main():
    puzzles = json.loads(PUZZLES_JSON.read_text())
    ids = [IDS[p["name"]] for p in puzzles]
    if len(ids) != len(set(ids)):
        raise ValueError("puzzle ids must be unique")
    baked = [verify(p) for p in puzzles]
    text = (
        "/* Original puzzles generated for this project. Coordinates are 1-indexed. */\n"
        "window.KILLER_PUZZLES = "
        + json.dumps(baked, ensure_ascii=False, separators=(",", ":"))
        + ";\n"
    )
    DATA_JS.write_text(text)
    print(f"Wrote {DATA_JS} ({len(puzzles)} puzzles, all verified unique).")


if __name__ == "__main__":
    main()
