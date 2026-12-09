/**
 * Returns window.localStorage if the browser lets us use it, otherwise null.
 * (Some browsers block storage in private mode; the game must still run there.)
 */
export function browserStorage() {
  try {
    const probe = '__stone-clash-probe__';
    window.localStorage.setItem(probe, probe);
    window.localStorage.removeItem(probe);
    return window.localStorage;
  } catch {
    return null;
  }
}

/** Small JSON helpers for UI preferences (board size, flipped, ...). */
export function loadPrefs(key, defaults) {
  const storage = browserStorage();
  try {
    return { ...defaults, ...JSON.parse(storage?.getItem(key) ?? '{}') };
  } catch {
    return { ...defaults };
  }
}

export function savePrefs(key, prefs) {
  try {
    browserStorage()?.setItem(key, JSON.stringify(prefs));
  } catch {
    /* ignore - prefs are a nice-to-have */
  }
}
