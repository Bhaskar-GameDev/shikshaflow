// Emulates a per-file TypeScript compile to ESM (import specifiers are left exactly as written).
import ts from 'typescript';
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
const [src, out] = process.argv.slice(2);
const walk = (d) => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : [p]; });
for (const dir of ['api', 'server']) for (const f of walk(join(src, dir))) {
  if (!f.endsWith('.ts') || f.endsWith('.test.ts')) continue;
  const js = ts.transpileModule(readFileSync(f, 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  const dest = join(out, f.slice(src.length + 1).replace(/\.ts$/, '.js'));
  mkdirSync(dirname(dest), { recursive: true }); writeFileSync(dest, js);
}
