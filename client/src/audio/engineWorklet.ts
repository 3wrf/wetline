import { EngineCore, type Sweep } from './engineCore.ts';
import type { Firing } from './voices.ts';

declare const sampleRate: number;
declare class AudioWorkletProcessor { readonly port: MessagePort }
declare function registerProcessor(name: string, c: unknown): void;

class EngineProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [{ name: 'hz', defaultValue: 10, minValue: 1, maxValue: 400, automationRate: 'k-rate' }, { name: 'load', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' }];
  }
  private core: EngineCore | null = null;
  private alive = true;
  constructor() {
    super();
    this.port.onmessage = (e: MessageEvent<{ on: Sweep; off: Sweep; firing: Firing | null; model: number } | null>) => {
      if (e.data) this.core = new EngineCore(e.data.on, e.data.off, sampleRate, Math.random, e.data.firing, e.data.model);
      else this.alive = false;
    };
  }
  process(_: unknown, outputs: Float32Array[][], p: Record<string, Float32Array>) {
    const out = outputs[0]?.[0];
    if (out && this.core) this.core.render(out, p['hz']![0]!, p['load']![0]!);
    return this.alive;
  }
}
registerProcessor('engine', EngineProcessor);
