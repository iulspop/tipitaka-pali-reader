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
      // DHP 209–220 only. Remove this binding to stop new streaming claims.
      STREAM_EDITION: bindings.text(
        "3018de6e107f586ddd537e75b8686d7e9d6e5167175baf11c01e7b47ed3d99f7",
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
