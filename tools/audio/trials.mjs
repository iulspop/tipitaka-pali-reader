// Fixed private comparison approved for <=12,000 submitted UTF-16 units.
// Do not add cases to this campaign. One ledger claim per case, even on 429.
const crossing =
  "7c92c9f0d5c1cba2dc78dfde76d8b7ba6f78a7b89f794700aeb81fdf9d560b9b";
const discourse =
  "9e5095421a81d4e945079967686c8cb7ab6c06c79b39b9ed6223a24c52ccef14";
const daily =
  "6201b18a71cc659e2183e02e30ac5bed70603fc23d35250d684da6fb5cb483a8";
export const trialRoot = "private/trials/george-1/";
export const trials = {
  "crossing-stream": [crossing, 0, 1, 257],
  "crossing-1": [crossing, 0, 1, 257],
  "crossing-2": [crossing, 1, 3, 602],
  "crossing-3": [crossing, 3, 7, 1242],
  "discourse-1": [discourse, 0, 1, 343],
  "discourse-2": [discourse, 1, 3, 559],
  "discourse-3": [discourse, 3, 11, 1956],
  "daily-2": [daily, 1, 5, 1266],
  "daily-3": [daily, 5, 9, 1240],
  "discourse-stable": [discourse, 0, 14, 3916],
};
// Separate one-request authorization. Same 14 groups as discourse-stable.
export const longTrial = "discourse-stream";
// Separate, fixed script study. Reuse crossing-1 for Roman SN 1.1.
export const scriptTrials = {
  "ceto-roman": [
    "53bb511ac0e315dc24ae864e1a7c065c722e98d5c43e143691a530f1823a9e11",
    9,
    11,
    676,
    "8ace9a028489feafb968f2c1baee805e807e631a9632a1df0a82c2e3e6d69808",
  ],
  "ceto-kannada": [
    "53bb511ac0e315dc24ae864e1a7c065c722e98d5c43e143691a530f1823a9e11",
    9,
    11,
    639,
    "57f5ccfa66b26fa5d32012899c7cb2b9cbe9b4ce5801b5f11725a16c42274ce9",
  ],
  "ceto-sinhala": [
    "53bb511ac0e315dc24ae864e1a7c065c722e98d5c43e143691a530f1823a9e11",
    9,
    11,
    640,
    "9be39b54627138621e0be7d86a7ed08b8f4b49ce0274329ff83777a33230e8cf",
  ],
  "ceto-devanagari": [
    "53bb511ac0e315dc24ae864e1a7c065c722e98d5c43e143691a530f1823a9e11",
    9,
    11,
    639,
    "bbf51432d9bbbc1d2269dd34d366557904e256982e1597415a14058e5bfd4a27",
  ],
  "flood-kannada": [
    "7c92c9f0d5c1cba2dc78dfde76d8b7ba6f78a7b89f794700aeb81fdf9d560b9b",
    0,
    1,
    235,
    "f71038b3194cadb169e1903575d11c1e08b35cacda3a28961e92b48f9e46eef2",
  ],
  "flood-sinhala": [
    "7c92c9f0d5c1cba2dc78dfde76d8b7ba6f78a7b89f794700aeb81fdf9d560b9b",
    0,
    1,
    235,
    "8f1a3517d73298f3b135d2a3511a8158c2c5a621baf238e7c48493ae7150a375",
  ],
  "flood-devanagari": [
    "7c92c9f0d5c1cba2dc78dfde76d8b7ba6f78a7b89f794700aeb81fdf9d560b9b",
    0,
    1,
    235,
    "d0f4d93519aed7f7d09f6a7311c7561cc19a49bdd8efef3d848474c310e371a2",
  ],
};
export function trialDemand(name) {
  if (typeof name === "string" && Object.hasOwn(scriptTrials, name)) {
    const [doc, start, end, chars, digest] = scriptTrials[name];
    return {
      job: trialRoot + name,
      doc,
      chars,
      digest,
      idx: JSON.stringify([start, 0, 0, null, [start, end]]),
      owner: "admin",
      priority: 2,
    };
  }
  if (name === longTrial)
    return { ...trialDemand("discourse-stable"), job: trialRoot + name };
  if (typeof name !== "string" || !Object.hasOwn(trials, name)) return null;
  const [doc, start, end, chars] = trials[name];
  return {
    job: trialRoot + name,
    doc,
    chars,
    idx: JSON.stringify([start, 0, 0, null, [start, end]]),
    owner: "admin",
    priority: 2,
  };
}
