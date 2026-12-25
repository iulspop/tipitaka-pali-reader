// Recipe order is part of the historical take and reuse hashes. Never mutate
// a published recipe. Register new provider configurations under fresh IDs.
import { activeIndex } from "./kannada.mjs";
import { recipe } from "./provider.mjs";
Object.freeze(recipe.settings);
const { paliScript, ...original } = recipe;
export const versions = Object.freeze({
  v1: Object.freeze({ ...original, revision: 1 }),
  v2: Object.freeze(recipe),
});
export const processing = "bilingual-1";
export const delivery = "opus-32-1";
export const defaultVersion = "v2";
export function policy(index) {
  return (
    index?.rollout ?? {
      active: defaultVersion,
      paused: false,
      pilot: null,
      previous: "v1",
      epoch: 0,
      retired: [],
    }
  );
}
export function target(index, id) {
  const p = policy(index);
  return p.pilot?.editions.includes(id) ? p.pilot.version : p.active;
}
export function documents(index, version) {
  if (!index) return {};
  if (!Object.hasOwn(versions, version)) throw Error("Unknown recipe");
  const normalized = activeIndex(index);
  return (
    (version === "v1"
      ? normalized.romanDocuments
      : version === "v2"
        ? normalized.documents
        : normalized.generations?.[version]) ?? {}
  );
}
export function select(index, version) {
  if (!index) return null;
  return { ...index, documents: documents(index, version) };
}
export function compatible(index, id) {
  const first = target(index, id),
    p = policy(index);
  return [
    ...new Set([first, p.active, ...(p.released ?? ["v2", "v1"])]),
  ].filter((v) => !p.retired.includes(v));
}
export function layers(index, id) {
  return compatible(index, id).filter((v, i) => !i || documents(index, v)[id]);
}
export function preferred(index) {
  const result = {};
  for (const v of Object.keys(versions)) {
    for (const id of Object.keys(documents(index, v))) {
      const selected = layers(index, id).find(
        (key) => documents(index, key)[id],
      );
      if (selected) result[id] = documents(index, selected)[id];
    }
  }
  return result;
}
export function change(
  index,
  action,
  version,
  editions = [],
  now = Date.now(),
) {
  const p = policy(index);
  const next = { ...p, epoch: p.epoch + 1, changed: now };
  if (action === "completion") {
    if (!["observe", "pilot", "live", "paused"].includes(version))
      throw Error("Invalid completion mode");
    if (
      version === "pilot" &&
      (!Array.isArray(editions) ||
        !editions.length ||
        editions.length > 20 ||
        editions.some((id) => !/^([a-f0-9]{64})$/.test(id)))
    )
      throw Error("Invalid pilot");
    next.completion = {
      mode: version,
      editions: version === "pilot" ? [...new Set(editions)] : [],
    };
  } else if (action === "pause" || action === "resume")
    next.paused = action === "pause";
  else if (action === "endPilot") next.pilot = null;
  else {
    if (action === "rollback") version = p.previous;
    if (!Object.hasOwn(versions, version)) throw Error("Unknown version");
    if (action === "pilot") {
      if (
        version === p.active ||
        !Array.isArray(editions) ||
        !editions.length ||
        editions.length > 20 ||
        editions.some((id) => !/^([a-f0-9]{64})$/.test(id))
      )
        throw Error("Invalid pilot");
      next.pilot = { version, editions: [...new Set(editions)] };
    } else if (action === "activate" || action === "rollback") {
      if (version === p.active) throw Error("Already active");
      next.released = [...new Set([version, ...(p.released ?? ["v2", "v1"])])];
      next.restored = action === "rollback" ? version : null;
      next.previous = p.active;
      next.active = version;
      next.pilot = null;
    } else if (action === "retire") {
      if (version === p.active || version === p.pilot?.version)
        throw Error("In use");
    } else throw Error("Unknown action");
    next.retired =
      action === "retire"
        ? [...new Set([...p.retired, version])]
        : p.retired.filter((v) => v !== version);
  }
  return { ...activeIndex(index), rollout: next };
}
export function opusKey(version, id) {
  return version === "v2"
    ? "private/opus/" + id
    : "private/opus/" + version + "/" + id;
}
// Preserve the existing R2 object's ETag for every write. A late generation
// can add an immutable master to its own version but cannot promote itself.
export function versionEnv(env, version) {
  if (!Object.hasOwn(versions, version)) throw Error("Unknown recipe");
  const bucket = env.AUDIO;
  return {
    ...env,
    version,
    recipe: versions[version],
    AUDIO: {
      version,
      recipe: versions[version],
      get: (...args) => bucket.get(...args),
      put: (...args) => bucket.put(...args),
    },
  };
}

export function mode(root, id) {
  const c = policy(root).completion;
  if (!c) return "legacy";
  if (c.mode === "pilot") return c.editions.includes(id) ? "live" : "observe";
  return c.mode;
}
export function completed(root, id, v = target(root, id)) {
  const r = root?.completed?.[v]?.[id];
  return r &&
    r.master === documents(root, v)[id] &&
    r.delivery === delivery &&
    r.processing === processing
    ? r
    : null;
}
// Keep a complete older performance together while its replacement is staged.
export async function playbackLayers(bucket, root, id, read) {
  const order = layers(root, id);
  if (
    mode(root, id) === "legacy" ||
    order.length < 2 ||
    completed(root, id) ||
    policy(root).restored === order[0]
  )
    return order;
  for (const v of order.slice(1)) {
    const old = await read(bucket, "v2/", documents(root, v)[id]);
    if (
      old.edition === id &&
      old.entries.length &&
      old.entries.every((r) => r.length)
    )
      return [v];
  }
  return order;
}
