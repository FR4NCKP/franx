import { lookup } from 'node:dns';
import { type IncomingMessage, type RequestOptions, request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { BlockList, type LookupFunction, isIP } from 'node:net';
import type { Readable } from 'node:stream';
import { getCACertificates } from 'node:tls';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';
import { Parser } from 'htmlparser2';
import { LaterError, UserError } from './errors.ts';

const MAX_BYTES = 3 * 1024 * 1024;
const TIMEOUT_MS = 20_000;
const MAX_HOPS = 5;

export interface Page { title: string; description: string; text: string }

// Direcciones que no son de internet: esta computadora, el router y la red de la casa o del trabajo.
const PRIVATE = new BlockList();
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3]] as const) PRIVATE.addSubnet(net, bits, 'ipv4');
for (const [net, bits] of [['2001::', 32], ['2001:db8::', 32], ['2002::', 16]] as const) PRIVATE.addSubnet(net, bits, 'ipv6');
const PUBLIC6 = new BlockList();
PUBLIC6.addSubnet('2000::', 3, 'ipv6');

export function isPrivate(ip: string): boolean {
  const v = isIP(ip);
  return v === 4 ? PRIVATE.check(ip, 'ipv4') : v === 6 ? !PUBLIC6.check(ip, 'ipv6') || PRIVATE.check(ip, 'ipv6') : true;
}

class PrivateError extends UserError { constructor() { super('Ese enlace es de tu red local. Franx solo guarda páginas de internet.'); } }

// Se revisa la dirección a la que de verdad se va a conectar, así un dominio no puede apuntar a la red local.
const guarded: LookupFunction = (host, options, done) => lookup(host, { ...options, all: true }, (err, list) => {
  if (err) return done(err, []);
  if (!list.length || list.some((a) => isPrivate(a.address))) return done(new PrivateError() as NodeJS.ErrnoException, []);
  return options.all ? done(null, list) : done(null, list[0].address, list[0].family);
});

let ca: string[] | undefined;

export interface PageOptions {
  signal?: AbortSignal;
  /** ¿Hay internet? Si no, el enlace queda en espera en vez de marcarse como error. */
  online?: () => boolean;
  /** Solo en pruebas: servidor de esta computadora que sí se puede leer. */
  trusted?: string;
}

/** Lee una página y saca su título, su descripción y su texto. */
export async function readPage(raw: string, { signal, online = () => true, trusted }: PageOptions = {}): Promise<Page> {
  const limit = AbortSignal.timeout(TIMEOUT_MS);
  const stop = signal ? AbortSignal.any([signal, limit]) : limit;
  try {
    let url = parseUrl(raw);
    for (let hop = 0; hop <= MAX_HOPS; hop++) {
      const res = await get(url, stop, url.origin === trusted);
      const status = res.statusCode ?? 0;
      if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) {
        res.destroy();
        url = parseUrl(new URL(res.headers.location, url).href);
        continue;
      }
      if (status < 200 || status > 299) {
        res.destroy();
        throw new UserError(status === 404 || status === 410 ? 'Esa página ya no existe' : status >= 500 ? `La página tiene problemas ahora mismo (${status})` : `La página no deja que Franx la lea (${status}). Copia su texto y guárdalo como nota.`);
      }
      const type = res.headers['content-type'] ?? 'text/html';
      if (!/^(text\/html|text\/plain|application\/xhtml)/i.test(type)) {
        res.destroy();
        throw new UserError('Ese enlace es un archivo, no una página. Descárgalo y guárdalo como captura o documento.');
      }
      const body = decode(await collect(res), type);
      const page = /^text\/plain/i.test(type) ? { title: '', description: '', text: clean(body) } : parseHtml(body);
      if (!page.text && !page.title && !page.description) throw new UserError('La página no tiene texto que Franx pueda leer');
      return page;
    }
    throw new UserError('El enlace da demasiadas vueltas y no llega a ninguna página');
  } catch (e) {
    if (e instanceof UserError) throw e;
    if (!online()) throw new LaterError('No hay internet. Se leerá cuando vuelvas a abrir Franx.');
    if (limit.aborted) throw new UserError('La página tardó demasiado en responder');
    const code = (e as NodeJS.ErrnoException).code ?? '';
    throw new UserError(code === 'ENOTFOUND' ? 'No encontré esa página. Revisa que el enlace esté bien escrito.' : /CERT|SSL|TLS/i.test(code) ? 'La conexión con esa página no es segura, así que no la abrí' : 'No pude abrir la página');
  }
}

function parseUrl(raw: string): URL {
  let u: URL;
  try { u = new URL(raw); } catch { throw new UserError('Ese enlace no es válido'); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new UserError('Solo se pueden guardar enlaces http o https');
  return u;
}

function get(url: URL, signal: AbortSignal, trusted: boolean): Promise<IncomingMessage> {
  const host = url.hostname.replace(/^\[|\]$/g, '');
  // Con una IP escrita directamente no hay búsqueda de nombre, así que se revisa aquí.
  if (!trusted && isIP(host) && isPrivate(host)) throw new PrivateError();
  const secure = url.protocol === 'https:';
  const options: RequestOptions & { ca?: string[] } = {
    host, port: url.port || undefined, path: url.pathname + url.search, signal, ...(trusted ? {} : { lookup: guarded }),
    headers: { host: url.host, accept: 'text/html,text/plain;q=0.9', 'accept-language': 'es,en;q=0.7', 'accept-encoding': 'gzip, deflate, br', 'user-agent': 'Mozilla/5.0 (compatible; FranxBot/1.0)' },
  };
  // Los de Windows también valen: varios antivirus revisan las páginas con su propio certificado.
  if (secure) options.ca = ca ??= [...new Set([...getCACertificates('default'), ...getCACertificates('system')])];
  return new Promise((resolve, reject) => (secure ? httpsRequest : httpRequest)(options, resolve).on('error', reject).end());
}

/** Descomprime y corta en el tope, también si el tamaño real se descubre al descomprimir. */
async function collect(res: IncomingMessage): Promise<Buffer> {
  const encoding = res.headers['content-encoding']?.trim().toLowerCase();
  const inflate = encoding === 'gzip' || encoding === 'x-gzip' ? createGunzip() : encoding === 'br' ? createBrotliDecompress() : encoding === 'deflate' ? createInflate() : null;
  let body: Readable = res;
  if (inflate) {
    res.on('error', (e) => inflate.destroy(e));
    body = res.pipe(inflate);
  }
  const parts: Buffer[] = [];
  let size = 0;
  try {
    for await (const chunk of body as AsyncIterable<Buffer>) {
      parts.push(chunk);
      size += chunk.length;
      if (size >= MAX_BYTES) break;
    }
  } finally {
    res.destroy();
  }
  return Buffer.concat(parts).subarray(0, MAX_BYTES);
}

function decode(bytes: Buffer, type: string): string {
  const declared = type.match(/charset=["']?([\w-]+)/i)?.[1] ?? bytes.subarray(0, 2048).toString('latin1').match(/<meta[^>]+charset=["']?([\w-]+)/i)?.[1];
  try { return new TextDecoder(declared || 'utf-8').decode(bytes); } catch { return new TextDecoder().decode(bytes); }
}

const SKIP = new Set(['script', 'style', 'noscript', 'svg', 'nav', 'footer', 'header', 'iframe', 'template', 'head', 'button', 'select']);
const BLOCK = new Set(['p', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'pre', 'tr', 'blockquote', 'div', 'section', 'article', 'dt', 'dd', 'figcaption', 'table', 'ul', 'ol']);

export function parseHtml(html: string): Page {
  let [title, ogTitle, description, ogDescription, text] = ['', '', '', '', ''];
  let skip = 0;
  let inTitle = false;
  const p = new Parser({
    onopentag(name, a) {
      if (name === 'title' && !title && skip <= 1) inTitle = true;
      else if (name === 'meta') {
        const key = (a.property ?? a.name ?? '').toLowerCase();
        if (key === 'og:title') ogTitle ||= a.content ?? '';
        else if (key === 'description') description ||= a.content ?? '';
        else if (key === 'og:description') ogDescription ||= a.content ?? '';
      } else if (name === 'br') text += '\n';
      if (SKIP.has(name)) skip++;
      else if (!skip && BLOCK.has(name)) text += '\n';
    },
    ontext(t) { if (inTitle) title += t; else if (!skip) text += t.replace(/\s+/g, ' '); },
    onclosetag(name) {
      if (name === 'title') inTitle = false;
      if (SKIP.has(name)) skip = Math.max(0, skip - 1);
      else if (!skip && BLOCK.has(name)) text += '\n';
      else if (!skip && (name === 'td' || name === 'th')) text += ' ';
    },
  }, { decodeEntities: true });
  p.write(html);
  p.end();
  const one = (s: string) => clean(s).replace(/\s+/g, ' ');
  return { title: one(ogTitle || title), description: one(description || ogDescription), text: clean(text) };
}

function clean(s: string): string {
  return s.replace(/\0/g, '').replace(/[^\S\n]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
