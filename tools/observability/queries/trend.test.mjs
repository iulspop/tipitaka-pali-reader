import test from "node:test";
import assert from "node:assert/strict";
import { trend } from "./trend.mjs";

test("weekly review weights volume, separates yesterday and withholds incomplete periods", async () => {
  const now = Date.parse("2027-01-30T12:00:00Z");
  let missing, legacy;
  const state = {
    async get(key) {
      const date = key.slice(-10);
      if (date === missing) return null;
      const first = date === "2027-01-01";
      const n = first ? 94 : 1;
      return {
        json: async () => ({
          version: 1,
          date,
          updated: now,
          corrected: true,
          playback:
            date === legacy
              ? undefined
              : [
                  {
                    release: "a",
                    intended: 1000,
                    hidden: 100,
                    stalled: 20,
                    windows: 1,
                  },
                ],
          groups: [
            {
              release: "a",
              name: "document.open",
              good: first ? 92 : 1,
              bad: first ? 1 : 0,
              unknown: first ? 1 : 0,
              excluded: 1,
              n,
            },
          ],
        }),
      };
    },
  };
  const { days, review } = await trend(state, now);
  assert.equal(days.at(-1).date, "2027-01-29");
  assert.equal(review.length, 5);
  assert.equal(review.at(-1).end, "2027-01-28");
  assert.deepEqual(review[0].objectives["document.open"], {
    eligible: 100,
    bad: 1,
    unknown: 1,
    excluded: 7,
    coverage: 0.99,
    target: 0.99,
    sparse: false,
    burn: 1,
    worstBurn: 2,
  });
  assert.equal(review[1].objectives["document.open"].sparse, true);
  assert.equal(review[0].objectives["feedback.send"].burn, null);
  assert.equal(review[4].objectives.continuity.burn, 2);
  assert.equal(review[4].objectives["document.open"].eligible, 121);
  missing = "2027-01-04";
  legacy = "2027-01-10";
  const partial = (await trend(state, now)).review;
  assert.equal(partial[0].objectives, undefined);
  assert.equal(partial[4].objectives, undefined);
  assert.equal(partial[1].objectives.continuity, undefined);
  assert.equal(partial[1].objectives["document.open"].eligible, 7);
});
