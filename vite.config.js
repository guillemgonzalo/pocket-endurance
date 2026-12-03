// The game: web/ (data in web/public/, served as is) → dist/. Relative base for GitHub Pages.
export default {
  root: 'web',
  base: './',
  server: {port: 8000, open: true},
  build: {outDir: '../dist', emptyOutDir: true, chunkSizeWarningLimit: 1000} // three.js alone is ≈ 600 kB
};
