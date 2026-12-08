import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const project = fileURLToPath(new URL('../', import.meta.url));
// Astro 5 deletes <cwd>/.astro after building to an external outDir. Give each
// build its own cwd so the running dev server keeps its content imports.
const work = mkdtempSync(join(project, 'node_modules', '.astro-build-'));
try {
  const cli = join(project, 'node_modules', 'astro', 'astro.js');
  const result = spawnSync(process.execPath, [cli, 'build', '--root', project, ...process.argv.slice(2)], {
    cwd: work, stdio: 'inherit',
  });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} finally {
  rmSync(work, { recursive: true, force: true });
}
