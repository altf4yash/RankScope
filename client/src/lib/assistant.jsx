import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';

/**
 * What a screen lets the assistant fill (M11). A screen calls `useAssistantFields([...])` with its form's
 * fields — `{ id, label, value, limit?, options?, apply(value) }` — and the assistant sees them with the
 * question; a suggestion's **Apply** calls that field's `apply`, so the value lands in the form exactly as
 * if it were typed, and the person still saves.
 *
 * `dataChanged(area)` tells open screens that something the assistant did changed their data (a fact
 * saved, a brand field updated), so they reload.
 */

const AssistantContext = createContext(null);
export const DATA_CHANGED = 'rankscope:data-changed';

export function AssistantProvider({ children }) {
  const registry = useRef(new Map());
  const [version, setVersion] = useState(0);

  const register = useCallback((key, fields) => {
    registry.current.set(key, fields);
    setVersion((value) => value + 1);
  }, []);
  const unregister = useCallback((key) => {
    registry.current.delete(key);
    setVersion((value) => value + 1);
  }, []);
  /** Every field the open screens registered, for the question; and how to apply a value to one. */
  const fields = useCallback(() => [...registry.current.values()].flatMap((screen) => screen.fields), []);
  const screenOf = useCallback((id) => [...registry.current.values()].find((screen) => screen.fields.some((field) => field.id === id)) ?? null, []);
  const apply = useCallback(
    (id, value) => {
      const field = screenOf(id)?.fields.find((entry) => entry.id === id);
      if (!field) return false;
      field.apply(value);
      return true;
    },
    [screenOf],
  );
  /** What a card needs to show its state: the field's value now, and whether its screen can save and has unsaved changes. */
  const fieldState = useCallback(
    (id) => {
      const screen = screenOf(id);
      const field = screen?.fields.find((entry) => entry.id === id);
      return field ? { value: field.value, canSave: screen.canSave, dirty: screen.dirty } : null;
    },
    [screenOf],
  );
  /**
   * Saves the screens these fields are on, with the screen's own save (its checks, its toast). Waits a
   * frame first, so a value applied in the same click has rendered into the form before it is saved.
   */
  const save = useCallback(
    async (ids) => {
      await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
      const screens = [...new Set(ids.map(screenOf).filter((screen) => screen?.canSave))];
      if (!screens.length) return false;
      let ok = true;
      for (const screen of screens) ok = (await screen.save()) !== false && ok;
      return ok;
    },
    [screenOf],
  );

  const value = useMemo(() => ({ register, unregister, fields, apply, fieldState, save, version }), [register, unregister, fields, apply, fieldState, save, version]);
  return <AssistantContext.Provider value={value}>{children}</AssistantContext.Provider>;
}

export const useAssistant = () => useContext(AssistantContext);

/**
 * Registers a screen's fields while it is open. `fields` may change on every render; only their content
 * matters. `save` (optional) saves the screen the way its own Save button does and returns whether it
 * worked; `dirty` says whether the form has unsaved changes. With them a suggestion card can offer
 * "Apply & save" and show "Saved".
 */
export function useAssistantFields(fields, { save = null, dirty = false } = {}) {
  const context = useContext(AssistantContext);
  const key = useRef(`screen-${Math.random().toString(36).slice(2)}`);
  const latest = useRef(fields);
  latest.current = fields;
  const latestSave = useRef(save);
  latestSave.current = save;
  const signature = JSON.stringify([(fields ?? []).map((field) => [field.id, field.value, field.limit, field.options]), Boolean(save), Boolean(dirty)]);
  useEffect(() => {
    if (!context) return undefined;
    // `apply` and `save` are read through refs, so a re-render's new setter (and its new form) is the one that runs
    context.register(key.current, {
      fields: (latest.current ?? []).map((field) => ({ ...field, apply: (value) => latest.current.find((entry) => entry.id === field.id)?.apply(value) })),
      canSave: Boolean(save),
      dirty: Boolean(dirty),
      save: () => latestSave.current?.(),
    });
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature]);
  useEffect(() => {
    const id = key.current;
    return () => context?.unregister(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}

/**
 * The choices a comma list names, however the model wrote them: "Google Business Profile" is
 * google_business, "X (Twitter)" is x, "LinkedIn" is linkedin. Each entry takes the choice it equals,
 * else the longest choice it starts with; anything else is left out.
 */
export function pickChoices(value, choices) {
  const squash = (text) => String(text ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  const byLength = [...choices].sort((a, b) => squash(b).length - squash(a).length);
  const picked = String(value ?? '')
    .split(/\s*[,\n;]\s*/)
    .map((entry) => squash(entry))
    .filter(Boolean)
    .map(
      (entry) =>
        // "Stories" is story, "Reels" is reel
        choices.find((choice) => [squash(choice), `${squash(choice)}s`, squash(choice).replace(/y$/, 'ies')].includes(entry)) ??
        byLength.find((choice) => entry.startsWith(squash(choice))),
    )
    .filter(Boolean);
  return [...new Set(picked)];
}

/** Something the assistant did changed data a screen shows. */
export const dataChanged = (area) => window.dispatchEvent(new CustomEvent(DATA_CHANGED, { detail: { area } }));

/** Reloads when the assistant changed this kind of data. */
export function useDataChanged(areas, reload) {
  const latest = useRef(reload);
  latest.current = reload;
  const list = Array.isArray(areas) ? areas : [areas];
  const key = list.join(',');
  useEffect(() => {
    const onChange = (event) => {
      if (!event.detail?.area || key.split(',').includes(event.detail.area)) latest.current();
    };
    window.addEventListener(DATA_CHANGED, onChange);
    return () => window.removeEventListener(DATA_CHANGED, onChange);
  }, [key]);
}
