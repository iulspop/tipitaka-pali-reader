import { cloudflare } from "@cloudflare/vite-plugin";
import { InputConfigSchema, convertToWranglerConfig } from "@cloudflare/config";
import {
  getWorkerBundleDir,
  writeRootConfig,
  writeWorkerConfig,
} from "@cloudflare/build-output-utils";
import { mkdir, writeFile } from "node:fs/promises";
import config from "./cloudflare.config.ts";

const parsed = InputConfigSchema.parse(config);
// Plugin 1.x predates cf's build output format. Export the compiled module
// through Cloudflare's writer so dev and deploy use the same configuration.
// cf describes exports separately. Wrangler needs the local binding
// and a stable, append-only SQLite migration in the deploy artifact.
const deploy = convertToWranglerConfig(parsed);
for (const binding of deploy.durable_objects.bindings) {
  if (binding.script_name === deploy.name) delete binding.script_name;
}
delete deploy.exports;
deploy.migrations = [
  { tag: "capacity-v1", new_sqlite_classes: ["CapacityPool"] },
];

export default {
  plugins: [
    cloudflare({ config: deploy }),
    {
      name: "cf-output",
      async writeBundle(_, files) {
        const root = process.cwd();
        const dir = getWorkerBundleDir(root);
        await mkdir(dir, { recursive: true });
        const modules = {};
        let mainModule;
        for (const file of Object.values(files)) {
          if (file.type === "asset" && file.fileName.endsWith(".wasm")) {
            modules[file.fileName] = { type: "wasm" };
            await mkdir(dir + "/assets", { recursive: true });
            await writeFile(dir + "/" + file.fileName, file.source);
            continue;
          }
          if (file.type !== "chunk") continue;
          if (file.isEntry) mainModule = file.fileName;
          modules[file.fileName] = { type: "esm" };
          await writeFile(dir + "/" + file.fileName, file.code);
        }
        if (!mainModule) return;
        await writeWorkerConfig({
          root,
          config: parsed.worker,
          manifest: { type: "complete", mainModule, modules },
        });
        await writeRootConfig(root, parsed.settings, {
          isPreview: false,
          mode: "production",
        });
      },
    },
  ],
};
