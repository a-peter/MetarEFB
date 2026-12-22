import { build } from "esbuild";
import { esbuildOptions, PACKAGE_DIR, writePackage } from "./config.mjs";

await build(esbuildOptions);
await writePackage();
console.log(`Package written to ${PACKAGE_DIR}`);
