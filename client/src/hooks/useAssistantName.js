import { useEffect, useState } from 'react';
import { api } from '@/lib/api';

/**
 * The assistant's name: one App setting (Settings → AI → Assistant name), read from the server with "who am
 * I" (`/api/me`), so renaming it is a setting change, never a code change. The last name seen is remembered
 * in this browser, so the "Ask …" button shows it at once instead of flickering from a placeholder.
 */

const KEY = 'rankscope.assistant.name';
const FALLBACK = 'Assistant';

const remembered = () => {
  try {
    return localStorage.getItem(KEY) || FALLBACK;
  } catch {
    return FALLBACK;
  }
};

let request = null;

export function useAssistantName() {
  const [name, setName] = useState(remembered);
  useEffect(() => {
    let alive = true;
    request ??= api.me().then((me) => me?.assistant?.name || null, () => null);
    request.then((value) => {
      if (!alive || !value) return;
      setName(value);
      try {
        localStorage.setItem(KEY, value);
      } catch {
        // Storage blocked: the name is fetched again next time
      }
    });
    return () => {
      alive = false;
    };
  }, []);
  return name;
}
