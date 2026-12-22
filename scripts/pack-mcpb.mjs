// Builds gero.mcpb (the Claude Desktop extension) with runtime dependencies only.
//
// Packing the repo folder itself would ship whatever is in node_modules, the test and build tools
// with their platform binaries included. This stages the built bridge beside a production-only
// install and packs that.
import { execSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const stage = join(root, '.mcpb-stage');
const run = (command, cwd) => execSync(command, { cwd, stdio: 'inherit' });

if (!existsSync(join(root, 'dist', 'cli.js'))) throw new Error('Run `npm run build` first.');
rmSync(stage, { recursive: true, force: true });
mkdirSync(stage);
for (const entry of ['dist', 'manifest.json', 'package.json', 'package-lock.json', 'LICENSE', '.npmrc']) {
  cpSync(join(root, entry), join(stage, entry), { recursive: true });
}
run('npm ci --omit=dev --ignore-scripts --no-audit --no-fund', stage);
run(`npx -y @anthropic-ai/mcpb pack "${stage}" "${join(root, 'gero.mcpb')}"`, root);
rmSync(stage, { recursive: true, force: true });
