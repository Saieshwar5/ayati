import { resolve } from "node:path";
import { cp, rm } from "node:fs/promises";
import { build } from "vite";
import { webConfig } from "./vite-host.js";

const projectRoot = process.cwd();
const options = {
  projectRoot,
  token: "build-token",
};

await build({
  ...webConfig(options),
  build: { outDir: resolve(projectRoot, "dist-web"), emptyOutDir: true },
});
const surfaceOutput = resolve(projectRoot, "dist-surface");
await rm(surfaceOutput, { recursive: true, force: true });
await cp(resolve(projectRoot, "surface"), surfaceOutput, { recursive: true });
