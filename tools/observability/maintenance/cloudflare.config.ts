import { bindings, defineConfig, defineContainer, exports, triggers } from "cf/config";

const cleanup = defineContainer({
  name: "tpr-basin-retention",
  image: process.env.TPR_USE_PUBLISHED_IMAGE === "1"
    ? { reference: "registry.cloudflare.com/8790de571c0b0b9406c2387cad65933c/tpr-basin-retention:retention-49b38f71" }
    : { dockerfile: "./Dockerfile" },
  maxInstances: 1,
  instanceType: "basic",
});

export default defineConfig({
  containers: [cleanup],
  worker: {
    name: "tpr-basin-retention",
    compatibilityDate: "2026-12-14",
    entrypoint: "worker.mjs",
    workersDev: false,
    previewUrls: false,
    triggers: [triggers.scheduled({ schedule: "35 3 * * *" })],
    env: {
      ACCOUNT: bindings.text("8790de571c0b0b9406c2387cad65933c"),
      RETENTION: bindings.durableObject({worker: "tpr-basin-retention", exportName: "BasinRetention"}),
    },
    exports: {
      BasinRetention: exports.durableObject({ storage: "sqlite", container: cleanup }),
    },
  },
});
