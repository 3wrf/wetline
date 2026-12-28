import * as THREE from 'three';
import { Driver } from '@shared/race/driver.ts';
import { CARS, type CarSpec } from '@shared/vehicle/cars.ts';
import type { CarState } from '@shared/vehicle/physics.ts';
import type { Game } from './core/game.ts';

/** Development-only helpers, reachable as `wetlineDev` in the console. Not included in production builds. */
export function devTools(game: Game) {
  const canvas = game.pipeline.renderer.domElement;
  const overlay = document.createElement('canvas');
  overlay.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;z-index:99;display:none';
  document.body.append(overlay);
  const cam = game.camera as unknown as { orbit: number };
  const step = game.step.bind(game);
  return {
    /** Stop the live loop, so frames only advance through run(). */
    hold(on = true) { game.step = on ? () => {} : step; },
    /** Simulate quickly, drawing only the final frame. */
    run(seconds: number, dt = 1 / 60) {
      const p = game.pipeline, render = p.render;
      p.render = () => {};
      for (let t = 0; t < seconds; t += dt) step(dt);
      p.render = render;
      step(dt);
    },
    hide(on = true) { document.getElementById('ui')!.style.opacity = on ? '0' : '1'; },
    /** Hand the wheel to a computer driver, to watch or profile a race. */
    autopilot(skill = 0.9) {
      const g = game as unknown as { car: CarState; view: { spec: CarSpec } };
      const d = new Driver(game.trackShape, g.view.spec, skill);
      game.input.read = (out) => {
        if (game.transport && game.room && game.transport.now() >= game.room.startAt) d.drive(g.car, [], 1 / 60, out);
      };
    },
    /** Close-ups of parked cars. Each view: car, angle round it from the nose, distance, camera height, aim height, aim along the car, lens. */
    closeups(views: [string, number, number, number, number, number, number][], settings: { profile: { car: string; paint: string } }, exposure = 1, cols = 2) {
      const rows = Math.ceil(views.length / cols), w = 1920 / cols, h = Math.round((w * canvas.height) / canvas.width);
      overlay.width = cols * w; overlay.height = rows * h; overlay.style.display = 'block';
      const c = overlay.getContext('2d')!, rc = game.camera, normal = rc.showroom, grade = game.pipeline.grade, base = grade.baseExposure;
      grade.baseExposure = base * exposure;
      views.forEach(([id, a, d, h1, h2, z, fov], i) => {
        const spec = CARS.find((x) => x.id === id)!;
        settings.profile.car = id; settings.profile.paint = spec.defaultColor;
        game.refreshShowroom();
        rc.showroom = (p) => {
          const cx = p.x + Math.sin(p.yaw) * z, cz = p.z + Math.cos(p.yaw) * z, k = rc.camera;
          k.position.set(cx + Math.sin(p.yaw + a) * d, p.y + h1, cz + Math.cos(p.yaw + a) * d); k.lookAt(cx, p.y + h2, cz); k.fov = fov; k.clearViewOffset(); k.updateProjectionMatrix(); k.updateMatrixWorld();
        };
        for (let k = 0; k < 2; k++) step(0.016);
        c.drawImage(canvas, (i % cols) * w, Math.floor(i / cols) * h, w, h);
      });
      rc.showroom = normal; grade.baseExposure = base;
    },
    /** Look at the circuit itself. Each view: distance round the lap, metres sideways, height, how far ahead to look, lens. */
    track(id: string, views: [number, number, number, number, number][], cols = 2) {
      game.loadWorld(id);
      const rows = Math.ceil(views.length / cols), w = 1920 / cols, h = Math.round((w * canvas.height) / canvas.width), rc = game.camera, normal = rc.showroom, k = rc.camera;
      overlay.width = cols * w; overlay.height = rows * h; overlay.style.display = 'block';
      const c = overlay.getContext("2d")!, g = game as unknown as { track: { at(s: number, l?: number): { x: number; y: number; z: number } }; mirror(...a: unknown[]): void };
      views.forEach(([s, lat, up, ahead, fov], i) => {
        rc.showroom = () => { const a = g.track.at(s, lat), b = g.track.at(s + ahead, 0); k.position.set(a.x, a.y + up, a.z); k.lookAt(b.x, b.y + 1.2, b.z); const m = g.track.at(s + 12, 0); game.pipeline.reflection.setPlane(k.position.clone().set(m.x, m.y, m.z), k.position.clone().set(0, 1, 0), 1); k.fov = fov; k.clearViewOffset(); k.updateProjectionMatrix(); k.updateMatrixWorld(); };
        for (let n = 0; n < 2; n++) step(0.016);
        c.drawImage(canvas, (i % cols) * w, Math.floor(i / cols) * h, w, h);
      });
      rc.showroom = normal;
    },
    /** Milliseconds for the current frame with parts of it switched off in turn. Waits on the GPU, so numbers are whole-frame cost. */
    profile(n = 12) {
      type P = Record<string, { render(...a: unknown[]): unknown }>;
      const p = game.pipeline as unknown as P, gl = game.pipeline.renderer.getContext(), px = new Uint8Array(4), scene = (game as unknown as { world: { scene: { traverse(f: (o: { name: string; isMesh?: boolean; visible: boolean; castShadow: boolean; parent: { name: string } | null; material?: { customProgramCacheKey?(): string } }) => void): void } } }).world.scene;
      const time = () => { const draw = () => { step(0.0001); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); }; draw(); draw(); const t: number[] = []; for (let i = 0; i < n; i++) { const a = performance.now(); draw(); t.push(performance.now() - a); } return +t.sort((a, b) => a - b)[n >> 1]!.toFixed(1); };
      const out: Record<string, string> = { all: `${time()} ms, ${game.pipeline.renderer.info.render.triangles} tris` };
      for (const k of ['reflection', 'volumetrics', 'bloom']) { const o = p[k]!, r = o.render; o.render = () => (k === 'bloom' ? (o as unknown as { chain: { texture: unknown }[] }).chain[0]!.texture : undefined); out[`no ${k}`] = `${time()}`; o.render = r; }
      const keys = new Map<string, { visible: boolean }[]>(), casters: { castShadow: boolean }[] = [];
      scene.traverse((o) => { if (o.castShadow) casters.push(o); if (o.isMesh && o.visible) { const k = o.material?.customProgramCacheKey?.() ?? ''; const name = k.length < 24 ? k : 'other'; keys.set(name, [...(keys.get(name) ?? []), o]); } });
      for (const c of casters) c.castShadow = false; out['no shadows'] = `${time()}`; for (const c of casters) c.castShadow = true;
      for (const [k, list] of keys) { for (const o of list) o.visible = false; out[`no ${k}`] = `${time()} (${game.pipeline.renderer.info.render.triangles})`; for (const o of list) o.visible = true; }
      return out;
    },
    /** What each material's shading costs, found by swapping it for a plain grey one. */
    shading(n = 7) {
      const gl = game.pipeline.renderer.getContext(), px = new Uint8Array(4), scene = (game as unknown as { world: { scene: THREE.Scene } }).world.scene, plain = new THREE.MeshStandardMaterial({ color: 0x888888, roughness: 0.6 });
      const draw = () => { step(0.0001); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); };
      const time = () => { for (let i = 0; i < 4; i++) draw(); const t: number[] = []; for (let i = 0; i < n; i++) { const a = performance.now(); draw(); t.push(performance.now() - a); } return t.sort((a, b) => a - b)[n >> 1]!; };
      const groups = new Map<string, THREE.Mesh[]>();
      scene.traverse((o) => { const m = o as THREE.Mesh, k = m.isMesh && m.visible && !Array.isArray(m.material) ? (m.material.transparent ? '*' : '') + (m.material as THREE.Material).customProgramCacheKey() : ''; if (k && k.length < 24) groups.set(k, [...(groups.get(k) ?? []), m]); });
      time(); const all = time(), out: Record<string, number> = {};
      for (const [k, list] of groups) { const was = list.map((m) => [m.material, m.visible] as const); for (const m of list) { if (k[0] === '*') m.visible = false; else m.material = plain; } out[k] = +(all - time()).toFixed(1); list.forEach((m, i) => { [m.material, m.visible] = was[i]!; }); }
      return { all: +all.toFixed(1), again: +time().toFixed(1), out: Object.entries(out).sort((a, b) => b[1] - a[1]).map((x) => x.join(' ')).join(', ') };
    },
    clear() { overlay.style.display = 'none'; },
    /** Every car at once, from the given angles. */
    sheet(angles: number[], settings: { profile: { car: string; paint: string } }) {
      const cols = 4, rows = Math.ceil((CARS.length * angles.length) / cols), w = 640, h = Math.round((w * canvas.height) / canvas.width * 0.62);
      overlay.width = cols * w; overlay.height = rows * h; overlay.style.display = 'block';
      const c = overlay.getContext('2d')!;
      let i = 0;
      for (const a of angles) for (const car of CARS) {
        settings.profile.car = car.id; settings.profile.paint = car.defaultColor;
        game.refreshShowroom();
        for (let k = 0; k < 2; k++) { cam.orbit = a; step(0.016); }
        c.drawImage(canvas, 0, canvas.height * 0.24, canvas.width, canvas.height * 0.62, (i % cols) * w, Math.floor(i / cols) * h, w, h);
        i++;
      }
    },
  };
}
