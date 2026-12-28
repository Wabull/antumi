import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { DiscussionPreset, DiscussionPresetFields } from '@antumi/protocol'
import { Rejection } from './rejection'

export class DiscussionPresetStore {
  private readonly db: DatabaseSync

  constructor(file: string, private readonly now: () => number = Date.now) {
    this.db = new DatabaseSync(file)
    this.db.exec('PRAGMA journal_mode = WAL')
  }

  close(): void {
    this.db.close()
  }

  list(): DiscussionPreset[] {
    return this.db.prepare('SELECT rowid, data FROM discussion_presets').all()
      .map((row) => ({ rowid: Number(row.rowid), preset: this.parse(String(row.data)) }))
      .sort((a, b) => (b.preset.updatedAt - a.preset.updatedAt) || (b.rowid - a.rowid))
      .map((entry) => entry.preset)
  }

  find(id: string): DiscussionPreset | null {
    const row = this.db.prepare('SELECT data FROM discussion_presets WHERE id = ?').get(id)
    return row ? this.parse(String(row.data)) : null
  }

  // Presets saved before requirements existed have no text of their own, so their default can follow
  // the interface language. Any stored text, including the old default, has no provenance and stays as is.
  private parse(data: string): DiscussionPreset {
    const raw = JSON.parse(data) as Record<string, unknown>
    return DiscussionPreset.parse(raw.requirements === undefined && raw.requirementsDefault === undefined && raw.requirementsPreset === undefined
      ? { ...raw, requirementsDefault: true }
      : raw)
  }

  get(id: string): DiscussionPreset {
    const preset = this.find(id)
    if (!preset) throw new Rejection('discussion-preset-not-found', '群聊配置不存在')
    return preset
  }

  findByName(name: string, excludeId?: string): DiscussionPreset | null {
    const key = name.trim().toLowerCase()
    return this.list().find((preset) => preset.id !== excludeId && preset.name.trim().toLowerCase() === key) ?? null
  }

  // createWithId: a migration recreates the id it brought; a normal save names an id that must
  // still be there, so a preset deleted meanwhile is refused rather than silently brought back.
  save(fields: DiscussionPresetFields, id?: string, options: { createWithId?: boolean } = {}): DiscussionPreset {
    const at = this.now()
    const existing = id ? this.find(id) : null
    if (id && !existing && !options.createWithId) throw new Rejection('discussion-preset-not-found', '群聊配置不存在')
    const base = existing ?? { id: id ?? randomUUID(), createdAt: at }
    const parsed = DiscussionPresetFields.parse(fields)
    // A save without provenance (an older client) keeps its text as authored instead of inheriting
    // managed flags from the previous row.
    const preset = DiscussionPreset.parse({ ...base, ...parsed, requirementsDefault: parsed.requirementsDefault, requirementsPreset: parsed.requirementsPreset, updatedAt: at })
    this.db.prepare('INSERT INTO discussion_presets (id, data) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data')
      .run(preset.id, JSON.stringify(preset))
    return preset
  }

  delete(id: string): void {
    const result = this.db.prepare('DELETE FROM discussion_presets WHERE id = ?').run(id)
    if (result.changes === 0) throw new Rejection('discussion-preset-not-found', '群聊配置不存在')
  }
}
