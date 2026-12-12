import { build } from 'esbuild';
await build({ entryPoints:['web/viewer.js'], bundle:true, format:'esm', target:'chrome140', minify:true, outfile:'web/viewer-bundle.js', legalComments:'eof' });
