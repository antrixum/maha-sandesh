export function readJson<T>(store: Storage, key: string): T | null {
  try {
    return JSON.parse(store.getItem(key) || "null") as T | null;
  } catch {
    return null;
  }
}

export function writeJson(store: Storage, key: string, value: unknown): void {
  if (value == null) store.removeItem(key);
  else store.setItem(key, JSON.stringify(value));
}
