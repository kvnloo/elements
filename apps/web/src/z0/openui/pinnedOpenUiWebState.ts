/* oxlint-disable t3code/no-untranslated-copy -- fork-owned OpenUI ephemeral-cards surface; English-only until graduation. */

export const MAX_PINNED_OPENUI_WEB = 3;
export const MAX_PINNED_OPENUI_WEB_CODE_LENGTH = 65_536;

export type PinnedOpenUiWebKind = "openui-v1" | "openui-v2" | "z0-swarm";

export interface PinnedOpenUiWebItem {
  readonly id: number;
  readonly code: string;
  readonly kind: PinnedOpenUiWebKind;
  readonly label: string;
}

export interface PinnedOpenUiWebScopeState {
  readonly items: ReadonlyArray<PinnedOpenUiWebItem>;
  readonly expandedId: number | null;
}

export interface PinnedOpenUiWebState {
  readonly byScope: Readonly<Record<string, PinnedOpenUiWebScopeState>>;
  readonly nextId: number;
}

export type PinnedOpenUiWebAction =
  | {
      readonly type: "pin";
      readonly scopeKey: string;
      readonly code: string;
      readonly kind: PinnedOpenUiWebKind;
      readonly label?: string | undefined;
    }
  | { readonly type: "toggle"; readonly scopeKey: string; readonly id: number }
  | { readonly type: "expand"; readonly scopeKey: string; readonly id: number }
  | { readonly type: "collapse"; readonly scopeKey: string }
  | { readonly type: "unpin"; readonly scopeKey: string; readonly id: number };

const EMPTY_SCOPE_STATE: PinnedOpenUiWebScopeState = {
  items: [],
  expandedId: null,
};

export function createPinnedOpenUiWebState(): PinnedOpenUiWebState {
  return { byScope: {}, nextId: 1 };
}

export function selectPinnedScopeState(
  state: PinnedOpenUiWebState,
  scopeKey: string,
): PinnedOpenUiWebScopeState {
  return state.byScope[scopeKey] ?? EMPTY_SCOPE_STATE;
}

function defaultLabelForKind(kind: PinnedOpenUiWebKind, index: number): string {
  switch (kind) {
    case "openui-v2":
      return `Chart ${index + 1}`;
    case "z0-swarm":
      return `Swarm ${index + 1}`;
    case "openui-v1":
      return `Report ${index + 1}`;
  }
}

export function pinnedOpenUiWebReducer(
  state: PinnedOpenUiWebState,
  action: PinnedOpenUiWebAction,
): PinnedOpenUiWebState {
  const scope = selectPinnedScopeState(state, action.scopeKey);

  switch (action.type) {
    case "pin": {
      if (action.code.length === 0 || action.code.length > MAX_PINNED_OPENUI_WEB_CODE_LENGTH) {
        return state;
      }
      const existing = scope.items.find(
        (item) => item.code === action.code && item.kind === action.kind,
      );
      if (existing) {
        return scope.expandedId === existing.id
          ? state
          : {
              ...state,
              byScope: {
                ...state.byScope,
                [action.scopeKey]: {
                  ...scope,
                  expandedId: existing.id,
                },
              },
            };
      }
      const nextItem: PinnedOpenUiWebItem = {
        id: state.nextId,
        code: action.code,
        kind: action.kind,
        label: action.label?.trim() || defaultLabelForKind(action.kind, scope.items.length),
      };
      const items = [...scope.items, nextItem].slice(-MAX_PINNED_OPENUI_WEB);
      return {
        nextId: state.nextId + 1,
        byScope: {
          ...state.byScope,
          [action.scopeKey]: {
            items,
            expandedId: items.some((item) => item.id === scope.expandedId)
              ? scope.expandedId
              : null,
          },
        },
      };
    }

    case "toggle": {
      if (!scope.items.some((item) => item.id === action.id)) return state;
      return {
        ...state,
        byScope: {
          ...state.byScope,
          [action.scopeKey]: {
            ...scope,
            expandedId: scope.expandedId === action.id ? null : action.id,
          },
        },
      };
    }

    case "expand": {
      if (!scope.items.some((item) => item.id === action.id)) return state;
      return scope.expandedId === action.id
        ? state
        : {
            ...state,
            byScope: {
              ...state.byScope,
              [action.scopeKey]: { ...scope, expandedId: action.id },
            },
          };
    }

    case "collapse": {
      if (scope.expandedId === null) return state;
      return {
        ...state,
        byScope: {
          ...state.byScope,
          [action.scopeKey]: { ...scope, expandedId: null },
        },
      };
    }

    case "unpin": {
      if (!scope.items.some((item) => item.id === action.id)) return state;
      return {
        ...state,
        byScope: {
          ...state.byScope,
          [action.scopeKey]: {
            items: scope.items.filter((item) => item.id !== action.id),
            expandedId: scope.expandedId === action.id ? null : scope.expandedId,
          },
        },
      };
    }
  }
}
