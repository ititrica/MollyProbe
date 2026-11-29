import { build } from 'esbuild';
await build({entryPoints:['server/native/main.ts'],outfile:'dist/native/server.mjs',bundle:true,format:'esm',platform:'node',target:'node22',loader:{'.bin':'binary'},external:['node:*'],banner:{js:"import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);"},minify:true});
console.log('Built MollyProbe native server.');
