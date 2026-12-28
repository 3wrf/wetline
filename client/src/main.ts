import '@fontsource/saira/400.css';
import '@fontsource/saira/600.css';
import '@fontsource/saira-condensed/600.css';
import '@fontsource/saira-condensed/700.css';
import './ui/style.css';
import { loadSettings } from './core/settings.ts';
import { App } from './ui/app.ts';
import { loadAssets } from './world/assets.ts';

const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

// Signs and sponsor boards are drawn with these faces, so they must be ready before the world is built.
await Promise.allSettled([document.fonts.load('700 92px "Saira Condensed"'), document.fonts.load('600 84px "Saira Condensed"')]);

try {
  const bar = el('loading');
  await loadAssets((share) => bar.style.setProperty('--done', String(share)));
  bar.remove();
  const app = new App(el('ui'), el('hud'), el<HTMLCanvasElement>('view'), el('toast'), loadSettings());
  if (import.meta.env.DEV) {
    const { devTools } = await import('./dev.ts');
    Object.assign(window, { wetline: app.debug, wetlineDev: devTools(app.debug), wetlineApp: app });
  }
} catch (e) {
  console.error(e);
  const p = document.createElement('p');
  p.className = 'fatal';
  p.textContent = 'Wetline could not start. It needs WebGL 2: update your browser, turn on hardware acceleration, check your connection, then reload.';
  el('ui').replaceChildren(p);
}
