// Types only, for `npm run check`: never loaded by the game.
// Globals from the data scripts loaded before web/js/ (see index.html).
declare const THREE: typeof import('three');
declare const WORLD: {borders: [number, number][][]};
declare const AIRPORTS: {ap: [number, number, string, number][]; key: Record<string, {lat: number; lon: number}>};
declare const TERRAIN: any;
declare const CITIES: {c: [string, string, number, number, number, string, number][]; mco: number};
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
