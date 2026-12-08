import { useSyncExternalStore } from 'react';
import { TANK_ART } from './tankArt';

/** Odnos širine i visine slike tenka. */
export const TANK_RATIO = TANK_ART.h / TANK_ART.w;

function shade(rgb: number[], f: string): string {
  if (f === 'S') return 'rgba(0,0,0,.28)';
  const k = Number(f);
  const v = k <= 1 ? rgb.map((x) => x * Math.pow(k, 1.5)) : rgb.map((x) => x + (255 - x) * Math.min(1, (k - 1) * 1.1));
  return `rgb(${v.map((x) => Math.round(x)).join(',')})`;
}

export function tankSvg(color: string): string {
  const rgb = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
  const body = TANK_ART.body.replace(/\{([^}]+)\}/g, (_, f: string) => shade(rgb, f));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${TANK_ART.w} ${TANK_ART.h}"><g transform="${TANK_ART.transform}">${body}</g></svg>`;
}

const cache = new Map<string, string>();

/**
 * Adresa slike tenka u boji igrača (okrenut ulijevo). Svaka boja se napravi jednom kao blob,
 * pa ga sve teritorije dijele i preglednik ga crta kao sliku (brzo i pri zumiranju).
 */
export function tankHref(color: string): string {
  let url = cache.get(color);
  if (!url) {
    const svg = tankSvg(color);
    url =
      typeof window !== 'undefined' && typeof URL.createObjectURL === 'function'
        ? URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
        : `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
    cache.set(color, url);
  }
  return url;
}

const noop = () => () => undefined;

/** Slika tenka postoji samo u pregledniku; na serveru (i pri hidrataciji) se ne crta. */
export function useTankHref(color: string): string | undefined {
  const ready = useSyncExternalStore(noop, () => true, () => false);
  return ready ? tankHref(color) : undefined;
}
