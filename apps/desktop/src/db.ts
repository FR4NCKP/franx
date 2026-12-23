import { DatabaseSync } from 'node:sqlite';

/** Cada entrada lleva la base de la versión i a la i+1. Nunca se edita una ya publicada: se agrega otra. */
const MIGRATIONS = [
  `
  create table notebooks (
    id text primary key,
    name text not null check (length(name) between 1 and 60),
    created_at integer not null
  );
  create table items (
    id text primary key,
    notebook_id text not null references notebooks(id) on delete cascade,
    type text not null check (type in ('img', 'url', 'note', 'doc')),
    title text not null,
    content text not null default '',
    url text,
    file_path text,
    file_name text,
    status text not null default 'pending' check (status in ('pending', 'indexing', 'ready', 'error')),
    error text,
    created_at integer not null
  );
  create index items_feed on items (notebook_id, created_at desc);

  create table chunks (
    id integer primary key,
    item_id text not null references items(id) on delete cascade,
    pos integer not null,
    content text not null,
    unique (item_id, pos)
  );
  create virtual table chunks_fts using fts5(title, content, tokenize = "unicode61 remove_diacritics 2");
  create trigger chunks_gone after delete on chunks begin
    delete from chunks_fts where rowid = old.id;
  end;
  -- Un fragmento puede tener varios vectores: el modelo solo lee 128 tokens por vez.
  create table vectors (
    chunk_id integer not null references chunks(id) on delete cascade,
    pos integer not null,
    vec blob not null,
    primary key (chunk_id, pos)
  ) without rowid;

  create table conversations (
    id text primary key,
    notebook_id text not null references notebooks(id) on delete cascade,
    title text not null,
    created_at integer not null,
    updated_at integer not null
  );
  create index conversations_recent on conversations (notebook_id, updated_at desc);
  create table messages (
    seq integer primary key,
    id text not null unique,
    conversation_id text not null references conversations(id) on delete cascade,
    role text not null check (role in ('user', 'assistant')),
    content text not null,
    latency_ms integer,
    created_at integer not null
  );
  create index messages_by_conversation on messages (conversation_id, seq);
  create table message_sources (
    message_id text not null references messages(id) on delete cascade,
    n integer not null,
    item_id text references items(id) on delete set null,
    quote text not null,
    score_bm25 real not null,
    score_vec real not null,
    score_rrf real not null,
    primary key (message_id, n)
  );
  create index sources_by_item on message_sources (item_id);
  `,
];

export class NewerDatabaseError extends Error {}

export function openDb(path: string): DatabaseSync {
  const db = new DatabaseSync(path);
  try {
    db.exec('pragma foreign_keys = on; pragma journal_mode = wal; pragma busy_timeout = 3000; pragma secure_delete = on;');
    const { user_version: version } = db.prepare('pragma user_version').get() as { user_version: number };
    if (version > MIGRATIONS.length) throw new NewerDatabaseError('Esta memoria es de una versión más nueva de Franx');
    if (version > 0 && version < MIGRATIONS.length) {
      db.prepare('vacuum into ?').run(`${path}.v${version}-${Date.now()}.bak`);
    }
    for (let v = version; v < MIGRATIONS.length; v++) {
      tx(db, () => db.exec(MIGRATIONS[v] + `; pragma user_version = ${v + 1};`));
    }
    return db;
  } catch (e) {
    db.close();
    throw e;
  }
}

export function tx<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('begin immediate');
  try {
    const out = fn();
    db.exec('commit');
    return out;
  } catch (e) {
    db.exec('rollback');
    throw e;
  }
}
