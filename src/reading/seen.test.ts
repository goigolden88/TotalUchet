import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { db } from '../app/core.ts'
import { seenId, type Seen } from '../app/model.ts'
import type { Ahead } from '../shared/core/ahead.ts'
import { addDays, type DateStr } from '../shared/core/dates.ts'
import { buildSummary, type Summary } from '../shared/core/summary.ts'
import { shelfSummary } from '../shared/testing/shelf.ts'
import { cutAhead, forgetOldAhead, remember, rememberMissing } from './seen.ts'

/** Выдуманные приложения, срезы и планы (Р-01). */
const APP = '01JAPP0000000000000000000A'
const OTHER = '01JAPP0000000000000000000B'
const DAY = '2026-09-24'

const planFor = (day: DateStr): Ahead => ({ key: 'book-1', name: 'Вернуть книгу', when: addDays(day, 10), link: '#/book/1' })

/** Срез со всеми разделами: сеанс, книга без даты, список и — если просят — план. */
function sliceOn(day: DateStr, { minutes = 30, ahead = true } = {}): Summary {
  const updatedAt = `${day}T08:00:00.000Z`
  const sessions = [{ id: 's', updatedAt, date: day, bookId: 'b', minutes }]
  const books = [{ id: 'b', updatedAt, title: 'Остров', addedOn: null }]
  const body = shelfSummary({ sessions, books }, day)
  return buildSummary(ahead ? { ...body, ahead: [planFor(day)] } : body, { sessions, books }, day)
}

type RecordOptions = { app?: string; updatedAt?: string; minutes?: number; ahead?: boolean }

function recordOn(day: DateStr, { app = APP, updatedAt = `${day}T09:00:00.000Z`, ...slice }: RecordOptions = {}): Seen {
  return { id: seenId(app, day), updatedAt, app, computedOn: day, readAt: updatedAt, sha: `sha-${day}`, summary: sliceOn(day, slice) }
}

/** Запись архива с заданным временем — мимо «сейчас», которое ставит `put`. */
async function lay(day: DateStr, options?: RecordOptions): Promise<Seen> {
  const record = recordOn(day, options)
  await db.putRemote('seen', [record])
  return record
}

const at = (day: DateStr, app = APP) => db.get('seen', seenId(app, day))
const dirtyIds = async () => (await db.listDirty()).map((ref) => ref.id).sort()

beforeEach(async () => {
  await db.close().catch(() => {})
  globalThis.indexedDB = new IDBFactory()
})

afterEach(async () => {
  await db.close().catch(() => {})
})

describe('планы вперёд — только у самого свежего дня (Р-53)', () => {
  it('вырезается ключ целиком, остальное — до поля; время — плюс миллисекунда', async () => {
    const before = recordOn('2026-09-23')
    const { ahead, ...rest } = before.summary
    expect(ahead?.items).toHaveLength(1)
    const cut = cutAhead(before)
    expect('ahead' in cut.summary).toBe(false)
    expect(cut).toEqual({ ...before, updatedAt: '2026-09-23T09:00:00.001Z', summary: rest })
    // Порознь на двух устройствах — одно и то же.
    expect(cutAhead(before)).toEqual(cut)
  })

  it('три прежних дня с планами — чисты все; прежний без планов не переписан', async () => {
    const days = ['2026-09-20', '2026-09-21', '2026-09-23']
    for (const day of days) await lay(day)
    const plain = await lay('2026-09-22', { ahead: false })
    const today = await lay(DAY)
    await forgetOldAhead(APP, DAY)
    for (const day of days) expect((await at(day))?.summary).toEqual(sliceOn(day, { ahead: false }))
    expect(await at('2026-09-22')).toEqual(plain)
    expect(await at(DAY)).toEqual(today)
    // В репозиторий уедет только вырезанное.
    expect(await dirtyIds()).toEqual(days.map((day) => seenId(APP, day)))
  })

  it('второй раз прежний день не переписывается', async () => {
    await lay('2026-09-23')
    await forgetOldAhead(APP, DAY)
    const once = await at('2026-09-23')
    await forgetOldAhead(APP, DAY)
    expect(await at('2026-09-23')).toEqual(once)
  })

  it('запись позднего дня и другого приложения не тронута', async () => {
    const later = await lay('2026-09-25')
    const alien = await lay('2026-09-23', { app: OTHER })
    await forgetOldAhead(APP, DAY)
    expect(await at('2026-09-25')).toEqual(later)
    expect(await at('2026-09-23', OTHER)).toEqual(alien)
    expect(await dirtyIds()).toEqual([])
  })

})

describe('вырезанное и другие версии той же записи (Р-53)', () => {
  it('с сервера пришла прежняя версия с планами — планы не вернулись', async () => {
    const before = await lay('2026-09-23')
    await forgetOldAhead(APP, DAY)
    await db.merge('seen', [before], 'remote', 'server')
    expect(await at('2026-09-23')).toEqual(cutAhead(before))
  })

  it('пришла вечерняя, новее, — победила она; её планы вырезает следующий новый день', async () => {
    await lay('2026-09-23')
    await forgetOldAhead(APP, DAY)
    const evening = recordOn('2026-09-23', { minutes: 55, updatedAt: '2026-09-23T20:00:00.000Z' })
    await db.merge('seen', [evening], 'remote', 'server')
    expect(await at('2026-09-23')).toEqual(evening)

    await forgetOldAhead(APP, '2026-09-25')
    expect((await at('2026-09-23'))?.summary).toEqual(sliceOn('2026-09-23', { minutes: 55, ahead: false }))
  })

  it('вырезанное не затирает вечернюю версию соседнего устройства', async () => {
    const morning = await lay('2026-09-23')
    const evening = await lay('2026-09-23', { minutes: 55, updatedAt: '2026-09-23T20:00:00.000Z' })
    expect(await db.merge('seen', [cutAhead(morning)], 'remote', 'server')).toBe(0)
    expect(await at('2026-09-23')).toEqual(evening)
  })

  it('старая копия поверх вырезанного планы не возвращает', async () => {
    const before = await lay('2026-09-23')
    const copy = await db.exportAll()
    await forgetOldAhead(APP, DAY)
    await db.importAll(copy)
    expect(await at('2026-09-23')).toEqual(cutAhead(before))
  })
})

describe('срез из истории (Р-52, Р-53)', () => {
  const NOW = '2026-09-24T09:00:00.000Z'

  it('в архиве есть день позже — ложится без планов', async () => {
    await remember(APP, 'new', sliceOn(DAY), NOW)
    await rememberMissing(APP, 'old', sliceOn('2026-09-16'), NOW)
    expect((await at('2026-09-16'))?.summary).toEqual(sliceOn('2026-09-16', { ahead: false }))
    expect((await at(DAY))?.summary.ahead?.items).toHaveLength(1)
  })

  it('архив пуст, есть только дни раньше или другое приложение — с планами', async () => {
    await lay(DAY, { app: OTHER })
    await rememberMissing(APP, 'first', sliceOn('2026-09-16'), NOW)
    await rememberMissing(APP, 'second', sliceOn('2026-09-23'), NOW)
    expect((await at('2026-09-16'))?.summary).toEqual(sliceOn('2026-09-16'))
    expect((await at('2026-09-23'))?.summary).toEqual(sliceOn('2026-09-23'))
  })
})
