// Only the bundled Worker loads the compiled encoder. Tests can supply the
// same module explicitly to workerd without runtime code generation.
import opus from "@evan/opus/wasm/opus.wasm";
import worker from "./worker.mjs";
export { CapacityPool } from "./worker.mjs";
export default {
  fetch: worker.fetch,
  queue(batch, env, ctx) {
    return worker.queue(batch, { ...env, OPUS_MODULE: opus }, ctx);
  },
};
