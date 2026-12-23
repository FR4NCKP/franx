import { strFromU8, unzipSync } from 'fflate';
import { Parser } from 'htmlparser2';
import { UserError } from './errors.ts';

export const DOC_EXTS = ['pdf', 'docx', 'xlsx', 'txt', 'md', 'csv'] as const;
/** Unas 600 páginas. Lo que sobra no se guarda como texto, pero el documento original queda entero. */
export const TEXT_MAX = 1_000_000;
const CUT_NOTE = '\n\n[Texto recortado: Franx lee el primer millón de caracteres.]';
/** Un .docx o .xlsx es un zip: sin este tope, uno malicioso podría ocupar toda la memoria al abrirse. */
const UNZIPPED_MAX = 300e6;
const DAMAGED = 'No pude leer el documento. Puede estar dañado.';

/** Texto de un documento. Corre en un hilo aparte (doc-worker.ts). */
export async function extractText(bytes: Uint8Array, ext: string): Promise<string> {
  let text: string;
  try {
    text = ext === 'pdf' ? await pdf(bytes) : ext === 'docx' ? docx(bytes) : ext === 'xlsx' ? xlsx(bytes) : plain(bytes);
  } catch (e) {
    throw e instanceof UserError ? e : new UserError(DAMAGED);
  }
  text = text.replace(/\0/g, '').replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (text.replace(/[^\p{L}\p{N}]/gu, '').length < 3) {
    throw new UserError(ext === 'pdf' ? 'Este PDF no tiene texto: parece un escaneo. Guarda sus páginas como capturas.' : 'El documento no tiene texto');
  }
  return clip(text);
}

export function clip(text: string): string {
  return text.length > TEXT_MAX ? text.slice(0, TEXT_MAX - CUT_NOTE.length) + CUT_NOTE : text;
}

/** UTF-8 o UTF-16; si no lo es, el formato que usan los programas antiguos de Windows en español. */
function plain(bytes: Uint8Array): string {
  if ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff)) return new TextDecoder(bytes[0] === 0xff ? 'utf-16le' : 'utf-16be').decode(bytes);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return new TextDecoder('windows-1252').decode(bytes); }
}

async function pdf(bytes: Uint8Array): Promise<string> {
  const { extractText: read, getDocumentProxy } = await import('unpdf');
  const doc = await getDocumentProxy(bytes, { verbosity: 0 }).catch((e: Error) => {
    throw new UserError(e.name === 'PasswordException' ? 'Este PDF tiene contraseña. Guarda una copia sin contraseña y vuelve a intentarlo.' : DAMAGED);
  });
  return (await read(doc, { mergePages: false })).text.join('\n\n');
}

function unzip(bytes: Uint8Array, wanted: RegExp): Map<string, string> {
  let total = 0;
  // Los .docx y .xlsx con contraseña no son un zip, sino otro formato (D0 CF 11 E0).
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf) throw new UserError('Este documento tiene contraseña o es de una versión antigua de Office. Guárdalo sin contraseña como .docx o .xlsx.');
  const files = unzipSync(bytes, {
    filter: (f) => {
      if (!wanted.test(f.name)) return false;
      total += f.originalSize;
      if (total > UNZIPPED_MAX) throw new UserError('El documento es demasiado grande para leerlo');
      return true;
    },
  });
  return new Map(Object.entries(files).map(([name, data]) => [name, strFromU8(data)]));
}

function xml(source: string, on: { open?(tag: string, attrs: Record<string, string>): void; text?(t: string): void; close?(tag: string): void }): void {
  const p = new Parser({ onopentag: (n, a) => on.open?.(n, a), ontext: (t) => on.text?.(t), onclosetag: (n) => on.close?.(n) }, { xmlMode: true, decodeEntities: true });
  p.write(source);
  p.end();
}

function docx(bytes: Uint8Array): string {
  const files = unzip(bytes, /^word\/(document|footnotes|endnotes)\.xml$/);
  if (!files.has('word/document.xml')) throw new UserError(DAMAGED);
  let out = '';
  for (const name of ['word/document.xml', 'word/footnotes.xml', 'word/endnotes.xml']) {
    let inText = false;
    let cell = 0; // dentro de una tabla, los párrafos de una celda van en la misma línea
    let skip = 0; // Word repite los cuadros de texto en un formato antiguo (mc:Fallback)
    xml(files.get(name) ?? '', {
      open: (t) => {
        if (t === 'mc:Fallback') skip++;
        else if (t === 'w:t') inText = true;
        else if (t === 'w:tab') out += '\t';
        else if (t === 'w:br' || t === 'w:cr') out += '\n';
        else if (t === 'w:tc') cell++;
      },
      text: (t) => { if (inText && !skip) out += t; },
      close: (t) => {
        if (t === 'mc:Fallback') skip--;
        else if (t === 'w:t') inText = false;
        else if (t === 'w:p') out += cell ? ' ' : '\n';
        else if (t === 'w:tc') { cell--; out = out.trimEnd() + ' | '; }
        else if (t === 'w:tr') out = out.replace(/ \| $/, '') + '\n';
        else if (t === 'w:tbl') out += '\n';
      },
    });
    out += '\n';
  }
  return out;
}

function xlsx(bytes: Uint8Array): string {
  const files = unzip(bytes, /^xl\/(workbook\.xml|styles\.xml|sharedStrings\.xml|_rels\/workbook\.xml\.rels|worksheets\/[^/]+\.xml)$/i);
  const get = (name: string) => files.get(name) ?? '';
  if (!get('xl/workbook.xml')) throw new UserError(DAMAGED);

  const shared: string[] = [];
  let on = false;
  let phonetic = false;
  xml(get('xl/sharedStrings.xml'), {
    open: (t) => { if (t === 'si') shared.push(''); else if (t === 't') on = true; else if (t === 'rPh') phonetic = true; },
    text: (t) => { if (on && !phonetic && shared.length) shared[shared.length - 1] += t; },
    close: (t) => { if (t === 't') on = false; else if (t === 'rPh') phonetic = false; },
  });

  // Excel guarda las fechas como números: solo el formato de la celda dice que son fechas.
  const formats = new Map<number, string>();
  const isDate: boolean[] = [];
  let inCells = false;
  xml(get('xl/styles.xml'), {
    open: (t, a) => {
      if (t === 'numFmt') formats.set(+a.numFmtId, a.formatCode ?? '');
      else if (t === 'cellXfs') inCells = true;
      else if (t === 'xf' && inCells) {
        const n = +a.numFmtId;
        const code = (formats.get(n) ?? '').replace(/"[^"]*"|\\.|\[[^\]]*\]/g, '');
        isDate.push((n >= 14 && n <= 22) || (n >= 45 && n <= 47) || /[ymdhs]/i.test(code.replace(/general/gi, '')));
      }
    },
    close: (t) => { if (t === 'cellXfs') inCells = false; },
  });

  const paths = new Map<string, string>();
  xml(get('xl/_rels/workbook.xml.rels'), { open: (t, a) => { if (t === 'Relationship') paths.set(a.Id, a.Target.startsWith('/') ? a.Target.slice(1) : 'xl/' + a.Target); } });
  const sheets: { name: string; path: string }[] = [];
  let from1904 = false;
  xml(get('xl/workbook.xml'), {
    open: (t, a) => {
      if (t === 'sheet' && a.state !== 'veryHidden') sheets.push({ name: a.name, path: paths.get(a['r:id']) ?? '' });
      else if (t === 'workbookPr') from1904 = a.date1904 === '1' || a.date1904 === 'true';
    },
  });

  const parts: string[] = [];
  let size = 0;
  for (const s of sheets) {
    const rows: string[] = [];
    let row: string[] = [];
    let cell = { type: '', style: 0, value: '' };
    let read = false;
    xml(get(s.path), {
      open: (t, a) => {
        if (t === 'row') row = [];
        else if (t === 'c') cell = { type: a.t ?? 'n', style: +(a.s ?? 0), value: '' };
        else if (t === 'v' || t === 't') read = true;
      },
      text: (t) => { if (read) cell.value += t; },
      close: (t) => {
        if (t === 'v' || t === 't') read = false;
        else if (t === 'c') {
          const v = cell.value;
          const shown = v === '' ? '' : cell.type === 's' ? shared[+v] ?? '' : cell.type === 'b' ? (v === '1' ? 'Sí' : 'No')
            : cell.type === 'n' ? (isDate[cell.style] ? date(+v, from1904) : String(+(+v).toPrecision(15))) : v;
          if (shown.trim()) row.push(shown.replace(/\s+/g, ' ').trim());
        } else if (t === 'row' && row.length && size <= TEXT_MAX) {
          rows.push(row.join(' | '));
          size += rows.at(-1)!.length + 1;
        }
      },
    });
    if (rows.length) parts.push(`Hoja: ${s.name}\n${rows.join('\n')}`);
  }
  return parts.join('\n\n');
}

function date(n: number, from1904: boolean): string {
  if (!Number.isFinite(n)) return '';
  const pad = (x: number) => String(x).padStart(2, '0');
  const d = new Date(Math.round((n + (from1904 ? 1462 : 0) - 25569) * 86400) * 1000);
  if (Number.isNaN(d.getTime())) return String(n);
  const time = `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
  if (n < 1) return time;
  const day = `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`;
  return Number.isInteger(n) ? day : `${day} ${time}`;
}
