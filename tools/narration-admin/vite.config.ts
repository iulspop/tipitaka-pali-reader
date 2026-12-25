import { buildSync } from "esbuild";
import { defineConfig } from "vite";
import { cloudflare } from "@cloudflare/vite-plugin";
import { tanstackStart } from "@tanstack/solid-start/plugin/vite";
import solid from "vite-plugin-solid";
import { existsSync, readFileSync } from "node:fs";
// Use only catalog references and titles from the optional local corpus audit.
// Without it, the dashboard still works with the canonical document address.
const audit = new URL("../../build/identity-documents.json", import.meta.url);
const labels: Record<string, string> = {};
if (existsSync(audit)) {
  for (const { book, para, line, ref, label } of JSON.parse(
    readFileSync(audit, "utf8"),
  )) {
    if (book.startsWith("annya_chant_") && label) labels[book] = label;
    if (label)
      labels[[book, para, line].join(":")] = [ref, label]
        .filter(Boolean)
        .join(" · ");
  }
}
export default defineConfig({
  define: {
    __TPR_SIGNIN__: JSON.stringify(
      buildSync({
        entryPoints: ["people/signin.ts"],
        bundle: true,
        minify: true,
        write: false,
      }).outputFiles[0].text,
    ),
    __TPR_LABELS__: JSON.stringify(labels),
  },
  plugins: [
    cloudflare({ viteEnvironment: { name: "ssr" } }),
    tanstackStart(),
    solid({ ssr: true }),
  ],
});
