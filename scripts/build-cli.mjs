import {build} from 'esbuild';
import {chmod,readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';

const entry=fileURLToPath(new URL('../cli/sloy-cli.js',import.meta.url));
const outfile=fileURLToPath(new URL('../release/sloy-cli.mjs',import.meta.url));
const license=await readFile(new URL('../node_modules/yaml/LICENSE',import.meta.url),'utf8');
await build({entryPoints:[entry],outfile,bundle:true,platform:'node',target:'node24',format:'esm',banner:{js:"/*! YAML dependency license:\n"+license+"\n*/\nimport {createRequire} from 'node:module'; const require=createRequire(import.meta.url);"}});
await chmod(outfile,0o755);
console.log(outfile);
