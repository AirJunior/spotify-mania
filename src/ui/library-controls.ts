// Library browsing controls shared by the Library page and the song-select
// library panel: type filter chips, sort menu, grid/list toggle and search.
// Choices are remembered per place (prefsKey). Callers render their own rows
// from the items apply() returns.

import type { LibraryItem } from "../integration/spicetify/library.ts";
import { el } from "./dom.ts";
import {
  SORT_LABELS,
  TYPE_LABELS,
  availableSorts,
  availableTypes,
  effectiveSort,
  loadLibraryPrefs,
  queryLibrary,
  saveLibraryPrefs,
  type LibraryFilter,
  type LibraryPrefs,
  type LibrarySort,
} from "./library-model.ts";

/** Browsing state for one place; keep the object to keep the state (e.g. across screens). */
export interface BrowseState extends LibraryPrefs {
  readonly prefsKey: string;
  query: string;
}

export function browseState(prefsKey: string, defaults: LibraryPrefs): BrowseState {
  return { prefsKey, ...loadLibraryPrefs(prefsKey, defaults), query: "" };
}

export interface LibraryControls {
  readonly chips: HTMLElement;
  readonly sort: HTMLSelectElement;
  readonly view: HTMLButtonElement;
  readonly search: HTMLInputElement;
  /**
   * Refreshes the controls for these items and returns them filtered, sorted
   * and searched. A saved filter or sort the items can't use is skipped for
   * this view only; the saved choice is kept.
   */
  apply(items: readonly LibraryItem[]): LibraryItem[];
  /** The filter actually applied by the last apply() ("all" when the saved one has no items). */
  readonly activeFilter: LibraryFilter;
}

export interface LibraryControlsOptions {
  /** Called after any change; re-render (and call apply) from here. */
  onChange(): void;
  /** Look of the view toggle: compact icon or labelled button. */
  viewStyle: "icon" | "button";
}

export function libraryControls(state: BrowseState, o: LibraryControlsOptions): LibraryControls {
  const save = () => saveLibraryPrefs(state.prefsKey, { filter: state.filter, sort: state.sort, view: state.view });
  const chips = el("div", { className: "smania-chips", role: "group", "aria-label": "Filter library" });
  const sort = el("select", { className: "smania-lib-sort", "aria-label": "Sort library" });
  const view = el("button", { type: "button", className: o.viewStyle === "icon" ? "smania-icon-btn" : "smania-btn is-ghost", "aria-label": "Toggle grid view", title: "List / grid" });
  const search = el("input", { className: "smania-lib-search", type: "search", placeholder: "Search your library", "aria-label": "Search your library", spellcheck: "false" });
  search.value = state.query;
  let activeFilter: LibraryFilter = state.filter;

  search.addEventListener("input", () => {
    state.query = search.value;
    o.onChange();
  });
  search.addEventListener("keydown", (ev) => {
    if (ev.key !== "Escape") return;
    search.value = state.query = "";
    o.onChange();
    search.blur();
  });
  sort.addEventListener("change", () => {
    state.sort = sort.value as LibrarySort;
    save();
    o.onChange();
  });
  view.addEventListener("click", () => {
    state.view = state.view === "list" ? "grid" : "list";
    save();
    o.onChange();
  });

  return {
    chips,
    sort,
    view,
    search,
    get activeFilter() {
      return activeFilter;
    },
    apply(items) {
      const types = availableTypes(items);
      activeFilter = state.filter === "all" || types.includes(state.filter as never) ? state.filter : "all";
      chips.replaceChildren(
        ...(["all", ...types] as LibraryFilter[]).map((t) => {
          const b = el("button", { type: "button", className: "smania-chip-btn", "aria-pressed": String(activeFilter === t) }, t === "all" ? "All" : TYPE_LABELS[t]);
          b.addEventListener("click", () => {
            state.filter = activeFilter === t ? "all" : t; // clicking the active chip clears it
            save();
            o.onChange();
          });
          return b;
        }),
      );
      // Only sorts the current filter's data supports.
      const scope = activeFilter === "all" ? items : items.filter((i) => i.type === activeFilter);
      const sorts = availableSorts(scope);
      const activeSort = effectiveSort(state.sort, sorts);
      sort.replaceChildren(...sorts.map((s) => el("option", { value: s }, SORT_LABELS[s])));
      sort.value = activeSort;
      view.textContent = o.viewStyle === "icon" ? (state.view === "list" ? "▦" : "☰") : state.view === "grid" ? "☰ List" : "▦ Grid";
      return queryLibrary(items, { filter: activeFilter, sort: activeSort, query: state.query });
    },
  };
}
