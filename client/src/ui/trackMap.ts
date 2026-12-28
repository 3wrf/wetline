import { START_S, type Track } from '@shared/track/track.ts';

const NS = 'http://www.w3.org/2000/svg';
/** Circuit outline drawn from the same data the cars drive on. */
export class TrackMap {
  readonly el: SVGSVGElement;
  private readonly dots: SVGCircleElement[] = [];
  private readonly unit: number;

  constructor(track: Track) {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity, d = '';
    // x is flipped so the map matches the view from above with left turns turning left.
    for (let i = 0; i < track.count; i += 4) {
      const x = -track.px[i]!, z = -track.pz[i]!;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z);
      d += `${i ? 'L' : 'M'}${x.toFixed(1)} ${z.toFixed(1)}`;
    }
    const size = Math.max(x1 - x0, z1 - z0), pad = size * 0.07, u = (this.unit = size / 100);
    this.el = document.createElementNS(NS, 'svg');
    this.el.setAttribute('viewBox', `${x0 - pad} ${z0 - pad} ${x1 - x0 + pad * 2} ${z1 - z0 + pad * 2}`);
    this.el.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(NS, 'path');
    path.setAttribute('d', `${d}Z`);
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', 'currentColor');
    path.setAttribute('stroke-width', String(u * 3));
    path.setAttribute('stroke-linejoin', 'round');
    const a = track.at(START_S, -track.halfWidth * 2.4), b = track.at(START_S, track.halfWidth * 2.4), line = document.createElementNS(NS, 'path');
    line.setAttribute('d', `M${-a.x} ${-a.z}L${-b.x} ${-b.z}`);
    line.setAttribute('stroke', 'var(--signal)');
    line.setAttribute('stroke-width', String(u * 2));
    this.el.append(path, line);
  }

  update(cars: { x: number; z: number; you: boolean }[]) {
    while (this.dots.length < cars.length) { const c = document.createElementNS(NS, 'circle'); this.el.append(c); this.dots.push(c); }
    this.dots.forEach((dot, i) => {
      const c = cars[i];
      dot.style.display = c ? '' : 'none';
      if (!c) return;
      dot.style.transform = `translate(${(-c.x).toFixed(1)}px, ${(-c.z).toFixed(1)}px)`;
      dot.setAttribute('r', String(this.unit * (c.you ? 4 : 3)));
      dot.setAttribute('fill', c.you ? 'var(--signal)' : 'var(--bone)');
    });
  }
}
