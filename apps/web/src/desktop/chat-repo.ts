import { Injectable } from '@angular/core';
import { ChatMessage, Source } from '../app/core/models';
import { call, run } from './bridge';

export interface Conversation { id: string; title: string; updatedAt: number }

export interface AskHandlers {
  meta(e: { conversationId: string; sources: Source[] }): void;
  delta(text: string): void;
  done(e: { messageId: string; latencyMs: number; cited: number[]; content?: string }): void;
  error(e: { message: string; quota: boolean }): void;
}

interface Answer { messageId: string | null; content: string; cited: number[]; latencyMs: number }

/** Conversaciones y preguntas en esta computadora. Mismos métodos que la versión web. */
@Injectable({ providedIn: 'root' })
export class ChatRepo {
  conversations(notebookId: string): Promise<Conversation[]> { return call('chat.list', { notebookId }); }
  messages(id: string): Promise<ChatMessage[]> { return call('chat.messages', { id }); }
  deleteConversation(id: string): Promise<void> { return call('chat.remove', { id }); }

  async ask(question: string, conversationId: string | null, notebookId: string, h: AskHandlers, signal: AbortSignal): Promise<void> {
    try {
      const r = await run<Answer>('chat.ask', { question, conversationId, notebookId }, (type, data) => {
        if (signal.aborted) return;
        if (type === 'meta') h.meta(data as Parameters<AskHandlers['meta']>[0]);
        else if (type === 'delta') h.delta(data as string);
      }, signal);
      if (!signal.aborted) h.done({ messageId: r.messageId ?? '', latencyMs: r.latencyMs, cited: r.cited, content: r.content });
    } catch (e) {
      if (!signal.aborted) h.error({ message: e instanceof Error ? e.message : 'No pude responder', quota: false });
    }
  }
}
