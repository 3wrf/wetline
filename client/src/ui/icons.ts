/** Small pictures for the menus, so people can find their way without reading. */
const PATHS = {
  race: '<path d="M5 3v18M5 4h14l-3 4.5 3 4.5H5"/><path d="M10 4v9M14.5 4v9M5 8.5h11"/>',
  ride: '<path d="M8.5 3 4 21M15.5 3 20 21M12 4v3M12 10.5v3M12 17v3"/>',
  online: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3.6 6 3.6 9S15 18 12 21c-3-3-3.6-6-3.6-9S9 6 12 3"/>',
  friends: '<circle cx="9" cy="8.5" r="3.5"/><path d="M2.5 19.5c.4-4 3-6 6.500-6s6.100 2 6.500 6M15.500 5.300a3.500 3.500 0 0 1 0 6.400M18 14.200c2 .8 3.200 2.600 3.500 5.300"/>',
  cross: '<path d="m6.500 6.500 11 11M17.500 6.500l-11 11"/>',
  garage: '<path d="M3 16v-3l2.4-1L8 7.6h7.4L18.6 12l2.4 1v3h-2M9 16h6"/><circle cx="7" cy="16.4" r="2"/><circle cx="17" cy="16.4" r="2"/><path d="M6 12h12"/>',
  settings: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2.2"/><circle cx="9" cy="17" r="2.2"/>',
  feedback: '<path d="M4 4.5h16v12h-8.5L7 20.5v-4H4z"/><path d="M12 7.6v3.8M12 13.4v.4"/>',
  lock: '<rect x="5" y="11" width="14" height="9.5" rx="1.5"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="m11 12 8.5-8.5M16 7l3 3M13.5 9.5l2 2"/>',
  level: '<path d="m5 13 7-7 7 7M5 19l7-7 7 7"/>',
  coin: '<circle cx="12" cy="12" r="8.6"/><path d="M15.2 8.9a4.4 4.4 0 1 0 0 6.2"/>',
} as const;
export type Icon = keyof typeof PATHS;
export function icon(name: Icon) {
  const t = document.createElement('template');
  t.innerHTML = `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PATHS[name]}</svg>`;
  return t.content.firstChild as SVGSVGElement;
}
