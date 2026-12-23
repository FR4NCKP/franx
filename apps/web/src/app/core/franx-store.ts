import { Injectable, computed, inject, signal } from '@angular/core';
import { environment } from '../../environments/environment';
import { Attachment } from './attachment';
import { ApiError, MemoryRepo } from './memory-repo';
import { ChatMessage, Filter, MemoryItem, Notebook, Source, Tab } from './models';
import { NotebookRepo } from './notebook-repo';
import { ChatRepo, Conversation } from './chat-repo';
import { readPref, writePref } from './prefs';
import { detectType } from './text';
import { Viewport } from './theme';

export interface EvidenceEntry {
  n: number | null;
  item: MemoryItem | null;
  source: Source | null;
}

export const QUOTA_MSG = 'Franx llegó a su límite gratuito de hoy. Tus recuerdos están guardados y se procesarán después de las 19:00.';
const DEFAULT_IMG_TITLE = 'Imagen pegada';
const POLL_MS = 2500;
const POLL_GIVE_UP_MS = 3 * 60_000;
const STALE_INDEXING_MS = 3 * 60_000;
const RESIGN_MS = 50 * 60_000;
const NOTEBOOK_PREF = 'franx-notebook';

let seq = 0;
const uid = (p: string) => p + Date.now().toString(36) + (seq++).toString(36);

/**
 * Estado de la app con signals.
 * Memoria y chat reales: Supabase (con mi sesión y RLS) + Worker (Workers AI).
 */
@Injectable({ providedIn: 'root' })
export class FranxStore {
  private readonly vp = inject(Viewport);
  private readonly repo = inject(MemoryRepo);
  private readonly chat = inject(ChatRepo);
  private readonly nbRepo = inject(NotebookRepo);

  // ----- Datos -----
  readonly items = signal<MemoryItem[]>([]);
  readonly messages = signal<ChatMessage[]>([]);
  readonly loading = signal(false);
  readonly loadError = signal<string | null>(null);
  readonly hasMore = signal(false);
  /** Bytes usados; `free` (espacio libre del disco) solo llega en la app instalada. */
  readonly usage = signal<{ files: number; db: number; free?: number } | null>(null);
  readonly notebooks = signal<Notebook[]>([]);
  readonly notebookId = signal<string | null>(null);
  readonly notebook = computed(() => this.notebooks().find((n) => n.id === this.notebookId()) ?? null);

  // ----- Interfaz -----
  /** Pantalla inicial con todos los cuadernos: Franx siempre abre ahí. */
  readonly home = signal(true);
  readonly filter = signal<Filter>('all');
  readonly tab = signal<Tab>('chat');
  readonly activeMsgId = signal<string | null>(null);
  readonly hoverCite = signal<number | null>(null);
  readonly pinnedCite = signal<number | null>(null);
  readonly previewId = signal<string | null>(null);
  readonly lightboxId = signal<string | null>(null);
  readonly memOpen = signal(readPref('franx-mem-closed') !== '1');
  /** null = Evidencia se abre y cierra sola. */
  readonly evForce = signal<boolean | null>(null);
  readonly thinking = signal(false);
  readonly thinkStep = signal(0);
  readonly flashN = signal<number | null>(null);
  readonly newId = signal<string | null>(null);
  readonly welcome = signal(readPref('franx-welcomed') !== '1');
  readonly undoItem = signal<MemoryItem | null>(null);
  /** Aviso breve (errores, cuota agotada). */
  readonly notice = signal<string | null>(null);
  readonly conversationId = signal<string | null>(null);
  readonly conversations = signal<Conversation[]>([]);
  /** Recuerdos citados que no están en la página cargada del feed. */
  private readonly extraItems = signal(new Map<string, MemoryItem>());

  // ----- Derivados -----
  /** Incluye recuerdos citados que no están en la página cargada del feed. */
  readonly byId = computed(() => {
    const map = new Map(this.extraItems());
    for (const it of this.items()) map.set(it.id, it);
    return map;
  });
  readonly counts = computed(() => {
    const c = { all: 0, img: 0, url: 0, note: 0, doc: 0 };
    for (const it of this.items()) { c.all++; c[it.type]++; }
    return c;
  });
  readonly visibleItems = computed(() => {
    const f = this.filter();
    return f === 'all' ? this.items() : this.items().filter((it) => it.type === f);
  });
  readonly streaming = computed(() => this.messages().some((m) => m.streaming));
  readonly busy = computed(() => this.thinking() || this.streaming());
  readonly focus = computed(() => this.hoverCite() ?? this.pinnedCite());
  readonly activeMsg = computed(() =>
    this.messages().find((m) => m.id === this.activeMsgId() && m.role === 'assistant') ?? null);
  /** Preguntas sugeridas a partir de mis recuerdos recientes (sin gastar IA). */
  readonly suggestions = computed(() =>
    this.items()
      .filter((it) => it.status === 'ready' && it.title.length <= 48)
      .slice(0, 3)
      .map((it) => (it.type === 'url' ? `¿Qué era ${it.title}?` : it.type === 'img' ? `¿Qué decía “${it.title}”?` : it.type === 'doc' ? `¿Qué dice “${it.title}”?` : `¿Qué anoté sobre ${it.title}?`)));

  /** itemId → n de la respuesta activa (para marcar "citado [n]" en Memoria). */
  readonly cited = computed(() => {
    const map = new Map<string, number>();
    const m = this.activeMsg();
    if (m && !this.previewId()) for (const s of m.sources) if (s.itemId && !map.has(s.itemId)) map.set(s.itemId, s.n);
    return map;
  });

  readonly evidence = computed(() => {
    const preview = this.previewId() ? this.byId().get(this.previewId()!) ?? null : null;
    if (preview) return { mode: 'preview' as const, entries: [{ n: null, item: preview, source: null }], pending: false, total: 1 };
    const m = this.activeMsg();
    if (!m) return { mode: 'empty' as const, entries: [] as EvidenceEntry[], pending: false, total: 0 };
    // Mientras llega el stream, cada fuente entra al panel cuando aparece su [n].
    const shown = new Set([...m.content.matchAll(/\[(\d{1,2})\]/g)].map((x) => +x[1]));
    const entries = m.sources
      .filter((s) => shown.has(s.n))
      .map((s) => ({ n: s.n, item: s.itemId ? this.byId().get(s.itemId) ?? null : null, source: s }));
    return { mode: 'answer' as const, entries, pending: !!m.streaming && m.sources.length > 0, total: m.sources.length };
  });

  readonly evOpen = computed(() => {
    const ev = this.evidence();
    return this.evForce() ?? (ev.entries.length > 0 || ev.pending);
  });

  /** Número de fuentes visibles (badge del dock). */
  readonly sourceCount = computed(() => (this.evidence().mode === 'answer' ? this.evidence().entries.length : 0));

  constructor() {
    // Si cierro Franx antes de que venza "Deshacer", el recuerdo se borra igual.
    addEventListener('pagehide', () => this.commitDelete());
  }

  // ===== Memoria =====

  /** Trae los cuadernos (si no hay, crea "General") y vuelve a cargar el que esté abierto. */
  async load(): Promise<void> {
    this.loading.set(true);
    this.loadError.set(null);
    try {
      let list = await this.nbRepo.list();
      if (!list.length) list = [await this.nbRepo.create('General')];
      this.notebooks.set(list);
    } catch (e) {
      this.loadError.set(e instanceof ApiError ? e.message : 'No pude cargar tu memoria');
      this.loading.set(false);
      return;
    }
    if (this.notebook()) await this.loadItems();
    else this.loading.set(false);
  }

  /** Recuerdos del cuaderno abierto; reintenta los que quedaron pendientes. */
  private async loadItems(): Promise<void> {
    const nb = this.notebookId()!;
    this.loading.set(true);
    this.loadError.set(null);
    try {
      const { items, more } = await this.repo.list(nb);
      if (nb !== this.notebookId()) return; // cambié de cuaderno mientras cargaba
      this.items.set(items);
      this.hasMore.set(more);
      void this.refreshStorage();
      void this.loadConversations();
      const now = Date.now();
      for (const it of items) {
        const stale = it.status === 'indexing' && now - it.createdAt > STALE_INDEXING_MS;
        if (it.status === 'pending' || stale) void this.index(it.id, false);
        else if (it.status === 'indexing') this.watch(it.id);
      }
      clearInterval(this.resignTimer);
      this.resignTimer = setInterval(() => void this.resign(), RESIGN_MS);
    } catch (e) {
      this.loadError.set(e instanceof ApiError ? e.message : 'No pude cargar tu memoria');
    } finally {
      this.loading.set(false);
    }
  }

  async loadMore(): Promise<void> {
    const last = this.items().at(-1);
    if (!last || this.loading()) return;
    this.loading.set(true);
    try {
      const { items, more } = await this.repo.list(this.notebookId()!, last.createdAt);
      const known = new Set(this.items().map((it) => it.id));
      this.items.update((list) => [...list, ...items.filter((it) => !known.has(it.id))]);
      this.hasMore.set(more);
    } catch (e) {
      this.say(e instanceof ApiError ? e.message : 'No pude cargar más recuerdos');
    } finally {
      this.loading.set(false);
    }
  }

  /**
   * Guarda un recuerdo: la tarjeta aparece al instante, luego sube el archivo (si hay),
   * crea la fila y pide al Worker que lo indexe.
   */
  async addItem(text: string, file: Attachment | null): Promise<boolean> {
    const raw = text.trim();
    const type = detectType(raw, file?.kind ?? null);
    if (type === 'auto') return false;
    if (type === 'note' && raw.length > 10_000) { this.say('La nota supera los 10 000 caracteres'); return false; }

    const id = crypto.randomUUID();
    const nb = this.notebookId();
    if (!nb) return false;
    let item: MemoryItem;
    if (file?.kind === 'img') {
      item = { id, type: 'img', title: raw.slice(0, 300) || DEFAULT_IMG_TITLE, imageUrl: file.preview, status: 'indexing', content: '', createdAt: Date.now() };
    } else if (file?.kind === 'doc') {
      // Título: lo que escribí en la barra o, si nada, el nombre del archivo sin extensión.
      const title = raw || file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim() || file.name;
      item = { id, type: 'doc', title: title.slice(0, 300), fileName: file.name, status: 'indexing', content: '', createdAt: Date.now() };
    } else if (type === 'url') {
      const url = /^https?:\/\//i.test(raw) ? raw : 'https://' + raw;
      let title = raw;
      try { const u = new URL(url); title = u.hostname.replace(/^www\./, '') + (u.pathname === '/' ? '' : u.pathname); } catch { /* deja raw */ }
      item = { id, type, title: title.slice(0, 300), url, status: 'indexing', content: '', createdAt: Date.now() };
    } else {
      const first = raw.split('\n')[0];
      item = { id, type, title: first.length > 60 ? first.slice(0, 58) + '…' : first, status: 'indexing', content: raw, createdAt: Date.now() };
    }

    this.items.update((list) => [item, ...list]);
    this.newId.set(id);
    setTimeout(() => { if (this.newId() === id) this.newId.set(null); }, 1500);
    if (this.filter() !== 'all' && this.filter() !== type) this.filter.set('all');
    if (this.vp.mobile()) this.tab.set('mem');

    try {
      const imagePath = file ? await this.repo.uploadFile(id, file.blob, file.ext) : undefined;
      await this.repo.insert({ id, notebookId: nb, type, title: item.title, content: type === 'note' ? raw : undefined, url: item.url, imagePath, fileName: item.fileName });
      this.patchItem(id, { imagePath });
    } catch (e) {
      // No quedó nada a medias en la base: quito la tarjeta y aviso.
      this.items.update((list) => list.filter((x) => x.id !== id));
      this.say(e instanceof ApiError ? e.message : 'No pude guardar el recuerdo');
      return false;
    }
    if (file) void this.refreshStorage();
    void this.index(id, true);
    return true;
  }

  /** Abre el documento original: en la web se descarga; en la app, con el programa de Windows. */
  async openFile(item: MemoryItem): Promise<void> {
    try {
      await this.repo.openFile(item);
    } catch (e) {
      this.say(e instanceof ApiError ? e.message : 'No pude abrir el documento');
    }
  }

  /** "Leer con IA" (solo en la app): la IA elegida vuelve a leer una captura. */
  async readImage(id: string): Promise<void> {
    this.patchItem(id, { status: 'indexing' });
    try {
      await this.repo.readImage(id);
      const [it] = await this.repo.refresh([id]);
      if (it) this.patchItem(id, { title: it.title, content: it.content });
    } catch (e) {
      this.say(e instanceof ApiError ? e.message : 'No pude leer la imagen');
    }
    this.patchItem(id, { status: 'ready' });
  }

  retry(id: string): void {
    void this.index(id, true);
  }

  deleteItem(id: string): void {
    const it = this.byId().get(id);
    if (!it) return;
    this.commitDelete(); // si había otro pendiente, se borra ya
    this.items.update((list) => list.filter((x) => x.id !== id));
    if (this.previewId() === id) this.previewId.set(null);
    if (this.lightboxId() === id) this.lightboxId.set(null);
    this.undoItem.set(it);
    this.undoTimer = setTimeout(() => this.commitDelete(), 5000);
  }

  undoDelete(): void {
    const it = this.undoItem();
    if (!it) return;
    clearTimeout(this.undoTimer);
    this.undoItem.set(null);
    this.items.update((list) => [...list, it].sort((a, b) => b.createdAt - a.createdAt));
  }

  openItem(id: string): void {
    const closing = this.previewId() === id;
    this.previewId.set(closing ? null : id);
    this.pinnedCite.set(null);
    this.hoverCite.set(null);
    this.evForce.set(null);
    if (this.vp.mobile() && !closing) this.tab.set('ev');
  }

  toggleMem(): void {
    const next = !this.memOpen();
    this.memOpen.set(next);
    writePref('franx-mem-closed', next ? '0' : '1');
  }

  toggleEv(): void {
    this.evForce.set(!this.evOpen());
  }

  // ===== Citas =====
  enterCite(msgId: string, n: number): void {
    this.activeMsgId.set(msgId);
    this.hoverCite.set(n);
    this.previewId.set(null);
    if (!this.vp.mobile()) this.scrollToCard(n);
  }

  leaveCite(): void {
    this.hoverCite.set(null);
  }

  pinCite(msgId: string, n: number): void {
    this.activeMsgId.set(msgId);
    this.pinnedCite.set(n);
    this.hoverCite.set(n);
    this.previewId.set(null);
    this.evForce.set(null);
    if (this.vp.mobile()) this.tab.set('ev');
    this.scrollToCard(n);
  }

  showSources(msgId: string): void {
    this.activeMsgId.set(msgId);
    this.previewId.set(null);
    this.pinnedCite.set(null);
    this.hoverCite.set(null);
    this.evForce.set(null); // si cerré Evidencia a mano, "Ver fuentes" la vuelve a abrir
    if (this.vp.mobile()) this.tab.set('ev');
  }

  // ===== Chat =====

  /** Pregunta a Franx: RAG híbrido en el Worker, respuesta en streaming y citas validadas. */
  async ask(raw: string): Promise<void> {
    const q = raw.trim();
    if (!q || this.busy()) return;
    const run = ++this.run;
    this.abort?.abort();
    const ctrl = (this.abort = new AbortController());

    this.messages.update((l) => [...l, { id: uid('u'), role: 'user', content: q, sources: [], createdAt: Date.now() }]);
    this.thinking.set(true);
    this.thinkStep.set(0);
    this.pinnedCite.set(null);
    this.hoverCite.set(null);
    if (this.vp.mobile()) this.tab.set('chat');
    this.later(run, () => { if (this.thinkStep() === 0) this.thinkStep.set(1); }, 450);

    let aid: string | null = null;
    let sources: Source[] = [];
    const startAnswer = (content: string, streaming: boolean) => {
      aid = uid('a');
      this.messages.update((l) => [...l, { id: aid!, role: 'assistant', content, sources, streaming, createdAt: Date.now() }]);
      this.thinking.set(false);
      this.flashN.set(null);
      this.evForce.set(null);
      this.activeMsgId.set(aid);
      this.previewId.set(null);
    };

    try {
      await this.chat.ask(q, this.conversationId(), this.notebookId()!, {
        meta: (e) => {
          if (run !== this.run) return;
          this.conversationId.set(e.conversationId);
          sources = e.sources.map(({ n, itemId, quote, bm25, vec, rrf }) => ({ n, itemId, quote, bm25, vec, rrf }));
          this.thinkStep.set(2);
          void this.ensureItems(sources.map((s) => s.itemId));
        },
        delta: (t) => {
          if (run !== this.run) return;
          if (!aid) startAnswer('', true);
          const before = this.messages().find((m) => m.id === aid)!.content;
          const after = before + t;
          this.patchMsg(aid!, (m) => ({ ...m, content: after }));
          const seen = new Set([...before.matchAll(/\[(\d{1,2})\]/g)].map((m) => +m[1]));
          for (const m of after.matchAll(/\[(\d{1,2})\]/g)) {
            const n = +m[1];
            if (!seen.has(n) && sources.some((s) => s.n === n)) { this.flash(n); seen.add(n); }
          }
        },
        done: (e) => {
          if (run !== this.run || !aid) return;
          const cited = new Set(e.cited);
          this.patchMsg(aid, (m) => ({ ...m, content: e.content ?? m.content, streaming: false, latencyMs: e.latencyMs, sources: m.sources.filter((s) => cited.has(s.n)) }));
        },
        error: (e) => {
          if (run !== this.run) return;
          if (aid) {
            this.patchMsg(aid, (m) => ({ ...m, streaming: false }));
            if (environment.desktop) this.say('La respuesta quedó incompleta. ' + e.message);
          } else startAnswer(e.message, false);
          if (e.quota) this.say(QUOTA_MSG);
        },
      }, ctrl.signal);
    } catch (e) {
      if (run !== this.run || (e as Error)?.name === 'AbortError') return;
      const msg = e instanceof ApiError ? e.message : 'No pude conectar con Franx';
      if (aid) this.patchMsg(aid, (m) => ({ ...m, streaming: false }));
      else startAnswer(msg + '. Revisa tu conexión e inténtalo otra vez.', false);
    } finally {
      if (run === this.run) {
        this.thinking.set(false);
        if (aid) this.patchMsg(aid, (m) => (m.streaming ? { ...m, streaming: false } : m));
        void this.loadConversations();
      }
    }
  }

  newConversation(): void {
    this.run++;
    this.abort?.abort();
    this.thinking.set(false);
    this.messages.set([]);
    this.conversationId.set(null);
    this.activeMsgId.set(null);
    this.pinnedCite.set(null);
    this.hoverCite.set(null);
    this.previewId.set(null);
    this.flashN.set(null);
  }

  async loadConversations(): Promise<void> {
    const nb = this.notebookId();
    if (!nb) return;
    try {
      const list = await this.chat.conversations(nb);
      if (nb === this.notebookId()) this.conversations.set(list);
    } catch { /* la lista es opcional */ }
  }

  /** Abre una conversación guardada: sus mensajes y citas funcionan igual que al crearse. */
  async openConversation(id: string): Promise<void> {
    if (this.busy() && this.conversationId() !== id) this.newConversation();
    try {
      const msgs = await this.chat.messages(id);
      this.run++;
      this.conversationId.set(id);
      this.messages.set(msgs);
      this.activeMsgId.set([...msgs].reverse().find((m) => m.role === 'assistant' && m.sources.length)?.id ?? null);
      this.pinnedCite.set(null);
      this.hoverCite.set(null);
      this.previewId.set(null);
      this.evForce.set(null);
      if (this.vp.mobile()) this.tab.set('chat');
      void this.ensureItems(msgs.flatMap((m) => m.sources.map((s) => s.itemId)));
    } catch (e) {
      this.say(e instanceof ApiError ? e.message : 'No pude abrir la conversación');
    }
  }

  async deleteConversation(id: string): Promise<void> {
    try {
      await this.chat.deleteConversation(id);
      this.conversations.update((l) => l.filter((c) => c.id !== id));
      if (this.conversationId() === id) this.newConversation();
    } catch (e) {
      this.say(e instanceof ApiError ? e.message : 'No pude borrar la conversación');
    }
  }

  // ===== Cuadernos =====

  /** Abre otro cuaderno: chat, Evidencia y filtros empiezan de cero. */
  async openNotebook(id: string): Promise<void> {
    if (!this.notebooks().some((n) => n.id === id)) return;
    this.home.set(false);
    if (id === this.notebookId()) return;
    this.commitDelete();
    writePref(NOTEBOOK_PREF, id);
    this.switchTo(id);
    await this.loadItems();
  }

  /** El último que se abrió, o el primero: para guardar algo sin pasar por la pantalla inicial. */
  openLastNotebook(): Promise<void> {
    const saved = readPref(NOTEBOOK_PREF);
    const nb = this.notebooks().find((n) => n.id === saved) ?? this.notebooks()[0];
    return nb ? this.openNotebook(nb.id) : Promise.resolve();
  }

  /** Vuelve a la pantalla de cuadernos. El abierto queda como estaba, por si se regresa a él. */
  goHome(): void {
    this.commitDelete();
    this.lightboxId.set(null);
    this.home.set(true);
    this.nbRepo.list().then((l) => this.notebooks.set(l), () => { /* se quedan los que ya se ven */ });
  }

  private switchTo(id: string | null): void {
    this.newConversation();
    this.notebookId.set(id);
    this.items.set([]);
    this.conversations.set([]);
    this.extraItems.set(new Map());
    this.filter.set('all');
    this.evForce.set(null);
    this.lightboxId.set(null);
  }

  async createNotebook(name: string): Promise<boolean> {
    if (!name.trim()) return false;
    try {
      const nb = await this.nbRepo.create(name);
      this.notebooks.update((l) => [...l, nb]);
      await this.openNotebook(nb.id);
      return true;
    } catch (e) {
      this.say(e instanceof ApiError ? e.message : 'No pude crear el cuaderno');
      return false;
    }
  }

  async renameNotebook(id: string, name: string): Promise<boolean> {
    if (!name.trim()) return false;
    try {
      await this.nbRepo.rename(id, name);
      const clean = name.trim().replace(/\s+/g, ' ').slice(0, 60);
      this.notebooks.update((l) => l.map((n) => (n.id === id ? { ...n, name: clean } : n)));
      return true;
    } catch (e) {
      this.say(e instanceof ApiError ? e.message : 'No pude renombrar el cuaderno');
      return false;
    }
  }

  /** Pregunta y borra el cuaderno con sus recuerdos, archivos y conversaciones. El último no se puede borrar. */
  async deleteNotebook(id: string): Promise<void> {
    const nb = this.notebooks().find((n) => n.id === id);
    if (!nb || this.notebooks().length <= 1) return;
    try {
      const s = await this.nbRepo.stats(id);
      const lost = `${s.items} ${s.items === 1 ? 'recuerdo' : 'recuerdos'} y ${s.conversations} ${s.conversations === 1 ? 'conversación' : 'conversaciones'}`;
      if (!confirm(`¿Borrar el cuaderno “${nb.name}”?\n\nSe borrarán ${lost}. No se puede deshacer.`)) return;
      await this.nbRepo.remove(id);
      if (this.notebookId() === id) {
        this.switchTo(null);
        this.home.set(true);
      }
      this.notebooks.update((l) => l.filter((n) => n.id !== id));
      void this.refreshStorage();
    } catch (e) {
      this.say(e instanceof ApiError ? e.message : 'No pude borrar el cuaderno');
    }
  }

  /** Mueve un recuerdo a otro cuaderno: sale del feed actual. */
  async moveItem(itemId: string, notebookId: string): Promise<void> {
    const it = this.byId().get(itemId);
    const target = this.notebooks().find((n) => n.id === notebookId);
    if (!it || !target || notebookId === this.notebookId()) return;
    try {
      await this.repo.move(itemId, notebookId);
      this.items.update((l) => l.filter((x) => x.id !== itemId));
      if (this.previewId() === itemId) this.previewId.set(null);
      this.say(`Movido a ${target.name}.`);
    } catch (e) {
      this.say(e instanceof ApiError ? e.message : 'No pude mover el recuerdo');
    }
  }

  // ===== Bienvenida =====
  closeWelcome(): void {
    writePref('franx-welcomed', '1');
    this.welcome.set(false);
  }

  // ===== Internos =====
  private run = 0;
  private abort?: AbortController;
  private undoTimer?: ReturnType<typeof setTimeout>;
  private noticeTimer?: ReturnType<typeof setTimeout>;
  private resignTimer?: ReturnType<typeof setInterval>;
  private pollTimer?: ReturnType<typeof setTimeout>;
  /** itemId → momento en que empecé a seguirlo. */
  private readonly watching = new Map<string, number>();

  say(text: string): void {
    this.notice.set(text);
    clearTimeout(this.noticeTimer);
    this.noticeTimer = setTimeout(() => this.notice.set(null), 6000);
  }

  async refreshStorage(): Promise<void> {
    try { this.usage.set(await this.nbRepo.usage()); } catch { /* indicador opcional */ }
  }

  /** Pide al Worker que indexe y empieza a seguir el estado. */
  private async index(id: string, loud: boolean): Promise<void> {
    this.patchItem(id, { status: 'indexing', error: undefined });
    try {
      await this.repo.ingest(id);
      this.watch(id);
    } catch (e) {
      const msg = e instanceof ApiError ? e.message : 'No pude conectar con Franx';
      // Queda en espera: se reintenta la próxima vez que abra la app.
      this.patchItem(id, { status: 'pending', error: msg });
      if (loud) this.say(msg + '. Lo intentaré de nuevo la próxima vez que abras Franx.');
    }
  }

  private watch(id: string): void {
    this.watching.set(id, Date.now());
    if (!this.pollTimer) this.pollTimer = setTimeout(() => void this.poll(), POLL_MS);
  }

  /** Consulta corta del estado de los recuerdos que se están indexando. */
  private async poll(): Promise<void> {
    this.pollTimer = undefined;
    const ids = [...this.watching.keys()];
    if (!ids.length) return;
    try {
      const fresh = await this.repo.refresh(ids);
      let quota = false;
      const done: MemoryItem[] = [];
      for (const f of fresh) {
        if (f.status === 'indexing') continue;
        this.watching.delete(f.id);
        if (f.status === 'pending' && f.error === 'quota') quota = true;
        done.push(f);
      }
      // Recuerdos que ya no existen o que tardan demasiado: dejo de seguirlos.
      const now = Date.now();
      for (const id of ids) {
        if (!fresh.some((f) => f.id === id)) this.watching.delete(id);
        else if (!environment.desktop && now - this.watching.get(id)! > POLL_GIVE_UP_MS) this.watching.delete(id);
      }
      for (const f of done) {
        const cur = this.byId().get(f.id);
        // Conservo la imagen que ya se ve (local o firmada) para que no parpadee.
        this.patchItem(f.id, { title: f.title, content: f.content, status: f.status, error: f.error, url: f.url, imagePath: f.imagePath, fileName: f.fileName, imageUrl: cur?.imageUrl });
      }
      if (quota) this.say(QUOTA_MSG);
    } catch { /* lo intento en la próxima vuelta */ }
    if (this.watching.size) this.pollTimer = setTimeout(() => void this.poll(), POLL_MS);
  }

  /** Renueva las URLs firmadas antes de que venzan. */
  private async resign(): Promise<void> {
    const signed = await this.repo.withImages(this.items().filter((it) => it.type === 'img' && it.imagePath && !it.imageUrl?.startsWith('blob:')));
    const byId = new Map(signed.map((it) => [it.id, it.imageUrl]));
    this.items.update((list) => list.map((it) => (byId.has(it.id) ? { ...it, imageUrl: byId.get(it.id) } : it)));
  }

  private commitDelete(): void {
    clearTimeout(this.undoTimer);
    const it = this.undoItem();
    if (!it) return;
    this.undoItem.set(null);
    this.repo.remove(it).then(
      () => { if (it.imagePath) void this.refreshStorage(); },
      () => {
        this.items.update((list) => [...list, it].sort((a, b) => b.createdAt - a.createdAt));
        this.say('No pude eliminar el recuerdo. Lo dejé donde estaba.');
      },
    );
  }

  private later(run: number, fn: () => void, ms: number): void {
    setTimeout(() => { if (run === this.run) fn(); }, ms);
  }

  private patchItem(id: string, patch: Partial<MemoryItem>): void {
    this.items.update((list) => list.map((it) => (it.id === id ? { ...it, ...patch } : it)));
  }

  private patchMsg(id: string, fn: (m: ChatMessage) => ChatMessage): void {
    this.messages.update((list) => list.map((m) => (m.id === id ? fn(m) : m)));
  }

  /** Trae los recuerdos citados que no están en la página cargada de Memoria (para Evidencia). */
  private async ensureItems(ids: (string | null)[]): Promise<void> {
    const missing = [...new Set(ids.filter((id): id is string => !!id && !this.byId().has(id)))];
    if (!missing.length) return;
    try {
      const found = await this.repo.withImages(await this.repo.refresh(missing));
      this.extraItems.update((m) => { const next = new Map(m); for (const it of found) next.set(it.id, it); return next; });
    } catch { /* si no se puede, Evidencia muestra "Fuente eliminada" */ }
  }

  /** Destella la cita que acaba de aparecer y lleva su tarjeta a la vista. */
  private flash(n: number): void {
    this.flashN.set(n);
    setTimeout(() => { if (this.flashN() === n) this.flashN.set(null); }, 1200);
    if (!this.vp.mobile()) this.scrollToCard(n);
  }

  private scrollToCard(n: number): void {
    // Desplaza solo la lista de Evidencia para que la tarjeta quede con su encabezado a la vista
    // (scrollIntoView cortaba el encabezado de las tarjetas altas y podía mover el layout).
    setTimeout(() => {
      const card = document.getElementById('ev-' + n);
      const list = card?.closest<HTMLElement>('.fx-scroll');
      if (!card || !list) return;
      const top = card.getBoundingClientRect().top - list.getBoundingClientRect().top + list.scrollTop - 8;
      list.scrollTo({ top, behavior: 'smooth' });
    }, 40);
  }
}
