import {$} from './data';
// Update notice: compares the updates.json version (and the game files' dates) with the loaded one.
// A page that reloaded by itself already runs the new version: it says what changed since the last one seen.
// Reloading loses nothing: the game is saved on pagehide and real time is recalculated on return.
(() => {
  const FILES = ['index.html', 'terrain.js'], // a new build changes index.html (hashed script names)
    SEEN = 'pe-upd', // the last version whose changes were read, or the first one loaded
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
  /** The notice, with what is new since version `from`; `loaded` = the page already runs it. */
  const show = (cur: {list: Update[]; v: string; key: string}, from: string, loaded: boolean) => {
    const fresh = cur.list.slice(
      0,
      Math.max(
        0,
        cur.list.findIndex(u => u.v === from)
      )
    );
    const items = fresh.length ? fresh.flatMap(u => u.changes) : ['Internal game changes'];
    box.innerHTML =
      `<b id="updT" class="am">${loaded ? 'Game updated' : 'Update available'}` +
      (cur.v !== from ? ' · ' + cur.v : '') +
      '</b>' +
      '<ul>' +
      items.map(c => '<li>' + c.replace(/</g, '&lt;') + '</li>').join('') +
      '</ul>' +
      '<div class="mu">Your game and race carry on where they were.</div>' +
      `<div class="row"><button class="cta" id="updGo">${loaded ? 'OK' : 'UPDATE'}</button>` +
      (loaded ? '</div>' : '<button class="ib" id="updNo">LATER</button></div>');
    box.hidden = false;
    $('updGo').onclick = () => {
      localStorage.setItem(SEEN, cur.v);
      if (loaded) box.hidden = true;
      else location.reload();
    };
    if (!loaded)
      $('updNo').onclick = () => {
        skip = cur.key;
        box.hidden = true;
      };
  };
  const check = async () => {
    const cur = await now();
    if (!base) {
      base = cur;
      window.BUILD = cur.v;
      const seen = localStorage.getItem(SEEN);
      if (!seen) localStorage.setItem(SEEN, cur.v);
      else if (cur.v && seen !== cur.v) show(cur, seen, true);
      return;
    }
    if (cur.key !== base.key && cur.key !== skip) show(cur, base.v, false);
  };
  check();
  setInterval(check, 20000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) check();
  });
})();
