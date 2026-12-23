import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { UserError } from './errors.ts';
import { PROVIDERS, type ProviderId, type Providers, isProvider, seesImages } from './providers.ts';

/** Cifrado de la cuenta de Windows (safeStorage de Electron). */
export interface Cipher { available(): boolean; encrypt(text: string): Buffer; decrypt(data: Buffer): string }

interface Saved { provider: ProviderId | null; keys: Partial<Record<ProviderId, string>>; models: Partial<Record<ProviderId, string>>; available: Partial<Record<ProviderId, string[]>> }

export interface Chosen { provider: ProviderId; key: string; model: string }

/** Qué IA usa cada persona y sus claves, cifradas en ia.json. Las claves nunca vuelven a la ventana. */
export class AiSettings {
  private readonly path: string;
  private readonly cipher: Cipher;
  private readonly providers: Providers;
  private saved: Saved = { provider: null, keys: {}, models: {}, available: {} };

  constructor(path: string, cipher: Cipher, providers: Providers) {
    this.path = path;
    this.cipher = cipher;
    this.providers = providers;
    try {
      const s = JSON.parse(readFileSync(path, 'utf8')) as Partial<Saved>;
      this.saved = { provider: isProvider(s.provider) ? s.provider : null, keys: s.keys ?? {}, models: s.models ?? {}, available: s.available ?? {} };
    } catch { /* primera vez, o archivo dañado: se vuelve a elegir */ }
  }

  /** Lo que ve la ventana: nunca las claves. */
  state() {
    return {
      provider: this.saved.provider,
      /** ¿Se puede ofrecer "Leer con IA" en las capturas? */
      sees: !!this.saved.provider && seesImages(this.model(this.saved.provider)),
      providers: (Object.keys(PROVIDERS) as ProviderId[]).map((id) => ({
        id, name: PROVIDERS[id].name, note: PROVIDERS[id].note, hasKey: !!this.saved.keys[id],
        model: this.model(id), models: this.saved.available[id] ?? [], recommended: this.recommended(id),
      })),
    };
  }

  /** La IA elegida, lista para usarse; null si todavía no hay ninguna. */
  chosen(): Chosen | null {
    const p = this.saved.provider;
    return p && { provider: p, key: this.key(p), model: this.model(p) };
  }

  /** Comprueba la clave y solo entonces la guarda: una clave mala no pisa la que funcionaba. */
  async saveKey(p: ProviderId, raw: string): Promise<void> {
    const key = raw.trim();
    if (p === 'local') throw new UserError('La IA local no usa clave');
    if (!key) throw new UserError('Pega tu clave primero');
    if (!/^[\x21-\x7e]{8,500}$/.test(key)) throw new UserError('Eso no parece una clave. Cópiala completa, sin espacios.');
    if (!this.cipher.available()) throw new UserError('Windows no permite cifrar la clave en este equipo, así que no la guardé.');
    const available = await this.providers.models(p, key);
    this.saved.keys[p] = this.cipher.encrypt(key).toString('base64');
    this.saved.available[p] = available;
    this.saved.provider = p;
    this.write();
  }

  async choose(p: ProviderId): Promise<void> {
    if (p === 'local') await this.refresh(p);
    else if (!this.saved.keys[p]) throw new UserError('Primero guarda la clave de ' + PROVIDERS[p].name);
    if (p === 'local' && !this.saved.available.local?.length) throw new UserError('Primero descarga un modelo');
    this.saved.provider = p;
    this.write();
  }

  setModel(p: ProviderId, model: string): void {
    if (!this.saved.available[p]?.includes(model)) throw new UserError('Ese modelo no está en tu cuenta');
    this.saved.models[p] = model;
    this.write();
  }

  removeKey(p: ProviderId): void {
    delete this.saved.keys[p];
    delete this.saved.models[p];
    delete this.saved.available[p];
    // No se pasa sola a otra IA: enviar datos a un servicio siempre lo decide la persona.
    if (this.saved.provider === p) this.saved.provider = null;
    this.write();
  }

  /** Vuelve a pedir la lista de modelos de la cuenta. */
  async refresh(p: ProviderId): Promise<void> {
    if (p !== 'local' && !this.saved.keys[p]) return;
    this.saved.available[p] = await this.providers.models(p, this.key(p));
    this.write();
  }

  private key(p: ProviderId): string {
    const k = this.saved.keys[p];
    if (p === 'local' || !k) return '';
    try { return this.cipher.decrypt(Buffer.from(k, 'base64')); } catch {
      throw new UserError(`No pude leer la clave de ${PROVIDERS[p].name}. Vuelve a pegarla en Tu IA.`);
    }
  }

  private recommended(p: ProviderId): string {
    const list = this.saved.available[p];
    return PROVIDERS[p].models.find((m) => !list?.length || list.includes(m)) ?? list?.[0] ?? '';
  }

  private model(p: ProviderId): string {
    const m = this.saved.models[p];
    return m && this.saved.available[p]?.includes(m) ? m : this.recommended(p);
  }

  private write(): void {
    writeFileSync(this.path + '.tmp', JSON.stringify(this.saved));
    renameSync(this.path + '.tmp', this.path); // nunca queda a medio escribir
  }
}
