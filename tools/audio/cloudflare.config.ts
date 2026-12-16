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
    entrypoint: "./worker.mjs",
    compatibilityDate: "2026-09-21",
    observability: { enabled: true, traces: { enabled: true } },
    exports: {
      CapacityPool: workerExports.durableObject({ storage: "sqlite" }),
    },
    env: {
      // DHP 197–208 only. Remove this binding to stop new streaming claims.
      STREAM_EDITION: bindings.text(
        "361aa7e0b3a737157e4fe17d468d00e265f12030f69bbbf093bbeb130cf45516",
      ),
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
