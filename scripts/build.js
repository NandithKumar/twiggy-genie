import { build } from 'esbuild';
import { mkdirSync, readdirSync, readFileSync, copyFileSync, existsSync } from 'node:fs';
const files = readdirSync('public').map(
  (f) =>
    JSON.stringify('/' + f) +
    ':Uint8Array.from(atob(' +
    JSON.stringify(readFileSync('public/' + f, 'base64')) +
    '),c=>c.charCodeAt(0))',
);
const entry =
  "import {serve} from './src/static.js';import {handle} from './src/api.js';const assets={" +
  files.join(',') +
  '};export default {fetch(req,env){return serve(req,assets)||handle(req,env.DB)}}';
await build({
  stdin: { contents: entry, resolveDir: process.cwd() },
  bundle: true,
  platform: 'browser',
  target: 'es2022',
  format: 'esm',
  outfile: 'dist/server/index.js',
  minify: true,
});
if (existsSync('.openai/hosting.json')) {
  mkdirSync('dist/.openai', { recursive: true });
  copyFileSync('.openai/hosting.json', 'dist/.openai/hosting.json');
}
