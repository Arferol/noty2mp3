// Připraví složku app/ ke zveřejnění: dist/web = kopie app/ + zabalené modely (.gz) + verze.json
// s otisky souborů, podle kterých service worker (app/sw.js) pozná změny.
// Použití: node tools/web.mjs
import { createHash } from "node:crypto";
import { cp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { gzip } from "node:zlib";

const root = fileURLToPath(new URL("..", import.meta.url));
const out = join(root, "dist", "web");
await rm(out, { recursive: true, force: true });
await cp(join(root, "app"), out, { recursive: true });

const files = {}, gz = {};
for (const e of await readdir(out, { recursive: true, withFileTypes: true })) {
  if (!e.isFile()) continue;
  const file = join(e.parentPath, e.name), path = relative(out, file).split(sep).join("/");
  const data = await readFile(file);
  if (path.startsWith("models/")) {
    const packed = await promisify(gzip)(data, { level: 9 });
    await writeFile(`${file}.gz`, packed);
    gz[path] = packed.length;
  } else if (path !== "sw.js") files[path] = createHash("sha256").update(data).digest("hex").slice(0, 16);
}
await writeFile(join(out, "verze.json"), JSON.stringify({ files, gz }));
console.log(`dist/web: ${Object.keys(files).length} souborů, modely ${Math.round(Object.values(gz).reduce((a, b) => a + b, 0) / 1e6)} MB`);
