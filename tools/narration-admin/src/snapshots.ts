// One tab, one verified session, aggregate reports only. No HTTP cache.
const key = "tpr.admin.summaries.v1";
const lifetime = 15 * 60_000;
type Entry = { name: string; at: number; data: unknown };
let scope = "";

export function startSnapshots(value = "") {
  scope = /^[a-f0-9]{64}$/.test(value) ? value : "";
  try {
    if (!scope || JSON.parse(sessionStorage.getItem(key) ?? "null")?.scope !== scope)
      sessionStorage.removeItem(key);
  } catch { /* Storage is optional. */ }
}

function entries(): Entry[] {
  if (!scope) return [];
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? "null");
    if (saved?.scope !== scope) return [];
    const now = Date.now();
    return saved.entries.filter((e: Entry) => e.at <= now && now - e.at < lifetime);
  } catch { return []; }
}

export function snapshot<T>(name: string) {
  const session = scope;
  return {
    read: () => entries().find(e => e.name === name)?.data as T | undefined,
    save(data?: T) {
      if (!session || session !== scope) return;
      try {
        const list = entries().filter(e => e.name !== name);
        if (data) list.unshift({name, at:Date.now(), data});
        sessionStorage.setItem(key, JSON.stringify({scope, entries:list.slice(0,8)}));
      } catch { /* Quota or private mode. The live report still works. */ }
    },
  };
}
