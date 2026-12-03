import {$} from './data';
// Update notice: compares the updates.json version (and the game files' dates) with the loaded one.
// Reloading loses nothing: the game is saved on pagehide and real time is recalculated on return.
(() => {
  const FILES = ['index.html', 'terrain.js'], // a new build changes index.html (hashed script names)
    box = document.getElementById('upd') as HTMLElement;
  type Update = {v: string; changes: string[]};
  let base: {list: Update[]; v: string; key: string} | null = null,
    skip = '';
  const now = async () => {
    const list: Update[] = await fetch('updates.json', {cache: 'no-store'})
      .then(r => r.json())
      .catch(() => []);
    const mods = await Promise.all(
      FILES.map(f =>
        fetch(f, {method: 'HEAD', cache: 'no-store'})
          .then(r => r.headers.get('Last-Modified'))
          .catch(() => '')
      )
    );
    return {list, v: (list[0] || {}).v || '', key: (list[0] || {}).v + '|' + mods.join('|')};
  };
  const check = async () => {
    const cur = await now();
    if (!base) {
      base = cur;
      window.BUILD = cur.v;
      return;
    }
    if (cur.key === base.key || cur.key === skip) return;
    const fresh = cur.list.slice(
      0,
      Math.max(
        0,
        cur.list.findIndex(u => u.v === base?.v)
      )
    );
    const items = fresh.length ? fresh.flatMap(u => u.changes) : ['Internal game changes'];
    box.innerHTML =
      '<b id="updT" class="am">Update available' +
      (cur.v !== base.v ? ' · ' + cur.v : '') +
      '</b>' +
      '<ul>' +
      items.map(c => '<li>' + c.replace(/</g, '&lt;') + '</li>').join('') +
      '</ul>' +
      '<div class="mu">Your game and race carry on where they were.</div>' +
      '<div class="row"><button class="cta" id="updGo">UPDATE</button><button class="ib" id="updNo">LATER</button></div>';
    box.hidden = false;
    $('updGo').onclick = () => location.reload();
    $('updNo').onclick = () => {
      skip = cur.key;
      box.hidden = true;
    };
  };
  check();
  setInterval(check, 20000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) check();
  });
})();
