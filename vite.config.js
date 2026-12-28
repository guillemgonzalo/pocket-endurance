import {createHash} from 'node:crypto';
import {readFileSync, readdirSync} from 'node:fs';

const hash = files =>
    files
      .reduce((h, f) => h.update(readFileSync(f)), createHash('md5'))
      .digest('hex')
      .slice(0, 8),
  MODELS = 'web/public/models/vehicles/';
/** GitHub Pages lets browsers keep a file for 10 minutes: after a release, new code would run with old data and break.
    Each data script and the 3D models carry the hash of what is in them, as Vite does with its own files. */
const versions = {
  name: 'versions',
  apply: 'build',
  transformIndexHtml: {
    order: 'post',
    handler: html =>
      html.replace(
        /src="(?:\.\/)?((?:world|airports|terrain|cities)\.js)"/g,
        (_, f) => `src="./${f}?v=${hash(['web/public/' + f])}"`
      )
  },
  renderChunk(code) {
    const models = readdirSync(MODELS, {recursive: true})
        .filter(f => f.endsWith('.glb'))
        .sort(),
      v = hash(models.map(f => MODELS + f));
    return {code: code.replace(/\.glb(?=["'`])/g, `.glb?v=${v}`), map: null};
  }
};
// The game: web/ (data in web/public/, served as is) → dist/. Relative base for GitHub Pages.
export default {
  root: 'web',
  base: './',
  server: {port: 8000},
  plugins: [versions],
  build: {outDir: '../dist', emptyOutDir: true, chunkSizeWarningLimit: 1000} // three.js alone is ≈ 600 kB
};
