import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createDb } from '../shared/core/db.ts'
import { createLayout } from '../shared/core/layout.ts'
import { checkConfig } from '../shared/core/model.ts'
import { buildSummary } from '../shared/core/summary.ts'
import { shelfSummary } from '../shared/testing/shelf.ts'
import { config } from './config.ts'
import { SCHEMA_VERSION, seenId, type Answer, type App, type Bundle, type Seen } from './model.ts'

/**
 * Конфиг «Тотального Учёта» для ядра. Механику ядра проверяют его тесты;
 * здесь — своё и замороженное после первого релиза (Я-08, Я-09): имя базы,
 * хранилища, индексы, раскладка — ровно по 02-Архитектура.
 *
 * Срезы в тестах — выдуманные: из «Полки» ядра (Р-01).
 */

const db = createDb(config)
const layout = createLayout(config)

const AT = '2026-09-24T10:00:00.000Z'

beforeEach(async () => {
  await db.close().catch(() => {})
  globalThis.indexedDB = new IDBFactory()
})

afterEach(async () => {
  await db.close().catch(() => {})
})

function app(id: string, order: number): App {
  return { id, updatedAt: AT, name: `Приложение ${order}`, dataRepo: 'someone/shelf-data', site: 'https://example.org/shelf/', order }
}

function seen(appId: string, computedOn: string): Seen {
  return {
    id: seenId(appId, computedOn),
    updatedAt: AT,
    app: appId,
    computedOn,
    readAt: AT,
    sha: 'abc',
    summary: buildSummary(shelfSummary({ sessions: [], books: [] }, computedOn), {}, computedOn),
  }
}

describe('конфиг — по Архитектуре', () => {
  it('ядро принимает конфиг', () => {
    expect(() => checkConfig(config)).not.toThrow()
  })

  it('база — totaluchet, как в договоре семьи (Я-23)', () => {
    expect(config.dbName).toBe('totaluchet')
  })

  it('версия схемы 3; хранилища версии 1 — apps и seen, заморожены (Я-08)', () => {
    expect(SCHEMA_VERSION).toBe(3)
    expect(config.schemaVersion).toBe(3)
    expect([...config.stores]).toEqual(['apps', 'seen', 'bundles', 'answers'])
    expect([...config.v1Stores]).toEqual(['apps', 'seen'])
  })

  it('шагов два, оба только добавляют: bundles (Р-18) и answers (Р-61)', () => {
    expect(config.migrations.map((step) => [step.to, step.additive])).toEqual([
      [2, true],
      [3, true],
    ])
  })

  it('индекс — seen по app', () => {
    expect(config.indexes).toEqual({ apps: [], seen: ['app'], bundles: [], answers: [] })
  })

  it('места — apps.json одним файлом, seen/ГГГГ-ММ.json по дню расчёта', () => {
    expect(config.places.apps).toEqual({ split: 'none', path: 'apps.json' })
    const place = config.places.seen
    expect(place.split).toBe('month')
    if (place.split === 'none') return
    expect(place.dir).toBe('seen')
    expect(place.dateOf(seen('a', '2026-09-21'))).toBe('2026-09-21')
    expect(layout.storeOf('apps.json')).toBe('apps')
    expect(layout.storeOf('seen/2026-09.json')).toBe('seen')
    expect(layout.storeOf('summary.json')).toBeNull()
  })

  it('место связок — bundles.json одним файлом (Р-18)', () => {
    expect(config.places.bundles).toEqual({ split: 'none', path: 'bundles.json' })
    expect(layout.storeOf('bundles.json')).toBe('bundles')
  })

  it('место итогов ИИ — answers/ГГГГ-ММ.json по дню файла (Р-61)', () => {
    const place = config.places.answers
    expect(place.split).toBe('month')
    if (place.split === 'none') return
    expect(place.dir).toBe('answers')
    expect(place.dateOf(answer('x', '2026-12-26'))).toBe('2026-12-26')
    expect(layout.storeOf('answers/2026-12.json')).toBe('answers')
  })

  it('своего среза нет, импорта нет — заглушки (Я-23)', () => {
    expect(config.summary).toBeUndefined()
    expect(config.importFormat).toBe('')
    expect(config.promptRules).toEqual([])
    expect(config.about.sources).toBe('')
  })
})

describe('id увиденного среза (Р-08)', () => {
  it('из приложения и дня расчёта, не ULID', () => {
    expect(seenId('01J00000000000000000000000', '2026-09-21')).toBe('01J00000000000000000000000:2026-09-21')
  })

  it('тот же срез, прочитанный дважды, — одна запись; последний увиденный ищется по индексу', async () => {
    await db.put('apps', app('a', 1))
    await db.put('seen', seen('a', '2026-09-20'))
    await db.put('seen', { ...seen('a', '2026-09-21'), readAt: '2026-09-21T08:00:00.000Z' })
    await db.put('seen', { ...seen('a', '2026-09-21'), readAt: '2026-09-22T08:00:00.000Z' })
    await db.put('seen', seen('b', '2026-09-22'))

    const ofA = await db.getByIndex('seen', 'app', 'a')
    expect(ofA.map((record) => record.id).sort()).toEqual(['a:2026-09-20', 'a:2026-09-21'])
    expect(ofA.find((record) => record.computedOn === '2026-09-21')?.readAt).toBe('2026-09-22T08:00:00.000Z')
  })
})

function bundle(id: string, rows: Bundle['rows']): Bundle {
  return { id, updatedAt: AT, name: `Связка ${id}`, order: 1, rows }
}

function answer(id: string, day: string): Answer {
  return { id, updatedAt: AT, day, from: '2026-11-27', to: day, question: '', text: 'Выдуманный ответ', apps: null }
}

describe('схема 3 — путь установленной копии (Р-18, Р-61)', () => {
  it('база версии 1 с записями доезжает целой, связки и итоги пишутся', async () => {
    const skipped = await db.createLegacyBase(1, { apps: [app('a', 1)], seen: [seen('a', '2026-09-21')] })
    expect(skipped).toEqual([])

    await db.ready()
    expect(await db.meta.get('schemaVersion')).toBe(3)
    expect(await db.get('apps', 'a')).toEqual(app('a', 1))
    expect(await db.get('seen', 'a:2026-09-21')).toEqual(seen('a', '2026-09-21'))

    await db.put('bundles', bundle('b1', [{ app: 'a', key: 'shelf.read' }]))
    expect((await db.get('bundles', 'b1'))?.rows).toEqual([{ app: 'a', key: 'shelf.read' }])
    await db.put('answers', answer('x', '2026-12-26'))
    expect(await db.count('answers')).toBe(1)
  })

  it('база версии 2 доезжает целой: записи — те же, вместе со временем', async () => {
    const records = { apps: [app('a', 1)], seen: [seen('a', '2026-09-21')], bundles: [bundle('b1', [{ app: 'a', key: 'shelf.read' }])] }
    expect(await db.createLegacyBase(2, records)).toEqual([])

    await db.ready()
    expect(await db.meta.get('schemaVersion')).toBe(3)
    expect(await db.getAll('apps')).toEqual(records.apps)
    expect(await db.getAll('seen')).toEqual(records.seen)
    expect(await db.getAll('bundles')).toEqual(records.bundles)
    expect(await db.getAll('answers')).toEqual([])
  })

  it('свежая база проходит те же шаги — оба хранилища есть, у итогов — индекс времени', async () => {
    await db.ready()
    await db.put('bundles', bundle('b1', []))
    expect(await db.count('bundles')).toBe(1)
    const { updatedAt } = await db.put('answers', answer('x', '2026-12-26'))
    expect(await db.getByIndex('answers', 'updatedAt', updatedAt)).toHaveLength(1)
  })

  it('файл-копия версий 1 и 2 принимается: шаги только добавляют', async () => {
    expect(() => db.checkSnapshotVersion(1)).not.toThrow()
    const old = JSON.stringify({ app: 'totaluchet', schemaVersion: 2, exportedAt: AT, data: { apps: [app('a', 1)], seen: [], bundles: [] } })
    expect(await db.importAll(db.parseSnapshot(old))).toBe(1)
    expect(await db.getAll('answers')).toEqual([])
  })

  it('связки и итоги ИИ едут файлом-копией вместе с приложениями', async () => {
    await db.put('apps', app('a', 1))
    await db.put('bundles', bundle('b1', [{ app: 'a', key: 'shelf.read' }]))
    await db.put('answers', answer('x', '2026-12-26'))
    const snapshot = await db.exportAll()
    expect(snapshot.schemaVersion).toBe(3)
    expect(snapshot.data.bundles.map((record) => record.id)).toEqual(['b1'])
    expect(snapshot.data.apps.map((record) => record.id)).toEqual(['a'])
    expect(snapshot.data.answers.map((record) => record.text)).toEqual(['Выдуманный ответ'])
  })
})
