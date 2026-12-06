import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import ts from 'typescript';

/**
 * The school server runs on Vercel as native ES modules (package.json has "type": "module").
 * Node's ES module loader does not guess file extensions, so `import './config'` loads in Vite and
 * in these tests but crashes the deployed function at start-up (FUNCTION_INVOCATION_FAILED on
 * every /api request). Every relative import in the deployed files must therefore name its file
 * with the extension it has after compiling: `./config.js`.
 */
const ROOT = join(__dirname, '..');
const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
const deployed = ['api', 'server'].flatMap((d) => walk(join(ROOT, d))).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'));

describe('server files load as native ES modules', () => {
  it('finds the deployed files', () => {
    expect(deployed.map((f) => f.slice(ROOT.length + 1))).toEqual(expect.arrayContaining(['api/router.ts', 'server/app.ts', 'server/config.ts']));
  });

  it.each(deployed.map((f) => [f.slice(ROOT.length + 1), f]))('%s: every relative import that survives compiling ends in .js', (_name, file) => {
    // Compile the way a per-file build does, so type-only imports (which are erased) are not counted.
    const js = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
    const specifiers = [...js.matchAll(/(?:from|import)\s*\(?\s*['"](\.{1,2}\/[^'"]+)['"]/g)].map((m) => m[1]);
    expect(specifiers.filter((s) => !/\.(js|json)$/.test(s))).toEqual([]);
  });
});
