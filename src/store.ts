import { DatabaseSync } from 'node:sqlite'
import type { RunAttachment } from './attachments'
import {
  defaults,
  coreProviders,
  type State,
  type Run,
  type Settings,
  type Profile,
  type Score,
} from './types'
export class Store {
  db: DatabaseSync
  constructor(file: string) {
    this.db = new DatabaseSync(file)
    this.db.exec(`
 PRAGMA journal_mode=WAL;
 CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY,data TEXT);
 CREATE TABLE IF NOT EXISTS accounts(id TEXT PRIMARY KEY,data TEXT);
 CREATE TABLE IF NOT EXISTS runs(id TEXT PRIMARY KEY,data TEXT);
 CREATE TABLE IF NOT EXISTS run_attachments(id TEXT PRIMARY KEY,data TEXT);
 CREATE TABLE IF NOT EXISTS model_scores(id TEXT PRIMARY KEY,data TEXT);
 CREATE TABLE IF NOT EXISTS events(at INTEGER,run TEXT,message TEXT);
 CREATE TABLE IF NOT EXISTS usage_snapshots(at INTEGER,provider TEXT,identity TEXT,limits TEXT);
 `)
    // Only the newest are ever read (200 events, 100 readings); keep a margin and let the file stop growing.
    this.db.exec(`
 DELETE FROM events WHERE rowid <= (SELECT max(rowid) FROM events) - 5000;
 DELETE FROM usage_snapshots WHERE rowid <= (SELECT max(rowid) FROM usage_snapshots) - 1000;
 `)
  }
  put(table: string, id: string, data: unknown) {
    this.db.prepare('INSERT OR REPLACE INTO ' + table + ' VALUES(?,?)').run(id, JSON.stringify(data))
  }
  get<T>(table: string, id: string): T | undefined {
    const r = this.db.prepare('SELECT data FROM ' + table + ' WHERE id=?').get(id)
    if (r) return JSON.parse(String(r.data))
  }
  drop(table: string, id: string) {
    this.db.prepare('DELETE FROM ' + table + ' WHERE id=?').run(id)
  }
  saveAttachedRun(run: Run, attachments: RunAttachment[]) {
    this.db.exec('BEGIN')
    try {
      this.put('runs', run.id, run)
      this.put('run_attachments', run.id, attachments)
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }
  // A row that no longer parses (a disk fault, a crash mid-write) is skipped, so one bad row never stops the app
  // from opening; it stays in the file for a look later.
  list<T>(table: string): T[] {
    return this.db
      .prepare('SELECT data FROM ' + table + ' ORDER BY rowid')
      .all()
      .flatMap((r) => {
        try {
          return [JSON.parse(String(r.data)) as T]
        } catch {
          console.warn('Skipped an unreadable row in ' + table)
          return []
        }
      })
  }
  settings(root: string, profiles: Profile[]) {
    return this.get<Settings>('projects', root) || defaults(profiles)
  }
  // A benchmark that was running when Medusa closed has stopped: it never reads as still running.
  bench() {
    const b = this.get<import('./savings').Bench>('projects', 'bench')
    return b?.running ? { ...b, running: false, error: 'Stopped when Medusa closed' } : b
  }
  // Nor does a race (racing.ts).
  race() {
    const r = this.get<import('./race').Race>('projects', 'race')
    if (!r?.running) return r
    const stopped = 'Stopped when Medusa closed'
    for (const l of r.lanes) if (l.status === 'running') Object.assign(l, { status: 'failed', step: undefined, error: stopped })
    return { ...r, running: false, stage: 'done' as const, error: stopped }
  }
  load(): State {
    const profiles = this.list<Profile>('accounts')
    // every provider Medusa lists from the start has a profile, also in a store from before that provider was added
    for (const provider of coreProviders)
      if (!profiles.some((p) => p.provider === provider)) {
        const p = {
          id: provider,
          provider,
          label: 'Native',
          model: '',
          monitor: provider === 'ChatGPT',
          allowUnknown: false,
        }
        profiles.push(p)
        this.put('accounts', p.id, p)
      }
    const scores: Record<string, Score> = {}
    for (const row of this.db.prepare('SELECT * FROM model_scores').all())
      scores[String(row.id)] = JSON.parse(String(row.data))
    const runs = this.list<Run>('runs').sort((a, b) => b.created - a.created)
    for (const r of runs)
      if (!['merged', 'ready', 'cancelled', 'blocked'].includes(r.status)) {
        r.status = 'paused'
        r.note = 'Recovered run. Inspect worktrees and stop any surviving workers before resuming.'
        for (const t of r.tasks)
          if (['running', 'reviewing'].includes(t.status)) {
            t.status = 'blocked'
            t.lastReason = 'Stopped'
            t.step = undefined
          }
        this.put('runs', r.id, r)
      }
    const root = this.get<string>('projects', 'last') || ''
    return {
      profiles,
      runs,
      root,
      settings: this.settings(root, profiles),
      scores,
      probes: {},
      refreshing: false,
      bench: this.bench(),
      race: this.race(),
      events: this.db
        .prepare('SELECT * FROM events ORDER BY rowid DESC LIMIT 200')
        .all() as unknown as State['events'],
      history: this.db
        .prepare('SELECT * FROM usage_snapshots ORDER BY rowid DESC LIMIT 100')
        .all()
        .map((r: any) => ({ ...r, limits: JSON.parse(r.limits) })),
    }
  }
}
