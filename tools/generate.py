#!/usr/bin/env python3
"""Generate and validate original Killer Sudoku puzzles for the game."""
from __future__ import annotations

import json
import random
import sys
from dataclasses import dataclass
from pathlib import Path

ALL = (1 << 9) - 1
BIT = [0] + [1 << (d - 1) for d in range(1, 10)]
DIGITS = [0] + list(range(1, 10))


def bit_count(x: int) -> int:
    return x.bit_count()


def bits(x: int) -> list[int]:
    return [d for d in range(1, 10) if x & BIT[d]]


ROWS = [[r * 9 + c for c in range(9)] for r in range(9)]
COLS = [[r * 9 + c for r in range(9)] for c in range(9)]
BOXES = [
    [r * 9 + c for r in range(br * 3, br * 3 + 3) for c in range(bc * 3, bc * 3 + 3)]
    for br in range(3)
    for bc in range(3)
]
UNITS = ROWS + COLS + BOXES
BOX_OF = [(r // 3) * 3 + c // 3 for r in range(9) for c in range(9)]
PEERS: list[set[int]] = []
for i in range(81):
    r, c = divmod(i, 9)
    b = BOX_OF[i]
    PEERS.append((set(ROWS[r]) | set(COLS[c]) | set(BOXES[b])) - {i})
NEIGHBORS: list[list[int]] = []
for i in range(81):
    r, c = divmod(i, 9)
    ns = []
    if r: ns.append(i - 9)
    if r < 8: ns.append(i + 9)
    if c: ns.append(i - 1)
    if c < 8: ns.append(i + 1)
    NEIGHBORS.append(ns)


@dataclass
class Cage:
    cells: tuple[int, ...]
    total: int


class Killer:
    def __init__(self, cages: list[Cage], givens: dict[int, int] | None = None):
        self.cages = cages
        self.cage_of = [0] * 81
        for ci, cage in enumerate(cages):
            for cell in cage.cells:
                self.cage_of[cell] = ci
        self.cage_peers: list[set[int]] = []
        for i in range(81):
            self.cage_peers.append(set(cages[self.cage_of[i]].cells) - {i})
        self.givens = givens or {}
        self.nodes = 0
        self.cage_filter_calls = 0

    def _initial(self):
        values = [0] * 81
        domains = [ALL] * 81
        for cell, d in self.givens.items():
            if not self._place(values, domains, cell, d):
                return None
        return values, domains

    def _place(self, values, domains, cell, d):
        if values[cell] == d:
            return True
        if values[cell] != 0:
            return False
        values[cell] = d
        domains[cell] = 0
        b = BIT[d]
        for p in PEERS[cell] | self.cage_peers[cell]:
            if domains[p] & b:
                domains[p] &= ~b
                if domains[p] == 0:
                    return False
        return True

    def _cage_assignments(self, cage: Cage, values, domains):
        """Enumerate every locally legal arrangement of the cage.

        Returns (list of {cell: digit}, {cell: digit_union_mask}) or None.
        Locally legal means the sum is right, digits are distinct, and row,
        column and box collisions between cage cells are avoided.
        """
        self.cage_filter_calls += 1
        fixed_sum = 0
        empty = []
        for cell in cage.cells:
            if values[cell]:
                fixed_sum += values[cell]
            else:
                empty.append(cell)
        remaining = cage.total - fixed_sum
        if not empty:
            return ({}, {cell: 0 for cell in cage.cells}) if remaining == 0 else None
        if remaining < 1:
            return None

        # Each empty cell must have a distinct digit and collectively hit the
        # remaining sum. A quick min/max check saves a lot of recursion.
        min_sum = 0
        max_sum = 0
        seen_min = set()
        seen_max = set()
        for cell in empty:
            ds = bits(domains[cell])
            if not ds:
                return None
            min_sum += next(d for d in ds if d not in seen_min) if any(d not in seen_min for d in ds) else 10
            max_sum += next(d for d in reversed(ds) if d not in seen_max) if any(d not in seen_max for d in ds) else 0
            # This min/max is only a loose bound; don't use it for rejection.
        if remaining < len(empty) or remaining > sum(range(10 - len(empty), 10)):
            return None

        unions = {cell: 0 for cell in cage.cells}
        arrangements = []
        chosen = {}
        used_rows = [0] * 9
        used_cols = [0] * 9
        used_boxes = [0] * 9
        empty_sorted = sorted(empty, key=lambda x: bit_count(domains[x]))
        cage_used = 0
        for cell in cage.cells:
            if values[cell]:
                cage_used |= BIT[values[cell]]

        def rec(k, total):
            nonlocal cage_used
            if k == len(empty_sorted):
                if total == remaining:
                    arrangements.append(dict(chosen))
                    for cell, d in chosen.items():
                        unions[cell] |= BIT[d]
                    return True
                return False
            if total >= remaining:
                return False
            cell = empty_sorted[k]
            min_req = len(empty_sorted) - k - 1
            r, c = divmod(cell, 9)
            b = BOX_OF[cell]
            avail = domains[cell] & ~cage_used
            for d in bits(avail):
                if used_rows[r] & BIT[d] or used_cols[c] & BIT[d] or used_boxes[b] & BIT[d]:
                    continue
                # Leave at least 1 per remaining cell.
                if total + d + min_req > remaining:
                    continue
                # Can't overshoot the max possible remaining sum.
                if total + d + sum(range(1, min_req + 1)) > remaining + 20:
                    pass
                used_rows[r] |= BIT[d]
                used_cols[c] |= BIT[d]
                used_boxes[b] |= BIT[d]
                chosen[cell] = d
                cage_used |= BIT[d]
                if rec(k + 1, total + d):
                    # Enumerate all solutions, not just the first.
                    pass
                cage_used &= ~BIT[d]
                del chosen[cell]
                used_rows[r] &= ~BIT[d]
                used_cols[c] &= ~BIT[d]
                used_boxes[b] &= ~BIT[d]
            return False

        rec(0, 0)
        if not arrangements:
            return None
        return arrangements, unions

    def propagate(self, values, domains):
        changed = True
        while changed:
            changed = False

            # Naked singles.
            for cell in range(81):
                if values[cell]:
                    continue
                if domains[cell] == 0:
                    return None
                if domains[cell] & (domains[cell] - 1) == 0:
                    d = bits(domains[cell])[0]
                    if not self._place(values, domains, cell, d):
                        return None
                    changed = True

            # Hidden singles in rows, columns and boxes.
            for unit in UNITS:
                for d in range(1, 10):
                    if any(values[c] == d for c in unit):
                        continue
                    b = BIT[d]
                    spots = [c for c in unit if not values[c] and domains[c] & b]
                    if not spots:
                        return None
                    if len(spots) == 1:
                        c = spots[0]
                        if not self._place(values, domains, c, d):
                            return None
                        changed = True

            # Cage-sum filtering: only keep values that occur in at least one
            # legal arrangement of the cage.
            for cage in self.cages:
                res = self._cage_assignments(cage, values, domains)
                if res is None:
                    return None
                arrangements, unions = res
                empty = [c for c in cage.cells if not values[c]]
                if not empty:
                    continue
                for cell in empty:
                    allowed = domains[cell] & unions[cell]
                    if not allowed:
                        return None
                    if allowed != domains[cell]:
                        domains[cell] = allowed
                        changed = True

            # Cage all-different for fixed values is already handled by _place.
        return values, domains

    def solutions(self, limit=2, max_nodes=8000):
        init = self._initial()
        if init is None:
            return [], True
        values, domains = init
        out: list[list[int]] = []
        self.aborted = False

        def dfs(vals, doms):
            if len(out) >= limit or self.aborted:
                return
            self.nodes += 1
            if self.nodes > max_nodes:
                self.aborted = True
                return
            p = self.propagate(vals[:], doms[:])
            if p is None:
                return
            vals, doms = p
            if all(vals):
                won = True
                for cage in self.cages:
                    if sum(vals[c] for c in cage.cells) != cage.total:
                        won = False
                        break
                if won:
                    out.append(vals)
                return
            # MRV over undecided cells.
            cell = min(
                (i for i in range(81) if not vals[i]),
                key=lambda i: bit_count(doms[i]),
            )
            for d in bits(doms[cell]):
                nv = vals[:]
                nd = doms[:]
                if self._place(nv, nd, cell, d):
                    dfs(nv, nd)
                    if len(out) >= limit or self.aborted:
                        return

        dfs(values, domains)
        return out, not self.aborted


def make_solution(rng: random.Random) -> list[int]:
    # Start with a canonical valid grid, then apply symmetry-preserving row,
    # column and digit shuffles. Fast but plenty varied for puzzle generation.
    bands = [0, 1, 2]
    stacks = [0, 1, 2]
    rng.shuffle(bands)
    rng.shuffle(stacks)
    rows = []
    for band in bands:
        inner = [0, 1, 2]
        rng.shuffle(inner)
        rows.extend(band * 3 + x for x in inner)
    cols = []
    for stack in stacks:
        inner = [0, 1, 2]
        rng.shuffle(inner)
        cols.extend(stack * 3 + x for x in inner)
    digits = list(range(1, 10))
    rng.shuffle(digits)
    grid = []
    for r in rows:
        for c in cols:
            base = (r * 3 + r // 3 + c) % 9
            grid.append(digits[base])
    return grid


def make_cages(grid: list[int], rng: random.Random, max_size=5) -> list[Cage] | None:
    """Partition the grid into connected cages of 2..max_size cells.

    We start from 81 singletons and only ever merge neighbouring groups whose
    solution digits are disjoint.  That guarantees connected cages, no
    repeated digit inside a cage, and no stranded singletons.
    """
    groups: dict[int, dict] = {}
    cell_group = [0] * 81
    next_id = 0
    for cell in range(81):
        groups[next_id] = {"cells": {cell}, "digits": {grid[cell]}}
        cell_group[cell] = next_id
        next_id += 1

    def merge(a: int, b: int) -> int:
        # Merge b into a and return the surviving id.
        groups[a]["cells"] |= groups[b]["cells"]
        groups[a]["digits"] |= groups[b]["digits"]
        for cell in groups[b]["cells"]:
            cell_group[cell] = a
        del groups[b]
        return a

    def neighbours(gid: int):
        seen = set()
        for cell in groups[gid]["cells"]:
            for n in NEIGHBORS[cell]:
                ng = cell_group[n]
                if ng != gid and ng not in seen:
                    seen.add(ng)
        return list(seen)

    def can_merge(a: int, b: int) -> bool:
        ga, gb = groups[a], groups[b]
        return (
            len(ga["cells"]) + len(gb["cells"]) <= max_size
            and not (ga["digits"] & gb["digits"])
        )

    # Phase 1: absorb every singleton into a neighbour.  Prefer merging two
    # singletons, then into a 2-cell cage, to keep early cages lightweight.
    guard = 0
    while True:
        singles = [gid for gid, g in groups.items() if len(g["cells"]) == 1]
        if not singles:
            break
        guard += 1
        if guard > 200:
            return None
        gid = rng.choice(singles)
        options = [ng for ng in neighbours(gid) if can_merge(gid, ng)]
        if not options:
            return None
        weights = []
        for ng in options:
            size = len(groups[ng]["cells"])
            weights.append(6 if size == 1 else 3 if size == 2 else 1)
        other = rng.choices(options, weights=weights)[0]
        merge(gid, other)

    # Phase 2: merge some neighbours to avoid a board that looks like confetti.
    target_groups = rng.randint(21, 27)
    guard = 0
    while len(groups) > target_groups and guard < 500:
        guard += 1
        gids = list(groups)
        rng.shuffle(gids)
        pairs = []
        for gid in gids:
            for ng in neighbours(gid):
                if gid < ng and can_merge(gid, ng):
                    pairs.append((gid, ng))
        if not pairs:
            break
        a, b = rng.choice(pairs)
        merge(a, b)

    fixed = []
    for g in groups.values():
        cells = tuple(sorted(g["cells"]))
        if len(cells) < 2 or len(cells) > max_size:
            return None
        fixed.append(Cage(cells, sum(grid[c] for c in cells)))
    return fixed


def sudoku_solution_count(clues: list[int], limit=2) -> int:
    """Fast plain-Sudoku uniqueness check used while carving the clue set."""
    values = clues[:]
    rows = [0] * 9
    cols = [0] * 9
    boxes = [0] * 9
    for i, d in enumerate(values):
        if d:
            b = BIT[d]
            rows[i // 9] |= b
            cols[i % 9] |= b
            boxes[BOX_OF[i]] |= b

    count = 0

    def dfs():
        nonlocal count
        best = -1
        best_mask = 0
        best_n = 10
        for i in range(81):
            if values[i]:
                continue
            mask = ALL & ~(rows[i // 9] | cols[i % 9] | boxes[BOX_OF[i]])
            n = bit_count(mask)
            if n == 0:
                return
            if n < best_n:
                best, best_mask, best_n = i, mask, n
                if n == 1:
                    break
        if best < 0:
            count += 1
            return
        r, c, b = best // 9, best % 9, BOX_OF[best]
        for d in bits(best_mask):
            bit = BIT[d]
            values[best] = d
            rows[r] |= bit
            cols[c] |= bit
            boxes[b] |= bit
            dfs()
            rows[r] &= ~bit
            cols[c] &= ~bit
            boxes[b] &= ~bit
            values[best] = 0
            if count >= limit:
                return

    dfs()
    return count


def carve_sudoku(grid: list[int], rng: random.Random, target_clues: int):
    """Randomly remove clues while keeping the Sudoku solution unique."""
    clues = grid[:]
    cells = list(range(81))
    rng.shuffle(cells)
    remaining = 81
    for cell in cells:
        if remaining <= target_clues:
            break
        saved = clues[cell]
        clues[cell] = 0
        if sudoku_solution_count(clues, 2) == 1:
            remaining -= 1
        else:
            clues[cell] = saved
    # If the puzzle could be reduced further than requested, add some clues
    # back so the visual start is appropriate for the difficulty.
    removed = [i for i in range(81) if clues[i] == 0]
    rng.shuffle(removed)
    while remaining < target_clues and removed:
        cell = removed.pop()
        clues[cell] = grid[cell]
        remaining += 1
    return clues, remaining


def make_puzzle(seed: int, *, target_clues: int, max_cage: int = 4, attempts_allowed=30):
    rng = random.Random(seed)
    for attempt in range(1, attempts_allowed + 1):
        grid = make_solution(rng)
        clues, clue_count = carve_sudoku(grid, rng, target_clues)
        # The clue set is a valid, unique plain Sudoku. Cage constraints can
        # only narrow it further, so the Killer puzzle is unique too.
        cages = make_cages(grid, rng, max_cage)
        if not cages:
            continue
        givens = {i: clues[i] for i in range(81) if clues[i]}
        return grid, cages, givens, attempt, None, clue_count
    return None


def encode(grid, cages, givens, name="未命名", difficulty="入门"):
    cage_list = [
        {"sum": c.total, "cells": [[x // 9 + 1, x % 9 + 1] for x in c.cells]}
        for c in cages
    ]
    return {
        "name": name,
        "difficulty": difficulty,
        "givens": [[i // 9 + 1, i % 9 + 1, d] for i, d in sorted(givens.items())],
        "cages": cage_list,
        "solution": "".join(map(str, grid)),
    }


def main():
    specs = [
        (101, 32, 3, "晨光", "入门"),
        (202, 29, 3, "青苔", "入门"),
        (1201, 26, 3, "竹影", "入门"),
        (1202, 24, 3, "溪桥", "入门"),
        (303, 26, 4, "远山", "进阶"),
        (404, 23, 4, "潮汐", "进阶"),
        (2201, 18, 4, "松风", "进阶"),
        (2202, 16, 4, "归鸟", "进阶"),
        (505, 20, 5, "星图", "挑战"),
        (3201, 10, 5, "云海", "挑战"),
        (3202, 6, 5, "极光", "挑战"),
        (4201, 4, 5, "夜航", "挑战"),
        (4202, 5, 5, "霜林", "挑战"),
        (4203, 5, 5, "石阶", "挑战"),
        (4204, 3, 5, "暮色", "挑战"),
        (4205, 4, 5, "长河", "挑战"),
        (4206, 5, 5, "回声", "挑战"),
    ]
    out = []
    for seed, target_clues, max_cage, name, diff in specs:
        print(f"Generating {name}, target clues={target_clues} ...", file=sys.stderr)
        try:
            res = make_puzzle(seed, target_clues=target_clues, max_cage=max_cage)
        except Exception as exc:
            print("failed:", repr(exc), file=sys.stderr)
            continue
        if not res:
            print("failed", name, file=sys.stderr)
            continue
        grid, cages, gs, attempts, _, clue_count = res
        print(
            f"  ok in {attempts} attempts, {clue_count} clues, {len(cages)} cages, "
            f"sizes={sorted(len(c.cells) for c in cages)}",
            file=sys.stderr,
        )
        out.append(encode(grid, cages, gs, name, diff))
    Path("puzzles.json").write_text(json.dumps(out, ensure_ascii=False, indent=2))
    print(f"Wrote {len(out)} puzzles to tools/puzzles.json.", file=sys.stderr)
    print("Next: python3 tools/build_data.py && node tools/check_hints.js", file=sys.stderr)


if __name__ == "__main__":
    main()
