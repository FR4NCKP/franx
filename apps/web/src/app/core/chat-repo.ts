import { Injectable, inject } from '@angular/core';
import { environment } from '../../environments/environment';
import { AuthService, supabase } from './auth';
import { ApiError } from './memory-repo';
import { ChatMessage, Source } from './models';

export interface Conversation {
  id: string;
  title: string;
  updatedAt: number;
}

export interface AskHandlers {
  meta(e: { conversationId: string; sources: (Source & { chunkId: string })[] }): void;
  delta(text: string): void;
  done(e: { messageId: string; latencyMs: number; cited: number[]; content?: string }): void;
  error(e: { message: string; quota: boolean }): void;
}

interface SourceRow { n: number; item_id: string | null; quote: string; score_bm25: number | null; score_vec: number | null; score_rrf: number | null }
interface MessageRow { id: string; role: 'user' | 'assistant'; content: string; latency_ms: number | null; created_at: string; message_sources: SourceRow[] }

/** Conversaciones guardadas (Supabase) y preguntas al Worker en streaming (SSE). */
@Injectable({ providedIn: 'root' })
export class ChatRepo {
  private readonly auth = inject(AuthService);

  async conversations(notebookId: string): Promise<Conversation[]> {
    const { data, error } = await supabase.from('conversations').select('id, title, updated_at').eq('notebook_id', notebookId).order('updated_at', { ascending: false }).limit(40);
    if (error) throw new ApiError(500, 'No pude cargar tus conversaciones');
    return (data ?? []).map((c) => ({ id: c.id, title: c.title || 'Conversación', updatedAt: Date.parse(c.updated_at) }));
  }

  async messages(conversationId: string): Promise<ChatMessage[]> {
    const { data, error } = await supabase.from('messages')
      .select('id, role, content, latency_ms, created_at, message_sources(n, item_id, quote, score_bm25, score_vec, score_rrf)')
      .eq('conversation_id', conversationId).order('created_at', { ascending: true });
    if (error) throw new ApiError(500, 'No pude abrir la conversación');
    return ((data ?? []) as MessageRow[]).map((m) => ({
      id: m.id, role: m.role, content: m.content, latencyMs: m.latency_ms ?? undefined, createdAt: Date.parse(m.created_at),
      sources: (m.message_sources ?? []).sort((a, b) => a.n - b.n).map((s) => ({
        n: s.n, itemId: s.item_id, quote: s.quote, bm25: s.score_bm25 ?? 0, vec: s.score_vec ?? 0, rrf: s.score_rrf ?? 0,
      })),
    }));
  }

  async deleteConversation(id: string): Promise<void> {
    const { error } = await supabase.from('conversations').delete().eq('id', id);
    if (error) throw new ApiError(500, 'No pude borrar la conversación');
  }

  /** Pregunta al Worker y va entregando la respuesta por eventos SSE. */
  async ask(question: string, conversationId: string | null, notebookId: string, h: AskHandlers, signal: AbortSignal): Promise<void> {
    const token = this.auth.session()?.access_token;
    if (!token) throw new ApiError(401, 'Sin sesión');
    const res = await fetch(`${environment.apiUrl}/ask`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ question, conversationId, notebookId }),
      signal,
    }).catch((e) => {
      if (e?.name === 'AbortError') throw e;
      throw new ApiError(0, 'No pude conectar con Franx');
    });
    if (!res.ok || !res.body) {
      const body = await res.json().catch(() => ({}));
      throw new ApiError(res.status, body.error ?? 'Franx no pudo responder');
    }

    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buf = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += value;
      let sep: number;
      while ((sep = buf.indexOf('\n\n')) >= 0) {
        const block = buf.slice(0, sep);
        buf = buf.slice(sep + 2);
        const event = block.match(/^event: (.+)$/m)?.[1];
        const data = block.match(/^data: (.+)$/m)?.[1];
        if (!event || !data) continue;
        const payload = JSON.parse(data);
        if (event === 'meta') h.meta(payload);
        else if (event === 'delta') h.delta(payload.t);
        else if (event === 'done') h.done(payload);
        else if (event === 'error') h.error(payload);
      }
    }
  }
}
