// Types only, for `npm run check`: never loaded by the game.
// Globals from the data scripts in web/public/, loaded before the game (see index.html).
declare const WORLD: {borders: [number, number][][]};
declare const AIRPORTS: {
  ap: [number, number, string, number][];
  key: Record<string, {lat: number; lon: number}>;
  rw: Record<string, number[][]>; // ICAO -> [lat1, lon1, lat2, lon2, width m] of each runway (large airports)
  rs: Record<string, number[][]>; // ICAO -> [lat1, lon1, lat2, lon2] of each runway (the other airports, for the globe)
};
declare const TERRAIN: any;
declare const CITIES: {c: [string, string, number, number, number, string, number, number][]; mco: number}; // last: capital 2 country, 1 state, 0 none
interface Window {
  BUILD: string;
  PE: any;
  TERRAIN: any;
}
// The game only queries HTML elements: querySelector(All) results get the HTMLElement fields it uses.
interface Element {
  dataset: DOMStringMap;
  onclick: GlobalEventHandlers['onclick'];
  oninput: GlobalEventHandlers['oninput'];
  focus: HTMLElement['focus'];
}
