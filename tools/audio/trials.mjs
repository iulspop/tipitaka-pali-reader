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
export function trialDemand(name) {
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
