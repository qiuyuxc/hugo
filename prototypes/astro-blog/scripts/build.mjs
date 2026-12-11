import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const project = fileURLToPath(new URL('../', import.meta.url));
// Astro uses <cwd>/.astro for intermediate output when building outside cwd.
// Keep that directory separate from the running dev server's generated files.
const work = mkdtempSync(join(project, 'node_modules', '.astro-build-'));
try {
  const cli = join(project, 'node_modules', 'astro', 'bin', 'astro.mjs');
  const result = spawnSync(process.execPath, [cli, 'build', '--root', project, ...process.argv.slice(2)], {
    cwd: work, stdio: 'inherit',
  });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} finally {
  rmSync(work, { recursive: true, force: true });
}
