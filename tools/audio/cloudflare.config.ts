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
      // DHP 221–234 only. Remove this binding to stop new streaming claims.
      STREAM_EDITION: bindings.text(
        "d57d45c7e1533c9731c4b92901a9bf568ba12a27c224c4ac2065237d9322796a",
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
