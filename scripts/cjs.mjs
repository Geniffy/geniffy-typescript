// The CommonJS build (dist/cjs) is read as CommonJS because of the package.json beside it: the package itself is
// "type": "module", which would otherwise make Node read dist/cjs/*.js as ES modules.
import { writeFileSync } from "node:fs";

writeFileSync(new URL("../dist/cjs/package.json", import.meta.url), JSON.stringify({ type: "commonjs" }) + "\n");
