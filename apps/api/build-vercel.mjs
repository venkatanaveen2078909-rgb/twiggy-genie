import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');

const workspaceAliasPlugin = {
  name: 'workspace-alias',
  setup(build) {
    build.onResolve({ filter: /^@twiggy\// }, (args) => {
      const pkg = args.path.replace('@twiggy/', '');
      return { path: path.join(repoRoot, 'packages', pkg, 'src', 'index.ts') };
    });
  },
};

await esbuild.build({
  entryPoints: [path.join(__dirname, 'src/vercel-handler.ts')],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  outfile: path.join(__dirname, 'api/index.mjs'),
  packages: 'external',
  plugins: [workspaceAliasPlugin],
});

console.log('Built apps/api/api/index.mjs successfully.');
