import {$} from './data';
// Update notice: compares the updates.json version with the loaded one.
// A page that reloaded by itself already runs the new version: it says what changed since the last one seen.
// Reloading loses nothing: the game is saved on pagehide and real time is recalculated on return.
(() => {
  const SEEN = 'pe-upd', // the last version whose changes were read, or the first one loaded
    box = document.getElementById('upd') as HTMLElement;
  type Update = {v: string; changes: string[]};
  type News = {list: Update[]; v: string};
  let base: News | null = null,
    skip = '';
  const now = async (): Promise<News | null> => {
    const list: Update[] = await fetch('updates.json', {cache: 'no-store'})
      .then(r => r.json())
      .catch(() => []);
    return list[0]?.v ? {list, v: list[0].v} : null;
  };
  /** The notice, with what is new since version `from`; `loaded` = the page already runs it. */
  const show = (cur: News, from: string, loaded: boolean) => {
    const fresh = cur.list.slice(
      0,
      Math.max(
        0,
        cur.list.findIndex(u => u.v === from)
      )
    );
    const items = fresh.length ? fresh.flatMap(u => u.changes) : cur.list[0].changes; // (from a version no longer in the list)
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
        skip = cur.v;
        box.hidden = true;
      };
  };
  const check = async () => {
    const cur = await now();
    if (!cur) return; // no answer (offline, asleep, the server restarting) is not an update
    if (!base) {
      base = cur;
      window.BUILD = cur.v;
      const seen = localStorage.getItem(SEEN);
      if (!seen) localStorage.setItem(SEEN, cur.v);
      else if (seen !== cur.v) show(cur, seen, true);
      return;
    }
    if (cur.v !== base.v && cur.v !== skip) show(cur, base.v, false);
  };
  check();
  setInterval(check, 20000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) check();
  });
})();
