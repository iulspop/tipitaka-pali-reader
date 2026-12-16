import { accountCeiling } from "./account.mjs";
import {
  bindings,
  exports as workerExports,
  defineConfig,
  triggers,
} from "@cloudflare/config";

export default defineConfig({
  worker: {
    name: "tpr-audio",
    entrypoint: "./edge.mjs",
    compatibilityDate: "2026-09-21",
    observability: { enabled: true, traces: { enabled: true } },
    exports: {
      CapacityPool: workerExports.durableObject({ storage: "sqlite" }),
    },
    env: {
      // Remove to stop new streams. STREAM_EDITION may restrict a rollout.
      // Set to "1" to publish and select generated Opus variants on opt-in requests.
      OPUS_PREVIEW: bindings.text("1"),
      OPUS_PUBLICATION: bindings.text("1"),
      STREAM_MAX_CHARS: bindings.text("4500"),
      POOL: bindings.durableObject({
        worker: "tpr-audio",
        exportName: "CapacityPool",
      }),
      AUDIO: bindings.r2({ name: "tpr-audio" }),
      DB: bindings.d1({
        name: "tpr-audio",
        id: "1d815fad-fc9f-49ab-8cab-5bddc9969c27",
      }),
      JOBS: bindings.queue({ name: "tpr-narration" }),
    },
    triggers: [
      triggers.queue({
        name: "tpr-narration",
        maxConcurrency: accountCeiling,
        maxBatchSize: 1,
        maxBatchTimeout: 1,
        maxRetries: 2,
        retryDelay: 60,
      }),
    ],
  },
});
