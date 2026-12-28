type Child = Node | string | null | undefined | false;
type Props<K extends keyof HTMLElementTagNameMap> = Partial<Omit<HTMLElementTagNameMap[K], 'style' | 'dataset'>> & { style?: string; aria?: Record<string, string> };

const given = new WeakMap<Element, Record<string, unknown>>();

/** Minimal element builder. Text always goes in as text, never as HTML. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props?: Props<K> | null, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (props) {
    const { style, aria, ...rest } = props;
    Object.assign(el, rest);
    given.set(el, rest);
    if (style) el.style.cssText = style;
    for (const [k, v] of Object.entries(aria ?? {})) el.setAttribute(`aria-${k}`, v);
  }
  el.append(...children.filter((c): c is Node | string => !!c));
  return el;
}

export const time = (ms: number) => {
  if (!ms || ms < 0) return '-:--.---';
  const t = Math.round(ms);
  return `${Math.floor(t / 60000)}:${String(Math.floor(t / 1000) % 60).padStart(2, '0')}.${String(t % 1000).padStart(3, '0')}`;
};

/**
 * Bring `old` up to date with a freshly built `next`, keeping elements that are still there.
 * Focus, scroll and running CSS transitions survive, so a click changes one thing rather than redrawing the panel.
 * Handlers are carried over from `next`, so they must find other elements through the event, not a closure.
 */
export function morph(old: Element, next: Element): Element {
  const a = given.get(old) ?? {}, b = given.get(next) ?? {};
  if (old.tagName !== next.tagName || old.namespaceURI !== next.namespaceURI || (old as HTMLElement).dataset.key !== (next as HTMLElement).dataset.key || Object.keys(a).join() !== Object.keys(b).join()) { old.replaceWith(next); return next; }
  if (old instanceof SVGElement) { if (!old.isEqualNode(next)) { old.replaceWith(next); return next; } return old; }
  for (const { name } of [...old.attributes]) if (!next.hasAttribute(name)) old.removeAttribute(name);
  for (const { name, value } of [...next.attributes]) if (old.getAttribute(name) !== value) old.setAttribute(name, value);
  for (const [k, v] of Object.entries(b)) if (k !== 'type' && !(k === 'value' && old === document.activeElement)) (old as unknown as Record<string, unknown>)[k] = v;
  given.set(old, b);
  const was = [...old.childNodes], now = [...next.childNodes];
  now.forEach((n, i) => {
    const o = was[i];
    if (!o) old.append(n);
    else if (o instanceof Element && n instanceof Element) morph(o, n);
    else if (o.nodeType === 3 && n.nodeType === 3) { if (o.nodeValue !== n.nodeValue) o.nodeValue = n.nodeValue; }
    else o.replaceWith(n);
  });
  was.slice(now.length).forEach((o) => o.remove());
  return old;
}

/** Write text only when it changed; the race display runs twenty times a second. */
export const put = (el: Element, text: string) => { if (el.textContent !== text) el.textContent = text; };
