// List selection rules shared by song lists (pure, so they can be tested):
// click selects one; Ctrl/Cmd-click toggles one; Shift-click selects the range
// from the anchor (the last plain or Ctrl click). Multi-select can be turned off.

export interface SelectionState {
  selected: Set<number>;
  anchor: number;
}

export const emptySelection = (): SelectionState => ({ selected: new Set(), anchor: -1 });

export function clickSelect(s: SelectionState, i: number, mods: { ctrl: boolean; shift: boolean }, multi = true): SelectionState {
  if (multi && mods.shift && s.anchor >= 0) {
    const [a, b] = s.anchor < i ? [s.anchor, i] : [i, s.anchor];
    const selected = new Set(mods.ctrl ? s.selected : []);
    for (let k = a; k <= b; k++) selected.add(k);
    return { selected, anchor: s.anchor };
  }
  if (multi && mods.ctrl) {
    const selected = new Set(s.selected);
    if (selected.has(i)) selected.delete(i);
    else selected.add(i);
    return { selected, anchor: i };
  }
  return { selected: new Set([i]), anchor: i };
}

/** Where a dragged row lands: index `to` is the row dropped on; `after` when dropped on its lower half. */
export function reorderIndex(from: number, to: number, after: boolean): number {
  let dest = after ? to + 1 : to;
  if (from < dest) dest--;
  return dest;
}

/** Applies a move to a plain list (for previews and tests). */
export function moveItem<T>(list: readonly T[], from: number, to: number, after: boolean): T[] {
  const out = list.slice();
  const [x] = out.splice(from, 1);
  out.splice(reorderIndex(from, to, after), 0, x!);
  return out;
}
