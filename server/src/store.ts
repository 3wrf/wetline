import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export interface Doc { id: string }
/** Where documents are kept between runs. */
export interface Backend {
  readonly kind: 'memory' | 'file' | 'postgres';
  /** Everything changed after `since`, and a mark to pass next time. */
  load(since: string | null): Promise<{ docs: { kind: string; id: string; data: unknown }[]; mark: string | null }>;
  save(changes: { kind: string; id: string; data: Doc | null }[]): Promise<void>;
  close(): Promise<void>;
}

export const memoryBackend = (): Backend => ({ kind: 'memory', load: async () => ({ docs: [], mark: null }), save: async () => {}, close: async () => {} });

/** One JSON file. For playing at home; a free host wipes its disk on every restart. */
export function fileBackend(path: string): Backend {
  const docs = new Map<string, { kind: string; id: string; data: unknown }>();
  return {
    kind: 'file',
    async load() {
      let text = '';
      try { text = readFileSync(path, 'utf8'); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
      // A damaged file is an error, not an empty game: starting fresh would overwrite everyone's progress.
      if (text) for (const d of JSON.parse(text) as { kind: string; id: string; data: unknown }[]) docs.set(`${d.kind}/${d.id}`, d);
      return { docs: [...docs.values()], mark: null };
    },
    async save(changes) {
      for (const c of changes) if (c.data) docs.set(`${c.kind}/${c.id}`, { ...c }); else docs.delete(`${c.kind}/${c.id}`);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(`${path}.new`, JSON.stringify([...docs.values()]));
      renameSync(`${path}.new`, path);
    },
    async close() {},
  };
}

export interface Sql { query(text: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>; end(): Promise<void> }
export function postgresBackend(sql: Sql): Backend {
  let ready = false;
  return {
    kind: 'postgres',
    async load(since) {
      if (!ready) {
        await sql.query('create table if not exists wetline_docs (kind text not null, id text not null, data jsonb, changed timestamptz not null default clock_timestamp(), primary key (kind, id))');
        ready = true;
      }
      // Look back a little: a write that began earlier may have landed after the last look.
      const { rows } = await sql.query(`select kind, id, data, (select clock_timestamp()::text) as mark from wetline_docs where $1::timestamptz is null or changed > $1::timestamptz - interval '10 seconds'`, [since]);
      return { docs: rows.map((r) => ({ kind: String(r.kind), id: String(r.id), data: r.data })), mark: rows.length ? String(rows[0]!.mark) : since };
    },
    async save(changes) {
      if (!changes.length) return;
      // One statement, so either all of it is kept or none. Deleted documents stay as empty rows for a second server to notice.
      await sql.query(
        `insert into wetline_docs (kind, id, data) select kind, id, case when data = 'null'::jsonb then null else data end from jsonb_to_recordset($1::jsonb) as c(kind text, id text, data jsonb)
         on conflict (kind, id) do update set data = excluded.data, changed = clock_timestamp()`,
        [JSON.stringify(changes)]);
    },
    close: () => sql.end(),
  };
}

const LATER_MS = 120_000;
const RETRY_MS = 5_000;
/** While a new version starts, the old one is still running and may save something after we have read it. */
const OVERLAP_MS = 5 * 60_000;

/**
 * Every document lives in memory and is written behind. Things a player would miss go out at once,
 * the rest (time played) is gathered for a couple of minutes.
 */
export class Store {
  ready = false;
  /** Why the last read or write failed, for the owner to see. */
  trouble = '';
  onLoad: (kind: string, id: string) => void = () => {};
  private readonly docs = new Map<string, Map<string, Doc>>();
  private readonly dirty = new Map<string, { kind: string; id: string }>();
  private mark: string | null = null;
  private timer: NodeJS.Timeout | null = null;
  private due = Infinity;
  private writing: Promise<void> = Promise.resolve();
  private poll: NodeJS.Timeout | null = null;
  private closed = false;

  constructor(private readonly backend: Backend) {}
  get kind() { return this.backend.kind; }

  async open() {
    for (let wait = 500; !this.closed; wait = Math.min(30_000, wait * 2)) {
      try { await this.pull(); this.ready = true; this.trouble = ''; break; } catch (e) {
        this.trouble = (e as Error).message;
        console.error('Storage is not answering:', this.trouble);
        await new Promise((r) => setTimeout(r, wait));
      }
    }
    if (this.kind === 'postgres' && !this.closed) {
      const until = Date.now() + OVERLAP_MS;
      this.poll = setInterval(() => { if (Date.now() > until) clearInterval(this.poll!); else void this.pull().catch(() => {}); }, 20_000);
    }
  }
  private async pull() {
    const { docs, mark } = await this.backend.load(this.mark);
    this.mark = mark;
    for (const d of docs) {
      // What we have changed ourselves is newer.
      if (this.dirty.has(`${d.kind}/${d.id}`)) continue;
      if (d.data) this.of(d.kind).set(d.id, d.data as Doc); else this.of(d.kind).delete(d.id);
      this.onLoad(d.kind, d.id);
    }
  }

  private of(kind: string) { let m = this.docs.get(kind); if (!m) this.docs.set(kind, (m = new Map())); return m; }
  get<T extends Doc>(kind: string, id: string) { return this.of(kind).get(id) as T | undefined; }
  all<T extends Doc>(kind: string) { return [...this.of(kind).values()] as T[]; }

  /** Keep a new or changed document. `later` lets it wait and share a write with others. */
  put(kind: string, doc: Doc, later = false) { this.of(kind).set(doc.id, doc); this.touch(kind, doc.id, later); }
  remove(kind: string, id: string) { this.of(kind).delete(id); this.touch(kind, id, false); }
  private touch(kind: string, id: string, later: boolean) { this.dirty.set(`${kind}/${id}`, { kind, id }); this.plan(later ? LATER_MS : 50); }
  private plan(ms: number) {
    const at = Date.now() + ms;
    if (this.closed || at >= this.due) return;
    clearTimeout(this.timer!);
    this.due = at;
    this.timer = setTimeout(() => void this.flush().catch(() => {}), ms);
  }

  /** Write everything outstanding. Fails if it could not be kept; it is then tried again by itself. */
  flush(): Promise<void> {
    clearTimeout(this.timer!);
    this.due = Infinity;
    const run = this.writing.catch(() => {}).then(async () => {
      const batch = [...this.dirty.entries()];
      if (!batch.length) return;
      this.dirty.clear();
      try {
        await this.backend.save(batch.map(([, { kind, id }]) => ({ kind, id, data: this.of(kind).get(id) ?? null })));
        this.trouble = '';
      } catch (e) {
        for (const [k, v] of batch) if (!this.dirty.has(k)) this.dirty.set(k, v);
        this.trouble = (e as Error).message;
        console.error('Could not save:', this.trouble);
        this.plan(RETRY_MS);
        throw e;
      }
    });
    this.writing = run;
    return run;
  }
  async close() {
    clearInterval(this.poll!);
    await this.flush().catch(() => {});
    this.closed = true;
    clearTimeout(this.timer!);
    await this.backend.close().catch(() => {});
  }
}
