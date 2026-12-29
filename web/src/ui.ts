import {
  $,
  AIRLINES,
  CHASSIS,
  CLASSES,
  DRIVERS,
  freshH,
  skill,
  tiredOf,
  type Skills,
  ICON,
  tripLeg,
  customs,
  KITS,
  LIC,
  LIVERIES,
  PRESETS,
  RACE,
  RAT,
  RULES,
  STEPS,
  TRUCKS,
  airLeg,
  chassisOf,
  esc,
  fmt,
  km0,
  siteApKm,
  legsOf,
  apAt,
  apFrom,
  apTo,
  fromAps,
  toAps,
  guessKm,
  townOf,
  KM,
  CIRCUIT,
  road,
  type Base,
  modes,
  plan,
  truckLeg,
  TRAFFIC,
  traffic,
  roadsOf,
  legEnds,
  isRaceStep,
  stepNo,
  stepsOf,
  transParts
} from './data';
import {
  G,
  MULT,
  R,
  canStep,
  driverOf,
  entryCost,
  hm,
  isNight,
  kitObj,
  licLevel,
  lineupError,
  persist,
  persistState,
  raceMs,
  save,
  sebClock,
  setSave,
  setWk,
  shipCost,
  wkNow
} from './save';
import {
  FORM,
  begun,
  cautionAt,
  flagText,
  pitsText,
  yellowSpots,
  drv,
  gridNow,
  jumpTrip,
  lapClock,
  lifeOf,
  prizeFor,
  queue,
  raining,
  renderResults,
  sendCargo,
  skipWeekend,
  standings,
  tankOf,
  toPaddock
} from './sim';
import {GFX, MODEL, PTS, TRACK, VIS, paintPlayer, pitNow, trackPoint2D, setGfx, zone2D} from './track';
import {SND, SOUND_GROUPS, setSnd} from './sound';
import {buildRoute, goTo, raceOn} from './globe';
import {renderAll, renderVM} from './main';
import {BRONZE_MIN, bronzeTime, forecast, fuelLaps, rivals, setOrder, stintLaps, type Car, type Order} from './race';
import {topView} from './topview';
import {
  COMES_OFF,
  DAMAGE_PACE,
  MECH,
  HANGS,
  LEARN_H,
  PACES,
  PART,
  PREP,
  QUALI,
  sparesText,
  SC_LAP,
  SESSIONS,
  SC_SAVE,
  TYRES,
  tyresOf
} from './rules';
import {flyCam, nextFlyCam, siteMsg, siteTurn} from './site';
import {intro as isIntro} from './save';
/* ================= interface: top-left buttons ================= */
export function renderIcons() {
  const btn = (id: string, ic: string, label: string, on: boolean) =>
    `<button class="ib ${on ? 'on' : ''}" data-ib="${id}" aria-label="${label}">${ICON[ic]}<span>${label}</span></button>`;
  $('ibs').innerHTML =
    (isIntro() ? '' : btn('menu', 'menu', 'MENU', G.menu === 'menu')) + // no TEAM button: it is a tile in the menu
    (G.phase === 'arrived' || G.phase === 'results' ? btn('world', 'world', 'WORLD', G.view === 'globe') : ''); // the circuit only once the car is there; no world during a race
  document.querySelectorAll<HTMLElement>('[data-ib]').forEach(
    (b: HTMLElement) =>
      (b.onclick = () => {
        const k = b.dataset.ib!;
        if (k === 'menu' || k === 'team') G.menu = G.menu === k ? '' : k;
        if (k === 'world') ((G.view = G.view === 'globe' ? 'track' : 'globe'), (G.garage = ''));
        renderAll();
      })
  );
  renderMenu();
}
const CREDITS =
  'Earth imagery: NASA Earth Observatory, Blue Marble (public domain) · Base city map (buildings, land cover, water, airport layout, roads): © Overture Maps Foundation (ODbL and CDLA Permissive 2.0), including © OpenStreetMap contributors, ESA WorldCover, Microsoft and Google Open Buildings · Countries and coastlines: Natural Earth (public domain), via world-atlas · Airports: OurAirports (public domain) · Cities: Natural Earth (public domain) · Road routes: OSRM on © OpenStreetMap contributors · Sebring layout: drawn from the circuit map · Elevation: 3DEP, GMTED2010 and SRTM, courtesy of the U.S. Geological Survey; Terrain Tiles accessed from registry.opendata.aws/terrain-tiles · Forest, dry grass and sand classified from USDA NAIP orthoimagery (USGS The National Map, public domain) · Track, pit lane, airport runways, roads, water and buildings: © OpenStreetMap contributors (ODbL) · Car models from Sketchfab, simplified and recoloured. GTP: "Cadillac V Series R" by MattDoesBlender, "BMW M Hybrid V8" by vecarz, "2024 Lamborghini SC63 LMDH" by Ddiaz Design (CC BY 4.0), "Acura ARX-06" by vecarz (CC BY-NC 4.0), "2023 Porsche 963 LMDh Racecar No.5" by Ddiaz Design (CC BY-NC-SA 4.0). LMP2: "KatAttak KA01 LMP2 Prototype Full" by mosigana (CC BY 4.0). GT: "2025 BMW M4 GT3 EVO G82" by Ddiaz Design, "Porsche 992 GT3 R Rexy Skeleton", "Mustang GT3 #77", "Mercedes-AMG GT3 Red Bull Racing" and "Ferrari 296 GT3 Verstappen.com Racing" by VTX (CC BY-NC-SA 4.0). Simplified CC BY-NC-SA models are shared under the same licence · Sounds: engines made by the game; recordings from Freesound and the Internet Archive (radio aporee), trimmed, filtered and looped. "metal side impacts hollow", "metal thump" and "metal screech and scraping" by Halleck, "A car approaching, braking on gravel, shutting down, Ford Mustang" by YleArkisto, "replacing_gas_nozzle" by joedeshon and "Fire truck recorded from driver’s seat" by Work With Sounds / Torsten Nilsson, via Wikimedia Commons (CC BY 4.0), "AMBIENT - Rain - On Pavement (LOOP)" by Arctura, "drain_loop" by PhreaKsAccount, "Heavy_impact_plastic" by MaxDemianAGL and "Kendale Lakes, FL, USA - Severe Rainstorm passing" by shadowline (CC BY 3.0); the others are CC0 or public domain · Live weather: Open-Meteo.com (CC BY 4.0), from NOAA GFS and other national weather services';
function menuStatus() {
  if (G.phase === 'race' && R)
    return `Racing at Sebring · P${standings(R.me.cls).indexOf(R.me) + 1} in ${esc(R.me.cls)} · hour ${(Math.max(0, R.t) / 3600).toFixed(1)} of 12`;
  if (G.phase === 'trip' && G.trip)
    return `Car on its way to Sebring · ${Math.round(G.trip.p * 100)} % · ${hm(Math.max(0, G.trip.hours * 3600 * (1 - G.trip.p)))} left`;
  if (G.phase === 'arrived')
    return `Car at Sebring · race in ${hm(Math.max(0, (G.wk ? G.wk.start - wkNow() : 0) / 1000))}`;
  if (G.phase === 'results') return 'Race finished · results in the side panel';
  return save.base
    ? `${isRaceStep(G.step) ? 'Races' : 'At your base in ' + esc(save.base.n)} · step ${stepNo(G.step)} of ${stepsOf(G.step).length}: ${STEPS.find(x => x[0] === G.step)?.[1]}`
    : save.team
      ? 'New team · pick your base on the map'
      : 'New game · found your team';
}
function renderMenu() {
  // centred modal in the Pocket Pilots style: status, 4×2 grid, restart (tap twice), build
  const m = $('menu');
  m.hidden = !G.menu;
  if (!G.menu) return void (m.dataset.k = ''); // reopened: from the top
  const top = (t: string, back?: boolean) =>
    `<div class="top">${back ? `<button class="x" data-m="menu" aria-label="Back">${ICON.back}</button>` : ''}<b id="mT">${t}</b><button class="x" data-m="" aria-label="Close">${ICON.close}</button></div>`;
  let h;
  if (G.menu === 'team') {
    const lv = licLevel(),
      next = LIC[lv + 1];
    h =
      top('Team', true) +
      `<div class="hd"><span class="code">${save.base ? esc(save.base.n) : '—'}</span><span class="nm">${esc(save.team || 'Your team')}</span><span class="money">${fmt(save.money)}</span></div>
      ${save.boss ? `<div class="rl"><span>Team principal</span><b>${esc(save.boss)}</b></div>` : ''}<div class="rl"><span>Licence</span><b>${LIC[lv].name}</b></div><div class="rl"><span>Points</span><b>${save.points}</b></div>
      ${next ? `<div class="prog"><i style="width:${Math.min(100, (save.points / next.pts) * 100)}%"></i></div><div class="js">${next.pts - save.points} points to the ${next.name} licence</div>` : '<div class="js">Top licence: you can race in GTP.</div>'}`;
  } else if (G.menu === 'options') {
    h =
      top('Options', true) +
      `<button class="mb" id="mUnlock">${G.unlock ? '☑' : '☐'} Unlock all classes <span class="js">(test mode)</span></button>
      <button class="mb" id="mDev">${G.dev ? '☑' : '☐'} Time ×60 <span class="js">(testing only; the game runs in real time)</span></button>
      <div class="grp" style="color:var(--amber)">GRAPHICS</div>
      <button class="mb" id="mShadow">${GFX.shadows ? '☑' : '☐'} Shadows <span class="js">(off: smoother on slow computers)</span></button>
      <button class="mb" id="mFps">${GFX.fps ? '☑' : '☐'} Show FPS <span class="js">(frames a second, top right)</span></button>
      <div class="grp" style="color:var(--amber)">SOUND</div>
      <button class="mb" id="mSound">${SND.on ? '☑' : '☐'} Sound</button>
      ${SOUND_GROUPS.map(k => `<label class="vol${k === 'master' ? '' : ' sub'}"><span>${k[0].toUpperCase() + k.slice(1)}</span><input type="range" min="0" max="1" step="0.05" value="${SND[k]}" data-vol="${k}" ${SND.on ? '' : 'disabled'} /></label>`).join('')}`;
  } else if (G.menu === 'credits') {
    h =
      top('Credits', true) +
      `<p class="js" style="margin:0">Prototype. Teams, drivers and brands are fictional. Everything runs in real time and keeps going with the page closed.</p>
      <div class="grp" style="color:var(--amber)">WHERE THE WORLD COMES FROM</div><p class="js" style="margin:0">${CREDITS}</p>`;
  } else {
    const pad = G.phase !== 'paddock',
      trip = G.phase === 'trip' && G.trip ? Math.round(G.trip.p * 100) + '%' : '';
    const tile = (k: string, ic: string, n: string, dis?: boolean, badge?: string) =>
      `<button class="mt" data-mt="${k}" ${dis ? 'disabled' : ''}>${badge ? `<i>${badge}</i>` : ''}${ICON[ic].startsWith('<svg') ? ICON[ic] : `<svg viewBox="0 0 20 20">${ICON[ic]}</svg>`}<span>${n}</span></button>`;
    h =
      top('Menu') +
      `<div class="mst">${menuStatus()}</div><div class="mg">` +
      tile('team', 'team', 'TEAM') +
      tile('garage', 'garage', 'GARAGE', G.phase === 'race') +
      tile('classes', 'car', 'CLASSES', pad || !canStep('class')) +
      tile('drivers', 'wheel', 'DRIVERS', pad || !canStep('drivers')) +
      tile('races', 'flag', 'RACES', pad || !canStep('entry')) +
      tile('setup', 'wrench', 'SETUP', G.phase !== 'arrived') +
      tile('world', 'world', 'WORLD', G.phase === 'race', trip) +
      tile('options', 'gear', 'OPTIONS') +
      tile('credits', 'info', 'CREDITS') +
      `</div><button class="cta" data-m="" style="min-height:48px">BACK TO THE GAME</button>
      <button class="mdanger" id="mReset">${G.armReset ? 'Tap again to restart · 150,000 cr, no points' : 'Restart game… tap twice'}</button>
      <div class="mfoot"><span>Build ${esc(window.BUILD || '—')}</span><button data-m="">Close menu</button></div>`;
  }
  // keep the scroll when the same page redraws (a toggle, restart armed), not when it changes
  const y = m.dataset.k === G.menu ? m.firstElementChild?.scrollTop || 0 : 0;
  m.innerHTML = `<div class="pn mm" role="dialog" aria-modal="true" aria-labelledby="mT">${h}</div>`;
  m.dataset.k = G.menu;
  m.firstElementChild!.scrollTop = y;
  m.onclick = (e: Event) => {
    if (e.target === m) {
      G.menu = '';
      G.armReset = 0;
      renderAll();
    }
  };
  m.querySelectorAll('[data-m]').forEach(
    (b: HTMLElement) =>
      (b.onclick = () => {
        G.menu = b.dataset.m!;
        G.armReset = 0;
        renderAll();
      })
  );
  m.querySelectorAll('[data-mt]').forEach(
    (b: HTMLElement) =>
      (b.onclick = () => {
        const k = b.dataset.mt!;
        if (k === 'team' || k === 'options' || k === 'credits') G.menu = k;
        else if (k === 'garage') ((G.menu = ''), (G.garage = 'car'));
        else if (k === 'world') {
          G.garage = '';
          G.menu = '';
          G.view = 'globe';
        } else {
          G.menu = '';
          G.garage = '';
          G.part = 0;
          if (k !== 'setup')
            G.step = k === 'classes' ? 'class' : k === 'drivers' ? 'drivers' : G.entered ? 'transport' : 'entry';
        }
        renderAll();
      })
  );
  if ($('mUnlock'))
    $('mUnlock').onclick = () => {
      G.unlock = !G.unlock;
      if (!G.unlock && CLASSES[G.cls].lic > licLevel()) G.cls = 'GTD';
      renderAll();
    };
  if ($('mShadow'))
    $('mShadow').onclick = () => {
      setGfx('shadows', !GFX.shadows);
      renderAll();
    };
  if ($('mFps'))
    $('mFps').onclick = () => {
      setGfx('fps', !GFX.fps);
      renderAll();
    };
  if ($('mSound'))
    $('mSound').onclick = () => {
      setSnd('on', !SND.on);
      renderAll();
    };
  m.querySelectorAll('[data-vol]').forEach(
    (i: HTMLInputElement) => (i.oninput = () => setSnd(i.dataset.vol as (typeof SOUND_GROUPS)[number], +i.value))
  );
  if ($('mDev'))
    $('mDev').onclick = () => {
      const was = MULT();
      if (G.wk) setWk(wkNow()); // before the speed changes
      G.dev = !G.dev;
      if (R && !R.done) R.startMs = Date.now() - (R.t * 1000) / MULT();
      if (G.trip) {
        const el = (Date.now() - G.trip.startMs) * was;
        G.trip.startMs = Date.now() - el / MULT();
      }
      persistState();
      renderAll();
    };
  if ($('mReset'))
    $('mReset').onclick = () => {
      if (!G.armReset) {
        G.armReset = Date.now();
        setTimeout(() => {
          if (G.armReset && Date.now() - G.armReset >= 3000) {
            G.armReset = 0;
            renderMenu();
          }
        }, 3000);
        return renderMenu();
      }
      G.armReset = 0;
      setSave({money: 150000, points: 0, base: null, team: '', boss: ''});
      persist();
      buildRoute();
      G.menu = '';
      queue.length = 0;
      $('prompt').hidden = true;
      toPaddock();
    };
}

/* ================= interface: side panel ================= */
export function header(code: string, name: string, money: string, sub: string) {
  return `<div class="hd"><span class="code">${code}</span><span class="nm">${name}</span><span class="money">${money}</span></div><div class="sub">${sub}</div>`;
}
/** A job-list row: tag + title (em) + subtitle, price, chips; sel/dis/static change the look, data = attributes. */
export type Row = {
  tag?: string;
  tg?: string; // no tg: no tag box on the left
  t: string;
  em?: string;
  s?: string;
  p?: string;
  ps?: string;
  ch?: string[][];
  sel?: boolean;
  dis?: boolean;
  static?: boolean;
  data?: string;
};
export function rowHTML(o: Row) {
  return `<button class="jr ${o.sel ? 'sel' : ''} ${o.static ? 'static' : ''} ${o.tg ? '' : 'notg'}" ${o.data || ''} ${o.dis ? 'disabled' : ''}>
    ${o.tg ? `<span class="tg ${o.tag}">${o.tg}</span>` : ''}
    <span><span class="jt">${o.t}${o.em ? `<em>${o.em}</em>` : ''}</span><br><span class="js">${o.s || ''}</span></span>
    <span class="jp">${o.p || ''}${o.ps ? `<small>${o.ps}</small>` : ''}</span>
    ${o.ch && o.ch.length ? `<span class="chips">${o.ch.map(([k, x]) => `<span class="ch ${k}">${x}</span>`).join('')}</span>` : ''}</button>`;
}
/** A driver's skills as chips: green = strong, red = weak. */
const skillChips = (d: Skills) =>
  (['night', 'rain', 'stamina'] as const).map(k => {
    const v = skill(d, k);
    return [v > 3 ? 'g' : v < 3 ? 'r' : 'mu', `${k[0].toUpperCase() + k.slice(1)} ${v}/5`];
  });
/** Where the cargo set off: the base's code by road, the departure airport by air. */
const tripFrom = () => (G.trans?.kind === 'air' ? apFrom(save.base!) : save.base!.code);
/** A truck leg's road routes (OSRM alternatives) with their traffic: the player picks one (G.rt). Hidden while routing
    or if it failed. */
function routeRows(b: Base, i: number) {
  const [f, t] = legEnds(b, G.mode, i),
    rs = roadsOf(f, t);
  if (!rs || rs === 'wait') return '';
  const pick = Math.min(G.rt[i] || 0, rs.length - 1);
  return rs
    .map((r, j) => {
      const tf = TRAFFIC[traffic(r, f)];
      return rowHTML({
        tag: 't-green',
        tg: 'ROUTE ' + (j + 1),
        t: `${km0(r.km)} · ${tf.n} traffic`,
        s: rs.length > 1 ? (j ? 'alternative route' : 'fastest route') : 'the only road route',
        ps: hm((r.km / 80) * (1 + tf.jam) * 3600) + ' at the wheel',
        sel: pick === j,
        data: `data-rt="${i}:${j}"`,
        ch: [[tf.c, tf.jam ? `+${Math.round(tf.jam * 100)} % driving time` : 'no hold-ups']]
      });
    })
    .join('');
}
/** By air: the departure airports near the base (from) or the arrival ones near the circuit, each with its truck km
    (real road once OSRM answers) and the flight. */
function apRows(b: Base, from: boolean) {
  const pickd = from ? apFrom(b) : apTo(),
    home = b.site || b;
  return (
    `<div class="grp">${from ? 'Departure airport · near your base' : 'Arrival airport · near Sebring'}</div>` +
    (from ? fromAps(b) : toAps())
      .map(code => {
        const at = apAt(code),
          r = from ? road(home, at) : road(at, CIRCUIT),
          km = r && r !== 'wait' ? r.km : guessKm(b, code, from),
          fly = KM(from ? at : apAt(apFrom(b)), from ? apAt(apTo()) : at);
        return rowHTML({
          tag: 't-blue',
          tg: from ? 'FROM' : 'TO',
          t: esc(code),
          em: esc(townOf(code, at).n),
          s: `${km0(km)} by truck ${from ? 'from your base' : 'to Sebring'} · ${km0(fly)} flight`,
          sel: pickd === code,
          data: `data-ap="${from ? 'f' : 't'}:${code}"`
        });
      })
      .join('')
  );
}
/** Redraws the side panel keeping the list's scroll, unless the phase or the tab (step, class) changed. */
export function setSide(html: string) {
  const side = $('side'),
    key = () => G.phase + (side.querySelector('.tabs .on')?.textContent || ''),
    k0 = key(),
    y = side.querySelector('.list')?.scrollTop || 0;
  side.innerHTML = html;
  queueMicrotask(() => {
    // after the caller fills the list (the city search fills it after this)
    const l = side.querySelector('.list');
    if (l && key() === k0) l.scrollTop = y;
  });
}
/** Race: opens the pit wall in the side panel or folds it away. */
function openWall(open: boolean) {
  G.wall = open;
  G.wallStop = -1;
  renderSide();
  renderRaceUI();
  renderVM();
}
export function renderSide() {
  const side = $('side'),
    t = $('sideT'),
    race = G.phase === 'race',
    off = race ? !G.wall : G.sideOff,
    intro = !race && isIntro(); // new game: a card over the turning car, then the side panel over the globe
  side.hidden = off && !intro;
  t.hidden = intro || (race && off && innerWidth <= 760); // phones in a race: the HUD sits there, its buttons open the panel
  t.textContent = innerWidth > 760 ? (off ? '‹' : '›') : off ? '˄' : '˅'; // phones: the panel is at the bottom
  t.ariaLabel = off ? 'Show the panel' : 'Hide the panel';
  if (race) {
    t.onclick = () => openWall(!G.wall);
    if (G.wall) renderWall();
    return;
  }
  t.onclick = () => {
    G.sideOff = !G.sideOff;
    renderAll();
  };
  side.classList.toggle('intro', intro);
  if (G.garage) return renderGarage();
  if (G.phase === 'results') return renderResults();
  const lv = G.unlock ? 2 : licLevel(),
    base = save.base!; // ponytail: only read in the steps that need a base (canStep)
  let list = '',
    tabs = '';
  if (G.phase === 'paddock') {
    // this screen's steps only (team setup or races); Team is named once, on the intro card
    tabs = `<div class="tabs steps">${stepsOf(G.step)
      .map(
        ([k, n], i) =>
          `<button data-step="${k}" class="${G.step === k ? 'on' : ''}" ${canStep(k) ? '' : 'disabled'}>${i + 1} ${n}</button>`
      )
      .join('')}</div>`;
    if (G.step === 'team')
      list = `<div class="grp">Team principal · first name and surname</div><input id="tBoss" class="bq" maxlength="40" autocomplete="off" placeholder="e.g. Alex Morgan" value="${esc(save.boss)}">
      <div class="grp">Team name</div><input id="tName" class="bq" maxlength="30" autocomplete="off" placeholder="e.g. Morgan Motorsport" value="${esc(save.team)}">`;
    else if (G.step === 'base')
      list = !G.site
        ? basePicker()
        : `<div class="grp">Base city · tap the map to place your facilities · drag to orbit, right-drag or Shift to pan, scroll to zoom</div>${rowHTML(
            {
              static: true,
              t: esc(base.n),
              em: esc(base.cc),
              s: `nearest large airport ${esc(base.ap)} · ${km0(base.apKm)} by truck`
            }
          )}${rowHTML({
            static: true,
            t: 'Facilities',
            s: siteMsg
              ? `<span class="am">${esc(siteMsg)}</span>`
              : base.site
                ? `${km0(siteApKm(base))} from ${esc(base.ap)} in a straight line · tap elsewhere to move them`
                : 'tap free ground (no building, road, water or airport) where your team will work'
          })}${
            base.site ? rowHTML({t: 'Turn facilities', s: '15° at a time · or A / D keys', data: 'data-siteturn'}) : ''
          }${rowHTML({t: 'Change city', s: 'back to the globe', data: 'data-recity'})}`;
    else if (G.step === 'class') {
      // three parts, one at a time (Continue goes through them): the class, its chassis, the livery
      tabs += subTabs(CLASS_PARTS);
      const parts = [
        Object.entries(CLASSES)
          .map(([k, c]) =>
            rowHTML({
              tag: c.tag,
              tg: c.short,
              t: k,
              em: c.lic ? 'LIC. ' + LIC[c.lic].name.toUpperCase() : '',
              s: c.desc,
              p: fmt(c.fee),
              ps: 'prizes ×' + c.mult,
              sel: G.cls === k,
              dis: c.lic > lv,
              data: `data-c="${k}"`,
              ch: [[c.lic > lv ? 'r' : 'g', c.lic > lv ? 'Requires ' + LIC[c.lic].name + ' licence' : RULES[k]]]
            })
          )
          .join(''),
        `<div class="grp">${esc(G.cls)} chassis · ${CHASSIS[G.cls].length > 1 ? 'small trade-offs, same overall speed' : 'spec class, the same car for all'}</div>` +
          CHASSIS[G.cls]
            .map((h, i) => {
              const pc = (x: number, w: string) =>
                  x === 1
                    ? ''
                    : `${x < 1 ? '+' : '−'}${Math.abs(100 - x * 100)
                        .toFixed(2)
                        .replace(/0$/, '')}% ${w}`,
                k = (x: number, w: string) => (x === 1 ? '' : `${w} ×${x}`),
                txt = [pc(h.pace, 'pace'), k(h.tyre, 'tyres'), k(h.fuel, 'fuel')].filter(Boolean).join(' · ');
              return rowHTML({
                tag: CLASSES[G.cls].tag,
                tg: i + 1 + '/' + CHASSIS[G.cls].length,
                t: h.name,
                s: txt || 'Reference car: no extra advantages or risks',
                sel: chassisOf(G) === h,
                data: `data-car="${i}"`,
                ch: h.fail === 1 ? [] : [[h.fail < 1 ? 'g' : 'r', 'Failures ×' + h.fail]]
              });
            })
            .join(''),
        `<div class="grp">Livery · your car's colour, no effect on speed</div>` +
          LIVERIES.map((l, i) =>
            rowHTML({
              tag: CLASSES[G.cls].tag,
              tg: 'PAINT',
              t: l.n,
              s: `<span style="display:inline-block;width:10px;height:10px;background:${l.c};margin-right:6px"></span>car colour`,
              sel: G.livery === i,
              data: `data-l="${i}"`
            })
          ).join('')
      ];
      list = parts[G.part];
    } else if (G.step === 'drivers') {
      const err = lineupError(
        G.cls,
        G.picks.map(i => DRIVERS[i].r)
      );
      list =
        `<div class="bar2"><span>${esc(G.cls)}: ${RULES[G.cls]}</span><span class="${err ? '' : 'gr'}">${G.picks.length}/3</span></div>` +
        `<div class="grp">Skills from 1 to 5 · stamina: how long they stay fast at the wheel · one more point every ${LEARN_H} h of racing</div>` +
        DRIVERS.map((d, i) => {
          const r = RAT[d.r],
            up = save.drivers?.[d.n]?.up,
            n = up ? up.night + up.rain + up.stamina : 0; // points won with the team
          return rowHTML({
            tag: r.tag,
            tg: r.s,
            t: d.n,
            s: `${d.r} · ${d.from}` + (n ? ` · +${n} with you` : ''),
            p: r.cost < 0 ? '+' + fmt(-r.cost) : fmt(r.cost),
            ps: r.cost < 0 ? 'sponsorship' : 'per race',
            sel: G.picks.includes(i),
            data: `data-d="${i}"`,
            ch: skillChips(driverOf(i))
          });
        }).join('');
    } else if (G.step === 'entry') {
      const k = CLASSES[G.cls];
      list =
        `<div class="grp">Race calendar · enter a race</div>` +
        rowHTML({
          static: true,
          sel: true,
          tag: 't-amber',
          tg: 'IMSA',
          t: '12 Hours of Sebring',
          em: 'Sebring, Florida',
          s: `${esc(G.cls)} · ${k.cars} cars · 12 h in real time · prizes ×${k.mult}`,
          p: fmt(k.fee),
          ps: 'entry fee',
          ch: [G.entered ? ['g', 'Entered'] : ['a', 'Not entered yet']]
        }) +
        `<div class="grp">Your drivers · paid with the entry</div>` +
        G.picks
          .map(i => {
            const d = DRIVERS[i],
              r = RAT[d.r];
            return rowHTML({
              static: true,
              tag: r.tag,
              tg: r.s,
              t: d.n,
              s: d.r,
              p: r.cost < 0 ? '+' + fmt(-r.cost) : fmt(r.cost)
            });
          })
          .join('');
    } else if (G.step === 'kit') {
      list =
        `<div class="grp">What you take to Sebring · what breaks and has no spare stays broken to the flag; dents need none</div>` +
        KITS.map(k =>
          rowHTML({
            tag: 't-grey',
            tg: k.id.toUpperCase(),
            t: k.n,
            s: `Spares: ${sparesText(k.spares)}`,
            p: fmt(k.cost),
            sel: G.kit === k.id,
            data: `data-k="${k.id}"`
          })
        ).join('');
    } else {
      // parts, one at a time like Class (Continue goes through them): road or air, then one part per leg to hire
      const ms = modes(base);
      if (!ms.includes(G.mode) && ms.length === 1) {
        G.mode = ms[0];
        G.co = [];
        G.rt = [];
      }
      const parts = transParts();
      G.part = Math.min(G.part, parts.length - 1);
      tabs += subTabs(parts.map(p => p[0]));
      const [, leg, what] = parts[G.part];
      list = !G.part
        ? `<div class="grp">How does the car travel to Sebring? · the trip takes real hours</div>` +
          ms
            .map(m =>
              rowHTML({
                tag: m === 'air' ? 't-blue' : 't-green',
                tg: m === 'air' ? 'AIR' : 'ROAD',
                t: m === 'air' ? 'By air' : 'By road',
                s:
                  m === 'air'
                    ? `truck to ${esc(apFrom(base))} · flight to ${esc(apTo())} · truck to Sebring · 3 companies`
                    : `${km0(legsOf(base, 'road')[0][2])} by truck · 1 company`,
                sel: G.mode === m,
                data: `data-mode="${m}"`
              })
            )
            .join('')
        : legsOf(base, G.mode).map(
            ([label, kind, km, , tr], i) =>
              // a truck leg: first where (the airport) and which road, then the company
              (what === 'route' && G.mode === 'air' ? apRows(base, i === 0) : '') +
              `<div class="grp">Leg ${i + 1} · ${esc(label)} · ${km0(km)}</div>` +
              (what === 'route'
                ? routeRows(base, i)
                : Object.keys(kind === 'road' ? TRUCKS : AIRLINES)
                    .map(id => {
                      const l = kind === 'road' ? truckLeg(id, km, TRAFFIC[tr].jam) : airLeg(id, km);
                      return rowHTML({
                        tag: 't-amber',
                        tg: kind === 'road' ? 'TRUCK' : 'PLANE',
                        t: l.v.n,
                        em: l.v.v,
                        s: `${l.v.note}${l.rest ? ' · ' + l.rest + ' h of rest' : ''}${l.stops ? ' · fuel stop' : ''} · ${Math.round(l.v.risk * 100)} % delay risk +${l.v.delay} h`,
                        p: fmt(l.cost),
                        ps: hm(l.h * 3600),
                        sel: G.co[i] === id,
                        data: `data-co="${i}:${id}"`
                      });
                    })
                    .join(''))
          )[leg];
    }
  } else {
    list =
      tripRows() +
      (G.phase === 'arrived'
        ? weekendRows() +
          `<div class="grp">Setup preset · ${begun(QUALI) ? 'fixed since qualifying' : 'can be changed until qualifying'}</div>` +
          Object.entries(PRESETS)
            .filter(([k]) => G.preset === k || !begun(QUALI))
            .map(([k, p]) =>
              rowHTML({
                tag: p.tag,
                tg: p.s,
                t: k,
                s: p.txt,
                sel: G.preset === k,
                static: begun(QUALI),
                data: begun(QUALI) ? '' : `data-p="${k}"`,
                ch: p.ch
              })
            )
            .join('')
        : `<div class="grp">Hired transport</div>` +
          G.trans!.legs.map((l, i) =>
            rowHTML({
              static: true,
              tag: l.kind === 'air' ? 't-blue' : 't-green',
              tg: l.kind === 'air' ? 'PLANE' : 'TRUCK',
              t: l.v.n,
              em: l.v.v,
              s: `Leg ${i + 1} · ${km0(l.km)}`,
              p: fmt(l.cost),
              ps: hm(l.h * 3600)
            })
          ).join(''));
  }
  const cta = ctaState();
  setSide(
    (intro
      ? '<div class="introT">NEW TEAM<span>Name your endurance team and who runs it</span></div>'
      : raceOn()
        ? header('SEB', 'Sebring', fmt(save.money), `12 h · 6.02 km · 17 turns · now ${sebClock(wkNow())}`)
        : header(
            base ? esc(base.n) : '—',
            esc(save.team || 'New team'),
            fmt(save.money),
            base ? `Base in ${esc(base.n)}, ${esc(base.cc)} · airport ${esc(base.code)}` : 'No base yet'
          )) +
      (intro ? '' : tabs) +
      `<div class="list">${list}</div>
    <div class="ft"><button class="cta" id="cta" ${cta.dis ? 'disabled' : ''}>${cta.t}<small>${cta.s}</small></button></div>`
  );
  const pick = () => {
    G.trans = plan();
    renderAll();
  };
  side.querySelectorAll('[data-step]').forEach(
    (b: HTMLElement) =>
      (b.onclick = () => {
        G.step = b.dataset.step!;
        G.site = false;
        G.part = 0;
        renderAll();
      })
  );
  side.querySelectorAll('[data-c]').forEach(
    (b: HTMLElement) =>
      (b.onclick = () => {
        if (G.cls !== b.dataset.c) G.car = 0;
        G.cls = b.dataset.c!;
        renderAll();
      })
  );
  side.querySelectorAll('[data-car]').forEach(
    (b: HTMLElement) =>
      (b.onclick = () => {
        G.car = +b.dataset.car!;
        renderAll();
      })
  );
  side.querySelectorAll('[data-d]').forEach(
    (b: HTMLElement) =>
      (b.onclick = () => {
        const i = +b.dataset.d!,
          k = G.picks.indexOf(i);
        if (k >= 0) G.picks.splice(k, 1);
        else if (G.picks.length < 3) G.picks.push(i);
        renderAll();
      })
  );
  side.querySelectorAll('[data-mode]').forEach(
    (b: HTMLElement) =>
      (b.onclick = () => {
        if (G.mode === b.dataset.mode) return;
        G.mode = b.dataset.mode!;
        G.co = [];
        G.rt = [];
        G.leg = -1;
        pick();
      })
  );
  side.querySelectorAll('[data-ap]').forEach(
    (b: HTMLElement) =>
      (b.onclick = () => {
        const [k, code] = b.dataset.ap!.split(':');
        if (k === 'f') G.apFrom = code;
        else G.apTo = code;
        G.leg = k === 'f' ? 0 : 2; // the route map frames the truck leg that changed
        G.rt[G.leg] = 0; // new ends, new routes
        pick();
      })
  );
  side.querySelectorAll('[data-rt]').forEach(
    (b: HTMLElement) =>
      (b.onclick = () => {
        const [i, j] = b.dataset.rt!.split(':');
        G.rt[+i] = +j;
        G.leg = +i; // the route map frames its leg
        pick();
      })
  );
  side.querySelectorAll('[data-co]').forEach(
    (b: HTMLElement) =>
      (b.onclick = () => {
        const [i, id] = b.dataset.co!.split(':');
        G.co[+i] = id;
        G.leg = +i; // the route map frames its leg
        pick();
      })
  );
  side.querySelectorAll('[data-k]').forEach(
    (b: HTMLElement) =>
      (b.onclick = () => {
        G.kit = b.dataset.k!;
        renderAll();
      })
  );
  side.querySelectorAll('[data-p]').forEach(
    (b: HTMLElement) =>
      (b.onclick = () => {
        G.preset = b.dataset.p!;
        renderAll();
      })
  );
  side.querySelectorAll('[data-work]').forEach(
    (b: HTMLElement) =>
      (b.onclick = () => {
        const [i, k] = b.dataset.work!.split(':');
        if (!begun(+i)) G.wk!.work[+i] = k;
        persistState();
        renderAll();
      })
  );
  const skip = side.querySelector('[data-skip]') as HTMLElement | null;
  if (skip) skip.onclick = () => skipWeekend(false);
  side.querySelectorAll('[data-part]').forEach(
    (b: HTMLElement) =>
      (b.onclick = () => {
        G.part = +b.dataset.part!;
        if (G.step === 'transport') G.leg = transParts()[G.part][1]; // the route map frames the part's leg, or the whole trip
        renderAll();
      })
  );
  side.querySelectorAll('[data-l]').forEach(
    (b: HTMLElement) =>
      (b.onclick = () => {
        G.livery = +b.dataset.l!;
        paintPlayer();
        renderAll();
      })
  );
  $('cta').onclick = cta.go;
  if ($('bq')) bindPicker();
  const st = side.querySelector('[data-siteturn]') as HTMLElement | null;
  if (st) st.onclick = () => siteTurn(1);
  const rc = side.querySelector('[data-recity]');
  if (rc)
    rc.onclick = () => {
      G.site = false;
      renderAll();
    };
  side.querySelectorAll('#tBoss, #tName').forEach(
    (el: HTMLElement) =>
      (el.oninput = () => {
        // keep the focus: refresh only the button
        save.boss = $('tBoss').value.trim();
        save.team = $('tName').value.trim();
        persist();
        const c = ctaState(),
          b = $('cta');
        b.disabled = !!c.dis;
        b.innerHTML = `${c.t}<small>${c.s}</small>`;
        b.onclick = c.go;
      })
  );
}
/* pick the base: any city in the world (Natural Earth), most populated first */
const fold = (t: string) =>
  t
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
let CITY_IDX: string[] | null = null;
const REG = new Intl.DisplayNames(['en'], {type: 'region'});
CITIES.c.forEach(c => {
  if (/^[A-Z]{2}$/.test(c[1]))
    try {
      c[1] = REG.of(c[1]) || c[1];
    } catch (e) {}
});
function basePicker() {
  return `<div class="grp">Pick your base city · any city in the world, here or on the map</div>
    <input id="bq" class="bq" type="search" placeholder="Search city or country" autocomplete="off" aria-label="Search city" value="${esc(G.q || '')}"><div id="bres"></div>`;
}
function bindPicker() {
  const q = $('bq'),
    res = $('bres');
  const show = () => {
    G.q = q.value;
    const f = fold(q.value.trim()),
      hits = [];
    CITY_IDX = CITY_IDX || CITIES.c.map(c => fold(c[0] + ' ' + c[1]));
    for (let i = 0; i < CITIES.c.length && hits.length < 30; i++) if (!f || CITY_IDX[i].includes(f)) hits.push(i);
    res.innerHTML = hits.length
      ? hits
          .map(i => {
            const c = CITIES.c[i];
            return rowHTML({
              t: esc(c[0]),
              em: esc(c[1]),
              s: `nearest large airport ${esc(c[5])} · ${km0(c[6])} by truck`,
              sel: G.cand < 0 ? !!save.base && save.base.n === c[0] && save.base.lat === c[2] : i === G.cand,
              data: `data-city="${i}"`
            });
          })
          .join('')
      : '<div class="js">No city with that name</div>';
    res
      .querySelectorAll('[data-city]')
      .forEach((b: HTMLElement) => (b.onclick = () => markBase(Number(b.dataset.city))));
  };
  q.oninput = show;
  show();
}
/** A tap on a city (map or list): the first one marks it, a second one on the same city chooses it. */
export function markBase(i: number, recenter = true) {
  if (i === G.cand) return chooseBase();
  G.cand = i;
  if (recenter) goTo(CITIES.c[i][2], CITIES.c[i][3]);
  renderAll();
}
/** The marked city becomes the base, and its 3D map opens. */
function chooseBase() {
  const c = CITIES.c[G.cand];
  G.cand = -1;
  G.site = true;
  setBase(c, false);
}
export function setBase(c: (typeof CITIES.c)[number], recenter = true) {
  // tapped on the map: the camera stays put
  save.base = {n: c[0], cc: c[1], lat: c[2], lon: c[3], road: c[4], ap: c[5], apKm: c[6], code: c[5]};
  G.trans = null;
  G.mode = '';
  G.co = [];
  G.rt = [];
  persist();
  buildRoute(recenter);
  renderAll();
}
/** GARAGE: the race car or the trip truck on the turntable and the team colour, which both wear. No effect on speed */
function renderGarage() {
  const truck = G.garage === 'truck';
  setSide(
    header('GAR', 'Garage', fmt(save.money), `${esc(save.team || 'Your team')} · colours, no effect on speed`) +
      `<div class="tabs steps"><button data-gv="car" class="${truck ? '' : 'on'}">Race car</button><button data-gv="truck" class="${truck ? 'on' : ''}">Truck</button></div>` +
      `<div class="list"><div class="grp">Livery · ${truck ? "the truck wears your car's colour" : "your car's colour, the truck wears it too"}</div>` +
      LIVERIES.map((l, i) =>
        rowHTML({
          tag: truck ? 't-green' : CLASSES[G.cls].tag,
          tg: 'PAINT',
          t: l.n,
          s: `<span style="display:inline-block;width:10px;height:10px;background:${l.c};margin-right:6px"></span>car and truck`,
          sel: G.livery === i,
          data: `data-gl="${i}"`
        })
      ).join('') +
      `</div><div class="ft"><button class="cta" id="cta">Close the garage<small>back to the game</small></button></div>`
  );
  const side = $('side');
  side.querySelectorAll('[data-gv]').forEach(
    (b: HTMLElement) =>
      (b.onclick = () => {
        G.garage = b.dataset.gv as 'car' | 'truck';
        renderAll();
      })
  );
  side.querySelectorAll('[data-gl]').forEach(
    (b: HTMLElement) =>
      (b.onclick = () => {
        G.livery = +b.dataset.gl!;
        paintPlayer();
        renderAll();
        persistState();
      })
  );
  $('cta').onclick = () => {
    G.garage = '';
    renderAll();
  };
}
const CLASS_PARTS = ['Class', 'Chassis', 'Livery'];
/** A step's parts as a sub-row of tabs (3.1, 3.2…): tap one to jump to it. */
const subTabs = (names: string[]) =>
  `<div class="tabs sub">${names
    .map(
      (n, i) => `<button data-part="${i}" class="${G.part === i ? 'on' : ''}">${stepNo(G.step)}.${i + 1} ${n}</button>`
    )
    .join('')}</div>`;
function ctaState() {
  if (G.phase === 'trip')
    return {
      t: 'Skip trip',
      s: `arrive at Sebring now · ${hm(Math.max(0, G.trip!.hours * 3600 * (1 - G.trip!.p)))} left`,
      go: jumpTrip
    };
  if (G.phase === 'arrived')
    return {
      t: 'Skip to the start',
      s: `or wait: the race starts by itself at ${sebClock(G.wk!.start)}`,
      go: () => skipWeekend(true)
    };
  const i = STEPS.findIndex(x => x[0] === G.step),
    next = STEPS[i + 1],
    go = {
      t: 'Continue',
      s: next ? `next: ${isRaceStep(next[0]) && !isRaceStep(G.step) ? 'Races' : next[1]}` : '',
      go: () => {
        G.step = next[0];
        G.part = 0;
        renderAll();
      }
    };
  const tp = transParts();
  if (G.step === 'transport' && G.part < tp.length - 1) {
    const [, leg, what] = tp[G.part],
      go = {
        t: 'Continue',
        s: 'next: ' + tp[G.part + 1][0],
        go: () => {
          G.part++;
          G.leg = tp[G.part][1]; // the route map frames the leg
          renderAll();
        }
      };
    return what === 'mode'
      ? G.mode
        ? go
        : {t: 'Pick road or air', s: 'Transport', dis: true}
      : what === 'route' || G.co[leg]
        ? go
        : {t: 'Hire a company', s: 'for this leg', dis: true};
  }
  if (G.step === 'class' && G.part < CLASS_PARTS.length - 1)
    return {
      t: 'Continue',
      s: 'next: ' + CLASS_PARTS[G.part + 1],
      go: () => {
        G.part++;
        renderAll();
      }
    };
  if (G.step === 'team')
    return !/\S+\s+\S/.test(save.boss)
      ? {t: 'Name the team principal', s: 'first name and surname', dis: true}
      : !save.team
        ? {t: 'Name your team', s: 'Team', dis: true}
        : go;
  if (G.step === 'base' && G.cand >= 0)
    return {t: `Base in ${CITIES.c[G.cand][0]}`, s: 'tap it again or here · see it and its airport', go: chooseBase};
  if (G.step === 'base')
    return !save.base
      ? {t: 'Pick your base', s: 'search it or tap a city on the map', dis: true}
      : G.site
        ? save.base.site
          ? go
          : {t: 'Place your facilities', s: 'tap the map', dis: true}
        : {
            t: 'Continue',
            s: `next: see ${save.base.n} and its airport`,
            go: () => {
              G.site = true;
              renderAll();
            }
          };
  if (G.step === 'drivers') {
    const err = lineupError(
      G.cls,
      G.picks.map(i => DRIVERS[i].r)
    );
    if (err) return {t: err, s: 'Drivers', dis: true};
  }
  if (G.step === 'entry' && !G.entered)
    return entryCost() > save.money
      ? {t: 'Not enough money', s: fmt(entryCost()) + ' needed', dis: true}
      : {t: 'Enter the race', s: `${fmt(entryCost())} · entry fee and drivers`, go: enterRace};
  if (G.step === 'transport') {
    if (save.base && legsOf(save.base, G.mode).some(l => l[3]))
      return {t: 'Calculating the route', s: 'real road distance', dis: true};
    if (!G.trans) return {t: G.mode ? 'Hire every leg' : 'Pick road or air', s: 'Transport', dis: true};
    return shipCost() > save.money
      ? {t: 'Not enough money', s: fmt(shipCost()) + ' needed', dis: true}
      : {t: 'Ship to Sebring', s: `${fmt(shipCost())} · kit and transport · ${hm(G.trans.h * 3600)}`, go: sendCargo};
  }
  return go;
}
function enterRace() {
  save.money -= entryCost();
  G.entered = true;
  G.step = 'kit';
  persist();
  persistState();
  renderAll();
}
/** Race weekend: its sessions, what the team works on in each practice and, after qualifying, the grid of the class. */
function weekendRows() {
  const w = G.wk!;
  const rows = SESSIONS.map((s, i) => {
    const over = i < w.done,
      missed = i < w.missed,
      on = !over && begun(i),
      next = i === w.done,
      clock = (h: number) => sebClock(w.start + h * 3600000).slice(0, 5);
    return (
      rowHTML({
        tag: missed ? 't-red' : over ? 't-green' : on ? 't-amber' : 't-grey',
        tg: missed ? 'MISS' : over ? 'DONE' : on ? 'LIVE' : 'NEXT',
        t: s.n,
        em: `${clock(s.from)}–${clock(s.to)}`,
        s: missed
          ? i === QUALI
            ? 'the car got here too late: last of the class on the grid'
            : 'the car got here too late'
          : i === QUALI
            ? over
              ? 'the grid is set'
              : 'one fast lap sets the grid; the preset is fixed from here'
            : `${PREP[w.work[i]].n}: ${PREP[w.work[i]].txt} in the race`,
        p: next ? 'Skip ›' : '',
        static: !next,
        data: next ? 'data-skip' : ''
      }) +
      (i < QUALI && !over && !on
        ? `<div class="tabs sub">${Object.entries(PREP)
            .map(([k, p]) => `<button data-work="${i}:${k}" class="${w.work[i] === k ? 'on' : ''}">${p.n}</button>`)
            .join('')}</div>`
        : '')
    );
  }).join('');
  let grid = '';
  if (w.done > QUALI) {
    const cars = gridNow()
        .cars.filter(c => c.cls === G.cls)
        .sort((a, b) => b.dist - a.dist),
      pole = cars[0].ql,
      grid =
        `<div class="grp">Starting grid · ${esc(G.cls)}</div>` +
        cars
          .map((c, i) =>
            rowHTML({
              static: true,
              tag: CLASSES[c.cls].tag,
              tg: 'P' + (i + 1),
              t: `#${c.num} ${esc(c.name)}`,
              s: chassisOf(c).name,
              p: c.ql ? lapClock(c.ql) : 'no time',
              ps: c.ql && i ? '+' + (c.ql - pole).toFixed(3) : '',
              sel: c.me
            })
          )
          .join('');
  }
  return `<div class="grp">Race weekend · Sebring time</div>${rows}${grid}`;
}
function tripRows() {
  if (G.phase === 'arrived')
    return rowHTML({
      static: true,
      tag: 't-green',
      tg: 'OK',
      t: 'Gear at Sebring',
      s: `${hm(G.arrival * 3600)} trip${G.extra ? ' · incident ' + fmt(G.extra) : ''}`,
      ch: [['g', 'Scrutineering passed']]
    });
  const t = G.trip!;
  return rowHTML({
    static: true,
    tag: 't-amber',
    tg: 'TRIP',
    t: G.trans!.n,
    em: tripFrom() + ' → SEB',
    s: `${customs() ? `customs ${hm(customs()!.left)} · ` : ''}${hm(Math.max(0, t.hours * 3600 * (1 - t.p)))} left · arrives ${sebClock(t.startMs + (t.hours * 3600000) / MULT())}`
  });
}

/* ================= interface: top left ================= */
export function renderTL() {
  let h = '';
  if (G.phase === 'paddock' && G.step !== 'team') {
    const HINT: Record<string, string> = {
      team: 'Name your team and its team principal',
      base: 'Pick your base city: search it or tap it on the map',
      class: 'Pick the class you will race in',
      drivers: 'Hire three drivers',
      entry: 'Enter the 12 Hours of Sebring',
      kit: 'Choose what you take to the circuit',
      transport: 'Hire the transport to Sebring'
    };
    h = `<div class="pn hint"><b>${isRaceStep(G.step) ? 'RACE' : 'TEAM'} ${stepNo(G.step)}/${stepsOf(G.step).length}</b>${G.site && G.step === 'base' ? `${esc(save.base!.n)} and its airport: look around` : HINT[G.step]}<span>${raceOn() ? 'The car stays at your base until it reaches Sebring' : 'Then choose the race you will go to'}</span></div>`;
  } else if (G.phase === 'trip') {
    const t = G.trip!,
      cu = customs(); // landed, waiting for customs: the truck leaves after
    h = `<div class="pn" id="race"><div class="rl"><b>${esc(tripFrom())} → SEB · ${esc(G.trans!.n)}</b><span>${hm(Math.max(0, t.hours * 3600 * (1 - t.p)))}</span></div><div class="prog"><i style="width:${t.p * 100}%"></i></div><div class="rl"><span class="am">${cu ? `Customs at ${esc(cu.ap)} · ${hm(cu.left)}` : `Car · gear · ${esc(kitObj().n.toLowerCase())}`}</span><span class="mu">arrives ${sebClock(t.startMs + (t.hours * 3600000) / MULT())}</span></div></div><div class="ibs">${(
      [
        ['3d', '3D', 'Follow the cargo on the map'],
        ['2d', 'ROUTE', 'The route map']
      ] as const
    )
      .map(
        ([k, s, a]) =>
          `<button class="ib ${G.tripMap === k ? 'on' : ''}" data-tm="${k}" aria-label="${a}">${k === '3d' ? `<svg viewBox="0 0 20 20">${tripLeg()?.road === false ? ICON.plane : ICON.truck}</svg>` : ICON.map}<span>${s}</span></button>`
      )
      .join(
        ''
      )}${G.tripMap === '3d' && tripLeg()?.road === false ? `<button class="ib" id="flyCam" aria-label="Change the camera">${ICON.cam}<span>${flyCam.toUpperCase()}</span></button>` : ''}</div>`;
  } else if (G.phase === 'arrived') {
    h = `<div class="pn hint"><b>${hm(Math.max(0, (G.wk ? G.wk.start - wkNow() : 0) / 1000))}</b>to the green flag · now ${sebClock(wkNow())}<span>${G.wk && G.wk.done <= QUALI ? `Next: ${SESSIONS[G.wk.done].n}, ${sebClock(G.wk.start + SESSIONS[G.wk.done].from * 3600000)}` : 'The grid is set: the race starts by itself'}</span></div>`;
  }
  // the trip card refreshes every 300 ms: swap only the card, so the 3D / ROUTE buttons under it stay put (a button
  // rebuilt between press and release loses the click)
  const card = document.getElementById('race'),
    ibs = card?.nextElementSibling as HTMLElement | null,
    sig = h.slice(h.indexOf('<div class="ibs">'));
  if (G.phase === 'trip' && card && ibs?.className === 'ibs' && ibs.dataset.sig === sig)
    card.outerHTML = h.slice(0, h.indexOf('<div class="ibs">'));
  else if (G.phase !== 'race') {
    $('tlBody').innerHTML = h;
    const n = $('tlBody').querySelector('.ibs') as HTMLElement | null;
    if (n) n.dataset.sig = sig;
  }
  const fc = document.getElementById('flyCam');
  if (fc)
    fc.onclick = () => {
      nextFlyCam();
      renderAll();
    };
  document.querySelectorAll<HTMLElement>('[data-tm]').forEach(
    e =>
      (e.onclick = () => {
        G.tripMap = e.dataset.tm!;
        renderAll();
      })
  );
}

/* ================= race HUD ================= */
const TOP = 5, // cars of each class in the tower
  ROW_H = 17, // px: a row (#tower --h)
  TOWER_H = 4 * 17 + 3 * 6 + 14, // px: its headings, gaps and edges
  RADIO_MS = 5000;
let towerOf: typeof R | null = null, // the race the tower was built for
  radio: {s?: string; t: number} = {t: 0};
/** The tower on the left, like a TV broadcast: the first TOP cars of each class. Every car has its row from the start and
    slides to its place; the ones out of the top wait, unseen, under the last one. */
const towerHTML = () =>
  `<div class="pn" id="tower">${Object.entries(CLASSES)
    .map(
      ([n, k]) =>
        `<section style="--c:${k.col}" aria-label="${esc(n)} standings"><b>${esc(n)}</b><div>${R.cars
          .filter(c => c.cls === n)
          .map(
            c =>
              `<p data-n="${c.num}"${c.me ? ' class="me"' : ''}><i></i><b>${c.num}</b><span>${esc(c.name)}</span><em></em></p>`
          )
          .join('')}</div></section>`
    )
    .join('')}</div>`;
function updateTower(rows: number) {
  const put = (e: Element, s: string) => e.textContent !== s && (e.textContent = s);
  for (const cls of Object.keys(CLASSES)) {
    const st = standings(cls),
      lead = st[0];
    st.forEach((c, i) => {
      const e = $('tower').querySelector(`[data-n="${c.num}"]`) as HTMLElement,
        gap = lead.laps + lead.dist - c.laps - c.dist,
        s = gap * CLASSES[cls].base;
      e.style.setProperty('--p', String(Math.min(i, rows)));
      e.classList.toggle('off', i >= rows);
      if (i >= rows) return;
      put(e.children[0], String(i + 1));
      put(
        e.children[3],
        c.dnf
          ? 'OUT'
          : c.pit > 0
            ? 'PIT'
            : !i
              ? 'Leader'
              : gap >= 1
                ? `+${Math.floor(gap)} L`
                : s < 60
                  ? `+${s.toFixed(1)}`
                  : `+${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`
      );
      e.children[3].className = c.dnf ? 'out' : c.pit > 0 ? 'am' : '';
    });
  }
}
export function renderRaceUI() {
  const c = R.me,
    k = CLASSES[c.cls],
    st = standings(c.cls),
    pos = st.indexOf(c) + 1,
    tank = tankOf(c);
  const y = cautionAt(R.t),
    flag = R.t < 0 ? 'Safety car' : flagText(),
    rain = raining(R.t),
    left = RACE - R.t;
  const prize = prizeFor(pos, c.dnf, c.cls)[0];
  // built once per race, then only the contents change
  if (!$('tower') || towerOf !== R) {
    $('tlBody').innerHTML =
      `<div class="pn" id="race"></div><div class="pn wx" id="wx"></div>${towerHTML()}<div class="pn radio" id="radio" role="status"></div>`;
    towerOf = R;
  }
  const tired = tiredOf(drv(c), c.cont) > 0,
    bronze = bronzeTime(c);
  $('race').innerHTML = `
    <div class="rl"><b>SEB 12 Hours of Sebring</b><span>${R.t < -FORM ? 'On the grid' : R.t < 0 ? 'Formation lap' : hm(left)} ${G.dev ? '<span class="devb">×60</span>' : ''}</span></div>
    <div class="prog"><i style="width:${(Math.max(0, R.t) / RACE) * 100}%"></i></div>
    <div class="rl"><span>${c.dnf ? 'Retired' : 'P' + pos + ' ' + esc(c.cls)} · ${c.laps} laps</span><span class="am">finish ${sebClock(raceMs(RACE))}</span></div>
    <div class="rl"><span class="am">${fmt(prize)} · ${esc(drv(c).n)}</span><span class="${tired ? 'ye' : 'mu'}">${tired ? 'tired · ' : ''}${hm(c.cont)} at the wheel</span></div>${
      bronze !== null && bronze < BRONZE_MIN && !c.dnf
        ? `<div class="rl"><span class="mu">Bronze driver’s minimum</span><span>${hm(bronze)} of 3h</span></div>`
        : ''
    }`;
  $('wx').innerHTML =
    `${sebClock(raceMs(R.t))} <span class="${flag === 'Green' ? 'gr' : 'ye'}">${flag}</span> <span class="${rain ? 'bl' : 'mu'}">${rain ? 'Rain' : 'Dry'}</span>${isNight(R.t) ? ' <span class="mu">Night</span>' : ''}${y && pitsText() ? `<div class="ye">${pitsText()}</div>` : ''}`;
  // the last radio message, for RADIO_MS
  if (R.log[0] !== radio.s) {
    radio = {s: R.log[0], t: performance.now()};
    $('radio').textContent = radio.s ?? '';
  }
  $('radio').classList.toggle('on', !!radio.s && performance.now() - radio.t < RADIO_MS);
  const segs = (f: number, cls: string) =>
    `<div class="seg ${cls}">${Array.from({length: 12}, (_, i) => `<i class="${i < Math.round(f * 12) ? 'on' : ''}"></i>`).join('')}</div>`;
  const fuelF = Math.max(0, 1 - c.fuel / tank),
    tyreF = Math.max(0, 1 - c.tyre / lifeOf(c));
  const tag = c.dnf
    ? ['t-red', 'OUT']
    : c.pit > 0
      ? ['t-amber', 'PITS']
      : R.t < 0
        ? ['t-amber', R.t < -FORM ? 'GRID' : 'FORM.']
        : y
          ? ['t-amber', 'FCY']
          : VIS.get(c)?.blue
            ? ['t-blue', 'BLUE FLAG']
            : rain
              ? ['t-blue', 'RAIN']
              : ['t-green', 'GREEN'];
  const hud: HTMLElement = $('hud');
  hud.hidden = false;
  hud.style.right = G.wall && innerWidth > 760 ? 'calc(min(440px,46vw) + 10px)' : '10px';
  // pit wall open: the clock centres between the menu button and the HUD
  if ($('wx')) $('wx').style.left = G.wall && innerWidth > 760 ? 'calc((100vw - min(440px,46vw) - 196px) / 2)' : '';
  // the buttons are built once: rebuilding them every 300 ms ate the clicks
  if (!$('bWall')) {
    hud.innerHTML = `<div id="hudN"></div><div class="icons"><button id="bWall">${ICON.wrench}<span>PIT WALL</span></button></div><div id="mini"></div>`;
    $('bWall').onclick = () => openWall(!G.wall);
  }
  $('bWall').setAttribute('aria-pressed', String(G.wall));
  const foe = R.t > 0 && !y && !c.dnf && !c.pit ? rivals(R, c).sort((a, b) => gapTo(a) - gapTo(b))[0] : null; // the closest rival
  $('hudN').innerHTML =
    `<div class="st"><span class="tg ${tag[0]}">${tag[1]}</span><span>${esc(c.preset)} · ${PACES[c.pace].n} · kit ${R.kit.body}+${R.kit.mech}${
      Object.keys(c.mech).length
        ? ` · <span style="color:var(--red)">${Object.keys(c.mech).length > 1 ? 'car' : MECH[Object.keys(c.mech)[0]].n.toLowerCase()} broken</span>`
        : c.damage
          ? ' · <span style="color:var(--red)">damage</span>'
          : ''
    }</span></div>${foe ? `<div class="js am" style="margin:4px 0 8px">${st.indexOf(foe) < pos - 1 ? `Chasing #${foe.num} for P${pos - 1}` : `#${foe.num} is chasing you`} · ${(gapTo(foe) * k.base).toFixed(1)} s</div>` : ''}
    <div class="nums"><div><b>${c.dnf ? '—' : 'P' + pos}</b><span>POS ${esc(k.short)}</span></div><div><b>${c.laps}</b><span>LAPS</span></div>
    ${stopHTML() || `<div><b>${Math.round(fuelF * 100)}%</b><span>FUEL</span>${segs(fuelF, '')}</div><div><b>${Math.round(tyreF * 100)}%</b><span>${c.wets ? 'WETS' : TYRES[c.comp].n.toUpperCase() + 'S'}</span>${segs(tyreF, tyreF < 0.12 ? 'w' : 't')}</div>`}</div>`;
  layoutRace();
  if (G.wall) renderWall();
}
/** Fits the minimap, the FPS counter, the tower and the radio message around the HUD and the view menu, so that nothing
    covers anything: a low window shows fewer cars per class. */
function layoutRace() {
  const wide = innerWidth > 760,
    hud = $('hud'),
    mini = $('mini'),
    box = (e: Element) => e.getBoundingClientRect(),
    set = (k: string, v: number) => document.body.style.setProperty(k, Math.round(v) + 'px');
  set('--hudH', hud.offsetHeight);
  mini.hidden = G.cam === 'map'; // the MAP view already is the map
  if (!mini.hidden) mini.innerHTML = miniSVG();
  const under = box(mini.hidden ? hud : mini),
    vm = box($('vmenu')),
    menuTop = vm.top - (G.cam === 'map' ? 56 : 0), // LAYOUT / CIRCLE above it
    space = innerWidth - (G.wall && wide ? $('side').offsetWidth : 0),
    dash = $('dash'),
    fpsH = $('fps').offsetHeight,
    over = (mini.hidden ? menuTop : under.top) - 8; // on a phone: what is above the minimap
  const t = box($('tower')),
    r = $('radio'),
    from = Math.max(t.right, 2) + 8; // where the radio message can start
  // your car's panel: bottom right, above the view menu if it does not fit beside it; the low one where there is no room
  // for the dials, and none where there is no room for that either. The radio message goes beside it, or above it where
  // that leaves the message too narrow
  let dashTop = 0,
    beside = true;
  dash.style.right = innerWidth - space + 10 + 'px';
  for (const size of ['', 'low', 'none']) {
    dash.className = 'pn ' + size;
    const w = dash.offsetWidth,
      floor = !wide ? over : space - 10 - w < vm.right + 8 ? menuTop - 8 : innerHeight - 12;
    dash.style.bottom = innerHeight - floor + 'px';
    dashTop = floor - dash.offsetHeight;
    beside = space - 18 - w - from >= 240;
    const clear = under.bottom + 16 + fpsH;
    if (
      wide
        ? beside
          ? dashTop > clear
          : Math.min(menuTop, dashTop) - r.offsetHeight - 16 > Math.max(clear, box($('sideT')).bottom)
        : size && dashTop > box($('race')).bottom + 16 + fpsH
    )
      break;
  }
  const fpsTop = wide ? under.bottom + 8 : (dash.offsetHeight ? dashTop - 8 : over) - fpsH;
  set('--hudB', fpsTop);
  const free = (t.right > vm.left ? menuTop - 8 : innerHeight - 10) - t.top,
    rows = Math.max(1, Math.min(TOP, Math.floor((free - TOWER_H) / (ROW_H * 4))));
  $('tower').style.setProperty('--n', String(rows));
  updateTower(rows);
  // the radio message: above the view menu, clear of the tower and of your car's panel
  const shown = wide && dash.offsetHeight,
    end = space - 10 - (shown && beside ? dash.offsetWidth + 8 : 0),
    left = Math.max(from, Math.min(space / 2 - 170, end - 340));
  r.style.left = left + 'px';
  r.style.maxWidth = Math.min(340, end - left) + 'px';
  r.style.bottom = innerHeight - (!wide ? fpsTop : shown && !beside ? Math.min(menuTop, dashTop) : menuTop) + 8 + 'px';
}
/** Laps between a car and the player's. */
const gapTo = (o: Car) => Math.abs(o.laps + o.dist - R.me.laps - R.me.dist);
/** The stop under way, job by job; '' when there is none. */
function stopHTML() {
  const c = R.me,
    s = !c.dnf && pitNow(c);
  if (!s) return '';
  const bar = (n: string, f: number) =>
      `<div class="job"><span>${n}</span><b>${f >= 1 ? 'done' : Math.floor(f * 100) + '%'}</b><div class="prog"><i style="width:${f * 100}%"></i></div></div>`,
    names = {
      fuel: 'Fuel',
      tyres: c.wets ? 'Wet tyres' : TYRES[c.comp].n + ' tyres',
      driver: `Driver: ${esc(drv(c).n)}`,
      repair: 'Repairs'
    };
  return `<div class="stop">${bar({in: 'Into the pit lane', box: 'In the box', out: 'Leaving the pits'}[s.where]!, s.f)}${s.jobs
    .map(j => bar(names[j.k], j.f))
    .join('')}<span>back on track in ${Math.ceil(c.pit)} s</span></div>`;
}
/** The lap as a circle, like the teams' screens: a car's place is its share of the lap in time, clockwise from the line
    at the top, so equal arcs are equal seconds. The hollow mark is where a stop now would put you back. */
export function ringSVG(cars: any[]) {
  const me = cars.find(c => c.me),
    live = cars.filter(c => !c.dnf),
    at = (d: number, r: number) => {
      const a = d * 2 * Math.PI;
      return [450 + Math.sin(a) * r, 360 - Math.cos(a) * r].map(x => x.toFixed(1));
    },
    lap = (c: any) => {
      const d = R && R.t < 0 ? c.dist - 1 + Math.max(0, 1 + R.t / FORM) : c.dist; // formation lap as on the layout
      return ((d % 1) + 1) % 1;
    },
    dot = (c: any) => {
      const [x, y] = at(lap(c), c.pit > 0 ? 222 : 270); // in the pits: inside the circle
      return `<circle cx="${x}" cy="${y}" r="${c.me ? 15 : 8}" fill="${c.me ? LIVERIES[G.livery].c : CLASSES[c.cls].col}"${c.me ? ' stroke="#000" stroke-width="4"' : ''}/>`;
    },
    text = (x: number | string, y: number | string, s: string, size = 17, col = '#8d98a5') =>
      `<text x="${x}" y="${y}" font-size="${size}" fill="${col}" text-anchor="middle" dominant-baseline="middle">${s}</text>`;
  let info = '';
  if (R && R.t >= 0 && !me.dnf) {
    const st = standings(me.cls).filter((c: any) => !c.dnf),
      i = st.indexOf(me),
      base = cautionAt(R.t) ? SC_LAP : CLASSES[me.cls].base,
      gap = (a: any, b: any) => {
        const g = a.laps + a.dist - b.laps - b.dist;
        return g >= 1 ? Math.floor(g) + ' L' : Math.round(g * base) + ' s';
      };
    info =
      text(450, 300, `P${i + 1}`, 54, '#e6e8eb') +
      text(450, 342, esc(me.cls)) +
      (i > 0 ? text(450, 382, `ahead #${st[i - 1].num} · ${gap(st[i - 1], me)}`) : '') +
      (st[i + 1] ? text(450, 408, `behind #${st[i + 1].num} · ${gap(me, st[i + 1])}`) : '');
    for (const c of [st[i - 1], st[i + 1]])
      if (c) info += text(...(at(lap(c), 304) as [string, string]), '#' + c.num, 15, '#e6e8eb');
    const pit = me.pit > 0 ? 0 : forecast({...R, box: R.box || {}}).stops[0]?.pit;
    if (pit) {
      const [x, y] = at(lap(me) - (pit - (cautionAt(R.t) ? SC_SAVE : 0)) / base, 270);
      info +=
        `<circle cx="${x}" cy="${y}" r="15" fill="none" stroke="${LIVERIES[G.livery].c}" stroke-width="4" stroke-dasharray="6 4"/>` +
        text(450, 446, 'dashed ring: you, after a stop now', 14);
    }
  }
  const [lx, ly] = at(0, 304);
  return `<svg viewBox="0 0 900 720" role="img" aria-label="Track circle"><circle cx="450" cy="360" r="270" fill="none" stroke="#3e4651" stroke-width="22"/><rect x="447" y="76" width="6" height="28" fill="#e6e8eb"/>${text(lx, +ly - 12, 'START')}${live
    .filter(c => !c.me)
    .map(dot)
    .join('')}${info}${me.dnf ? '' : dot(me)}</svg>`;
}
export function miniSVG(cars: any[] = R.cars, big?: boolean) {
  const me = cars.find(c => c.me),
    dots = cars
      .filter(c => !c.dnf)
      .map(c => {
        const p = trackPoint2D(c);
        return c.me ? '' : `<circle cx="${p[0]}" cy="${p[1]}" r="9" fill="${CLASSES[c.cls].col}"/>`;
      })
      .join('');
  const m = trackPoint2D(me),
    sf = PTS[0],
    line = (attr: string) => `${attr} fill="none" stroke="#f5b301" stroke-width="22"/>`,
    flags = !R
      ? ''
      : R.t >= 0 && !R.done && cautionAt(R.t)
        ? line(`<path d="${TRACK}" opacity=".55"`)
        : yellowSpots()
            .map(l => line(`<polyline points="${zone2D(l.at)}"`))
            .join('');
  return `<svg viewBox="0 0 850 690" role="img" aria-label="Circuit ${big ? 'map' : 'minimap'}"><path d="${TRACK}" fill="none" stroke="#5d6774" stroke-width="22"/>${big ? `<path d="${TRACK}" fill="none" stroke="#3e4651" stroke-width="14"/><path d="M362 525H532" stroke="#2c333d" stroke-width="8"/><rect x="${sf.sx - 3}" y="${sf.sy - 13}" width="6" height="26" fill="#e6e8eb"/>` : ''}${flags}${dots}<circle cx="${m[0]}" cy="${m[1]}" r="17" fill="${LIVERIES[G.livery].c}" stroke="#000" stroke-width="5"/></svg>`;
}
let wallHTML = '';
/** Pit wall: the pace, the stop at the end of this lap and the plan of stops to the flag. The orders are kept in the race
    (R.plan) and followed with the page closed; anything not ordered is the team's choice. */
function renderWall() {
  const c = R.me,
    side: HTMLElement = $('side'),
    slicks = tyresOf(c.cls),
    {stops, bronze, driveT} = forecast(R),
    tName = (t: string) => (t === 'wet' ? 'Wet' : TYRES[t].n),
    pc = (x: number) => (x > 1 ? '+' : '−') + Math.abs(Math.round((x - 1) * 1000) / 10) + '%',
    pick = (n: number, key: keyof Order, v: string | number | undefined, on: boolean, label: string) =>
      `<button data-o="${n}:${key}:${v ?? ''}" class="${on ? 'on' : ''}">${label}</button>`,
    open = c.dnf ? undefined : stops.find(x => x.n === G.wallStop);
  const p = PACES[c.pace];
  const paces = `<div class="tabs">${Object.entries(PACES)
    .map(([k, x]) => `<button data-pace="${k}" class="${c.pace === k ? 'on' : ''}">${x.n}</button>`)
    .join('')}</div><div class="grp">${
    c.pace === 'normal'
      ? 'Normal lap times, fuel, tyres and risk'
      : `Lap time ${pc(p.pace)} · fuel ${pc(p.fuel)} · tyres ${pc(p.tyre)} · errors ×${p.err} · failures ×${p.fail}`
  }</div>`;
  const edit = (x: (typeof stops)[number]) => {
    const o = x.order,
      from = stops[stops.indexOf(x) - 1]?.lap ?? c.laps - stintLaps(c),
      first = x === stops[0] ? stintLaps(c) + 1 : 1,
      lap = Math.min(x.max, x.lap - from),
      tank = tankOf(c),
      step = (key: 'lap' | 'fuel', v: number, lo: number, hi: number, text: string) =>
        `<button data-o="${x.n}:${key}:${Math.max(lo, v - 1)}" ${v <= lo ? 'disabled' : ''} aria-label="${key}: one less">−</button><b>${text}</b><button data-o="${x.n}:${key}:${Math.min(hi, v + 1)}" ${v >= hi ? 'disabled' : ''} aria-label="${key}: one more">+</button>`;
    return `<div class="ord">
      <span>Lap</span><div class="tabs">${step('lap', lap, first, x.max, String(x.lap))}</div>
      <span>Fuel</span><div class="tabs">${step('fuel', Math.floor(x.fuel), 1, tank, x.fuel >= tank ? 'full tank' : `${Math.floor(x.fuel)} laps`)}</div>
      <span>Tyres</span><div class="tabs">${pick(x.n, 'tyres', undefined, !o.tyres, 'Auto')}${pick(x.n, 'tyres', 'keep', o.tyres === 'keep', 'Keep')}${[...slicks, 'wet'].map(t => pick(x.n, 'tyres', t, o.tyres === t, tName(t))).join('')}</div>
      <span>Driver</span><div class="tabs">${pick(x.n, 'driver', undefined, o.driver === undefined, 'Auto')}${c.lineup.map((d, i) => pick(x.n, 'driver', i, o.driver === i, `${esc(d.n)} <small>${d.r}</small>`)).join('')}</div>
      ${Object.keys(o).length ? `<span></span><div class="tabs"><button data-auto="${x.n}">Leave it to the team</button></div>` : ''}</div>${mending(x)}`;
  };
  // the bodywork as the car comes in, on the car itself and in a list: tap a part to repair it or leave it
  const mending = (x: (typeof stops)[number]) => {
    const {parts, mech, damage, kit} = x.was,
      broken = Object.keys(mech).sort((a, b) => mech[b].bad - mech[a].bad),
      names = [...broken, ...Object.keys(parts).sort((a, b) => parts[b] - parts[a])],
      all = Object.values(parts).reduce((s, v) => s + v, 0),
      bad = (p: string) => mech[p]?.bad ?? parts[p] ?? 0,
      spare = (p: string) => !!mech[p] || parts[p] >= HANGS, // it is changed, not repaired
      // seconds a lap it costs
      slow = (p: string) =>
        CLASSES[c.cls].base * (mech[p] ? MECH[p].pace * mech[p].bad : (DAMAGE_PACE * damage * parts[p]) / all),
      nameOf = (p: string) =>
        mech[p]
          ? `${MECH[p].n}, ${['left front', 'right front', 'left rear', 'right rear'][mech[p].wheel]}`
          : PART[p].n,
      pool = (p: string) => (mech[p] ? 'mech' : 'body'), // the spares it takes from
      left = (p: string) => kit[pool(p)] - x.fix.filter(q => spare(q) && pool(q) === pool(p)).length,
      stuck = (p: string) => !x.fix.includes(p) && spare(p) && left(p) <= 0,
      col = (v: number) => `hsl(${Math.round(120 * (1 - Math.min(1, v)))} 70% 45%)`,
      pcOf = (p: string) => Math.round(bad(p) * 100) + '%',
      swap = (p: string) => (x.fix.includes(p) ? x.fix.filter(q => q !== p) : [...x.fix, p]).join(','),
      tap = (p: string) => (bad(p) && !stuck(p) ? `data-fix="${x.n}:${swap(p)}"` : ''),
      look = (p: string) => ({
        fill: col(bad(p)),
        data: tap(p),
        on: x.fix.includes(p),
        title: `${nameOf(p)} ${pcOf(p)}`
      }),
      car = topView(
        chassisOf(c).file,
        MODEL[chassisOf(c).file],
        p => (PART[p] ? look(p) : null),
        broken.map(p => ({...look(p), wheel: mech[p].wheel, tie: p === 'steering'}))
      ),
      laps = Math.max(0, (RACE - x.t) / CLASSES[c.cls].base),
      mended = x.fix.reduce((s, p) => s + slow(p), 0),
      can = names.some(p => !spare(p) || kit[pool(p)] > 0);
    return `<div class="grp">Repairs · spares left: ${sparesText(kit)}</div><div>${car}</div>${
      !names.length
        ? '<div class="grp">Nothing to repair: scratches cost no time.</div>'
        : `<div class="tabs"><button data-fix="${x.n}:${names.join(',')}" ${can ? '' : 'disabled'} class="${x.fix.length === names.length ? 'on' : ''}">Repair all</button><button data-fix="${x.n}:" class="${x.fix.length ? '' : 'on'}">Nothing</button></div>
          <div class="grp">${
            !damage && !broken.length
              ? 'Only dents from traffic: they cost no pace, and any stop puts them right in no time'
              : x.fix.length
                ? `${Math.round(x.jobs.repair)} s in the pits · wins back about ${Math.round(laps * mended)} s by the flag`
                : can
                  ? `Left as it is: about ${Math.round(laps * names.reduce((s, p) => s + slow(p), 0))} s lost by the flag`
                  : 'No spare parts for this'
          }</div>` +
          names
            .map(p =>
              rowHTML({
                tag: 't-grey',
                tg: `<i class="dot" style="background:${col(bad(p))}"></i>${pcOf(p)}`,
                t: nameOf(p),
                s: `${mech[p] ? 'broken · change it, 1 spare part' : parts[p] >= COMES_OFF ? 'torn off · replace it, 1 spare part' : parts[p] >= HANGS ? 'hanging loose · replace it, 1 spare part' : 'dented · repair it, no spare part'}${stuck(p) ? (mech[p] ? ' · no mechanical ones left' : ' · no bodywork ones left') : ''}`,
                p: x.fix.includes(p) ? 'Repair' : 'Leave',
                ps: `${slow(p).toFixed(1)} s a lap`,
                sel: x.fix.includes(p),
                dis: stuck(p),
                data: tap(p) + ` aria-pressed="${x.fix.includes(p)}"`
              })
            )
            .join('')
    }`;
  };
  const rows = stops
    .map(x =>
      rowHTML({
        tag: Object.keys(x.order).length ? 't-amber' : 't-grey',
        tg: 'L' + x.lap,
        t: `${x.tyres ? tName(x.tyres) + ' tyres' : 'Same tyres'} · ${esc(c.lineup[x.driver].n)}`,
        s: `${x.fuel >= tankOf(c) ? 'full tank' : `fuel for ${Math.floor(x.fuel)} laps`}${x.fix.length ? ` · ${x.fix.length} repair${x.fix.length > 1 ? 's' : ''}` : ''} · ${Object.keys(x.order).length ? 'your orders' : 'team’s choice'}`,
        ps: '~' + sebClock(raceMs(x.t)).slice(0, 5),
        data: `data-stop="${x.n}" `
      })
    )
    .join('');
  // hours of each driver, now and by the flag; the Bronze also against the 3 h the rules ask for
  const crew = c.lineup
    .map((d, i) => {
      const at = i === c.driver,
        left = freshH(d) * 3600 - c.cont,
        min = bronze !== null && d.r === 'Bronze';
      return rowHTML({
        static: true,
        sel: at,
        tag: RAT[d.r].tag,
        tg: RAT[d.r].s,
        t: esc(d.n),
        s: !at ? 'resting' : left > 0 ? `fresh for ${hm(left)}` : `tired for ${hm(-left)}`,
        p: hm(c.driveT[i]),
        ps: `${hm(driveT[i])} by the flag`,
        ch: [
          ...skillChips(d),
          ...(min
            ? [
                bronzeTime(c)! >= BRONZE_MIN
                  ? ['g', '3 h minimum done']
                  : [bronze < BRONZE_MIN ? 'r' : 'a', `3 h minimum: ${hm(BRONZE_MIN - bronzeTime(c)!)} to go`]
              ]
            : [])
        ]
      });
    })
    .join('');
  const html =
    (open
      ? header(
          'L' + open.lap,
          'Pit stop',
          `~${Math.round(open.pit)} s`,
          `about ${sebClock(raceMs(open.t)).slice(0, 5)} · ${Object.keys(open.order).length ? 'your orders' : 'team’s choice'} · followed with the game closed too`
        )
      : header(
          'BOX',
          'Pit wall',
          c.laps + ' L',
          `${esc(drv(c).n)} · ${stintLaps(c)} laps into the stint · fuel for ${fuelLaps(c)} more`
        )) +
    `<div class="list">${
      open
        ? `<div class="tabs"><button data-stop="${open.n}">‹ Back to the pit wall</button></div>${edit(open)}`
        : c.dnf
          ? '<div class="grp">The car is out of the race.</div>'
          : `<div class="grp">Pace</div>${paces}` +
            (R.t < -FORM && slicks.length > 1
              ? `<div class="grp">Tyres for the start</div><div class="tabs">${slicks.map(t => `<button data-start="${t}" class="${c.comp === t ? 'on' : ''}">${tName(t)}</button>`).join('')}</div>`
              : '') +
            `<div class="grp">Stops to the flag · tap one to change it · followed with the game closed too</div>` +
            (bronze !== null && bronze < BRONZE_MIN
              ? `<div class="hint"><b>BRONZE</b>${hm(bronze)} at the wheel by the flag: under 3 h costs 2 laps</div>`
              : '') +
            (rows || '<div class="grp">No more stops: fuel to the flag.</div>') +
            `<div class="grp">Drivers · hours at the wheel</div>${crew}`
    }</div><div class="ft"><button class="cta" id="bBox" ${c.dnf || c.pit > 0 || c.in || R.t < 0 ? 'disabled' : ''}>${
      c.pit > 0 ? 'In the pits' : c.in ? 'Coming in' : R.box ? 'Cancel the stop' : 'Box this lap'
    }<small>${c.pit > 0 ? `back on track in ${Math.ceil(c.pit)} s` : c.in ? 'on the way to the pit entry' : R.box ? `the car comes in at the end of ${c.in === false ? 'the next' : 'this'} lap` : 'stop now, with the first stop’s orders'}</small></button></div>`;
  if (html === wallHTML && $('bBox')) return; // nothing new: rebuilding it would eat the clicks
  setSide((wallHTML = html));
  const on = (sel: string, f: (d: DOMStringMap) => void) =>
    side.querySelectorAll<HTMLElement>(sel).forEach(
      e =>
        (e.onclick = () => {
          f(e.dataset);
          persistState();
          renderRaceUI();
        })
    );
  on('[data-pace]', d => (c.pace = d.pace!));
  on('[data-start]', d => (c.comp = d.start!));
  on('[data-stop]', d => {
    G.wallStop = G.wallStop === +d.stop! ? -1 : +d.stop!;
    side.querySelector('.list')!.scrollTop = 0; // another screen
  });
  on('[data-fix]', d => {
    const [n, names] = d.fix!.split(':');
    setOrder(R, +n, {fix: names ? names.split(',') : []});
  });
  on('[data-auto]', d => {
    delete R.plan![+d.auto!];
    c.noFix = false;
  });
  on('[data-o]', d => {
    const [n, key, v] = d.o!.split(':');
    setOrder(R, +n, {[key]: v === '' ? undefined : key === 'tyres' ? v : +v});
  });
  $('bBox').onclick = () => {
    if (R.box) delete R.box;
    else R.box = {};
    persistState();
    renderRaceUI();
  };
}
