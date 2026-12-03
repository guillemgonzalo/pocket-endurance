// Serves the game (web/ folder) locally and opens the browser.  npm run serve [-- --port 8080 --no-open]
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {extname, join, normalize} from 'node:path';
import {exec} from 'node:child_process';

const WEB = new URL('../web/', import.meta.url).pathname;
const TYPES = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml'
};
const arg = process.argv.indexOf('--port');
const port = arg > 0 ? +process.argv[arg + 1] : 8000;

export const server = createServer(async (req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^(\.\.[/\\])+/, '');
  try {
    const body = await readFile(join(WEB, path.endsWith('/') ? path + 'index.html' : path));
    res.writeHead(200, {'Content-Type': TYPES[extname(path) || '.html'] || 'application/octet-stream'});
    res.end(body);
  } catch {
    res.writeHead(404).end('Not found');
  }
});

if (import.meta.url === `file://${process.argv[1]}`)
  server.listen(port, '127.0.0.1', () => {
    const url = `http://localhost:${port}`;
    console.log(`Pocket Endurance at ${url}  (Ctrl+C to stop)`);
    if (!process.argv.includes('--no-open'))
      exec(`${process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'start' : 'xdg-open'} ${url}`);
  });
