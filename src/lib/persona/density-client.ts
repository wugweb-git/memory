/**
 * Browser side of the saved UI density (R12). Sets data-density on <html> (globals.css
 * swaps the spacing tokens) and remembers it so the next load applies it before paint.
 */
import { DENSITY_STORAGE_KEY, resolveDensity, type UiDensity } from './adaptive-defaults';

export function applyDensity(saved: string | null | undefined): UiDensity {
  const density = resolveDensity(saved);
  if (typeof document === 'undefined') return density;
  document.documentElement.setAttribute('data-density', density);
  try {
    localStorage.setItem(DENSITY_STORAGE_KEY, density);
  } catch {
    /* private mode: the attribute still applies for this page */
  }
  return density;
}

/** Pre-paint snippet for the root layout: reads the remembered density, never throws. */
export const DENSITY_BOOT_SCRIPT = `try{var d=localStorage.getItem(${JSON.stringify(DENSITY_STORAGE_KEY)});if(d==='compact'||d==='comfortable')document.documentElement.setAttribute('data-density',d);}catch(e){}`;
