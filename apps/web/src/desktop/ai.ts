import { Injectable, computed, signal } from '@angular/core';
import { call, run } from './bridge';

export interface Provider { id: string; name: string; note: string; hasKey: boolean; model: string; models: string[]; recommended: string }
interface AiState { provider: string | null; sees: boolean; providers: Provider[] }
export type LocalStatus = 'ready' | 'no-model' | 'stopped' | 'missing';

/** Qué IA responde en esta computadora. Las claves se quedan en el proceso principal: aquí solo se sabe si hay una. */
@Injectable({ providedIn: 'root' })
export class Ai {
  readonly open = signal(false);
  readonly state = signal<AiState | null>(null);
  readonly missing = computed(() => !!this.state() && !this.state()!.provider);
  readonly name = computed(() => this.state()?.providers.find((p) => p.id === this.state()!.provider)?.name ?? '');
  /** ¿La IA elegida puede leer imágenes? */
  readonly sees = computed(() => !!this.state()?.sees);

  constructor() { void this.do('ai.state').catch(() => {}); }

  saveKey(provider: string, key: string) { return this.do('ai.saveKey', { provider, key }); }
  choose(provider: string) { return this.do('ai.choose', { provider }); }
  setModel(provider: string, model: string) { return this.do('ai.setModel', { provider, model }); }
  removeKey(provider: string) { return this.do('ai.removeKey', { provider }); }
  openPage(provider: string) { return call<void>('ai.openPage', { provider }); }

  async local(): Promise<LocalStatus> {
    const s = await call<LocalStatus>('ai.local');
    await this.do('ai.state');
    return s;
  }
  async pull(progress: (pct: number) => void, signal: AbortSignal): Promise<void> {
    await run('ai.pull', {}, (_t, pct) => progress(pct as number), signal);
    await this.do('ai.state');
  }

  private async do(op: string, args?: unknown): Promise<void> { this.state.set(await call<AiState>(op, args)); }
}
