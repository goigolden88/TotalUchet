import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '../app/core.ts'
import { seenId } from '../app/model.ts'
import { errorsFile, parseErrors } from '../shared/core/errors.ts'
import { buildSummary, summaryFile } from '../shared/core/summary.ts'
import { shelfSummary } from '../shared/testing/shelf.ts'
import { fakeGitHub } from './fakeGitHub.ts'
import { NOT_GIVEN } from './read.ts'
import { brief, keepErrors, refreshApp, stateLine, stored } from './refresh.ts'
import { lastSeen, remember } from './seen.ts'

/** Выдуманные приложение, репозиторий и срезы (Р-01). */
const APP = { id: '01JAPP0000000000000000000A', dataRepo: 'someone/shelf-data' }
const TOKEN = 'fake-read-token'
const TODAY = '2026-09-24'

function fileOn(day: string) {
  return summaryFile(buildSummary(shelfSummary({ sessions: [], books: [] }, day), {}, day))
}

function repoWith(day: string) {
  const file = fileOn(day)
  return { [APP.dataRepo]: { files: { [file.path]: file.content } } }
}

let clock = 0
const now = () => new Date(Date.UTC(2026, 8, 24, 10, clock++)).toISOString()

beforeEach(async () => {
  await db.close().catch(() => {})
  globalThis.indexedDB = new IDBFactory()
  clock = 0
})

afterEach(async () => {
  await db.close().catch(() => {})
})

describe('обновление приложения — чтение и архив (Р-05, Р-08)', () => {
  it('новый срез ложится в архив с id из приложения и дня расчёта', async () => {
    const state = await refreshApp(APP, TOKEN, { fetch: fakeGitHub(repoWith('2026-09-24')).fetch, now })
    expect(state.status).toBe('fresh')
    expect(state.seen?.id).toBe(seenId(APP.id, '2026-09-24'))
    expect(await db.count('seen')).toBe(1)
    expect(stateLine(state, TODAY)).toBe('')
  })

  it('тот же срез второй раз — та же запись, новый readAt (Р-11)', async () => {
    const github = fakeGitHub(repoWith('2026-09-24'))
    const first = await refreshApp(APP, TOKEN, { fetch: github.fetch, now })
    const second = await refreshApp(APP, TOKEN, { fetch: github.fetch, now })
    expect(await db.count('seen')).toBe(1)
    expect(second.seen?.readAt).not.toBe(first.seen?.readAt)
    expect(github.paths.filter((path) => path.includes('/git/blobs/'))).toHaveLength(1)
  })

  it('срез нового дня — вторая запись; последний — с наибольшим днём расчёта', async () => {
    await refreshApp(APP, TOKEN, { fetch: fakeGitHub(repoWith('2026-09-23')).fetch, now })
    await refreshApp(APP, TOKEN, { fetch: fakeGitHub(repoWith('2026-09-24')).fetch, now })
    expect(await db.count('seen')).toBe(2)
    expect((await lastSeen(APP.id))?.computedOn).toBe('2026-09-24')
  })

  it('без сети — последний увиденный с датой прочтения', async () => {
    await remember(APP.id, 'old', buildSummary(shelfSummary({ sessions: [], books: [] }, '2026-09-22'), {}, '2026-09-22'), '2026-09-22T09:05:00.000Z')
    const state = await refreshApp(APP, TOKEN, { fetch: fakeGitHub({}, { offline: true }).fetch, now })
    expect(state.status).toBe('offline')
    expect(state.seen?.computedOn).toBe('2026-09-22')
    expect(stateLine(state, TODAY)).toMatch(/^прочитан 22\.09.*, сейчас нет связи$/)
  })

  it('без сети и без архива — так и сказано', async () => {
    const state = await refreshApp(APP, TOKEN, { fetch: fakeGitHub({}, { offline: true }).fetch, now })
    expect(stateLine(state, TODAY)).toBe('нет связи, срез ещё не читали')
  })

  it('кривой срез — слова ядра, ниже — последний увиденный', async () => {
    await refreshApp(APP, TOKEN, { fetch: fakeGitHub(repoWith('2026-09-23')).fetch, now })
    const broken = { [APP.dataRepo]: { files: { 'summary.json': '{"format":1}' } } }
    const state = await refreshApp(APP, TOKEN, { fetch: fakeGitHub(broken).fetch, now })
    expect(state.status).toBe('broken')
    expect(state.seen?.computedOn).toBe('2026-09-23')
    expect(stateLine(state, TODAY)).toContain('; ниже — срез, прочитан')
  })

  it('dbName из meta.json — в состоянии; без meta.json — null; не дочитали — нет (Р-34)', async () => {
    const file = fileOn('2026-09-24')
    const files = { [file.path]: file.content, 'meta.json': '{"app":"polka","schemaVersion":1}' }
    const state = await refreshApp(APP, TOKEN, { fetch: fakeGitHub({ [APP.dataRepo]: { files } }).fetch, now })
    expect(state.dbName).toBe('polka')
    expect((await refreshApp(APP, TOKEN, { fetch: fakeGitHub(repoWith('2026-09-24')).fetch, now })).dbName).toBeNull()
    expect((await refreshApp(APP, TOKEN, { fetch: fakeGitHub({}).fetch, now })).dbName).toBeUndefined()
  })

  it('нет доступа — ошибка приложения, архив не трогается', async () => {
    const state = await refreshApp(APP, TOKEN, { fetch: fakeGitHub({}).fetch, now })
    expect(state.status).toBe('noAccess')
    expect(await db.count('seen')).toBe(0)
  })
})

describe('планы вперёд при чтении (Р-53)', () => {
  const plan = (day: string, name = 'Вернуть книгу') => ({ key: name, name, when: day, link: '#/book/1' })
  const sliceOn = (day: string, ahead?: ReturnType<typeof plan>[]) =>
    buildSummary({ ...shelfSummary({ sessions: [], books: [] }, day), ...(ahead ? { ahead } : {}) }, {}, day)
  const read = (content: string) => refreshApp(APP, TOKEN, { fetch: fakeGitHub({ [APP.dataRepo]: { files: { 'summary.json': content } } }).fetch, now })
  const readDay = (day: string, ...ahead: ReturnType<typeof plan>[]) => read(summaryFile(sliceOn(day, ahead)).content)
  const at = (day: string) => db.get('seen', seenId(APP.id, day))

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('новый день — у прежнего планов нет, у нового есть; остальное в записи то же', async () => {
    const before = (await readDay('2026-09-23', plan('2026-10-05'))).seen!
    expect(before.summary.ahead?.items).toHaveLength(1)
    const state = await readDay('2026-09-24', plan('2026-10-05'))
    expect(state.seen?.summary.ahead?.items).toEqual([plan('2026-10-05')])
    expect(await at('2026-09-24')).toEqual(state.seen)
    expect(await at('2026-09-23')).toEqual({ ...before, updatedAt: expect.any(String), summary: sliceOn('2026-09-23') })
  })

  it('тот же день ещё раз — планы новые, прежний день второй раз не переписан', async () => {
    await readDay('2026-09-23', plan('2026-10-05'))
    await readDay('2026-09-24', plan('2026-10-05'))
    const once = await at('2026-09-23')
    await readDay('2026-09-24', plan('2026-10-07', 'Дочитать'))
    expect((await at('2026-09-24'))?.summary.ahead?.items).toEqual([plan('2026-10-07', 'Дочитать')])
    expect(await at('2026-09-23')).toEqual(once)
  })

  it('тот же отпечаток ничего не вырезает (Р-11)', async () => {
    const today = (await readDay('2026-09-24', plan('2026-10-05'))).seen!
    // Приехал обменом с устройства на старой сборке.
    const old = { ...today, id: seenId(APP.id, '2026-09-23'), computedOn: '2026-09-23', summary: sliceOn('2026-09-23', [plan('2026-10-05')]) }
    await db.putRemote('seen', [old])
    const again = await readDay('2026-09-24', plan('2026-10-05'))
    expect(again.seen).toEqual({ ...today, updatedAt: expect.any(String), readAt: again.seen?.readAt })
    expect(again.seen?.readAt).not.toBe(today.readAt)
    expect(await at('2026-09-23')).toEqual(old)
  })

  it('кривой раздел — будто его нет, срез прочитан', async () => {
    const state = await read(JSON.stringify({ ...sliceOn('2026-09-24'), ahead: 'x' }))
    expect(state.status).toBe('fresh')
    expect(state.seen?.summary).toEqual(sliceOn('2026-09-24'))
  })

  it('кривой план пропущен, соседний цел, срез прочитан', async () => {
    const good = plan('2026-10-05')
    const ahead = { items: [{ ...good, key: 'bad', when: 'скоро' }, good], rest: 0 }
    const state = await read(JSON.stringify({ ...sliceOn('2026-09-24'), ahead }))
    expect(state.status).toBe('fresh')
    expect(state.seen?.summary).toEqual({ ...sliceOn('2026-09-24'), ahead: { items: [good], rest: 0 } })
  })

  it('вырезать не вышло — чтение удалось; уберётся при следующем новом дне', async () => {
    await readDay('2026-09-22', plan('2026-10-05'))
    const merge = vi.spyOn(db, 'merge').mockRejectedValueOnce(new Error('место кончилось'))
    const state = await readDay('2026-09-23', plan('2026-10-05'))
    expect(merge).toHaveBeenCalledTimes(1)
    expect(state).toMatchObject({ status: 'fresh', text: '', seen: { computedOn: '2026-09-23' } })
    expect((await at('2026-09-22'))?.summary.ahead).toBeDefined()

    await readDay('2026-09-24', plan('2026-10-05'))
    expect((await at('2026-09-22'))?.summary).toEqual(sliceOn('2026-09-22'))
    expect((await at('2026-09-23'))?.summary).toEqual(sliceOn('2026-09-23'))
  })
})

describe('ошибки приложения при чтении (Р-58)', () => {
  const at = '2026-09-23T10:00:00.000Z'
  const errorsOn = (device: string, count = 1) =>
    errorsFile(device, { device, built: at, errors: [{ at, first: at, count, message: 'TypeError: полка пуста', where: '#/', built: at }] })
  const PHONE = errorsOn('phone')

  it('в состоянии при любом срезе; в архив не попадают', async () => {
    const file = fileOn('2026-09-24')
    const cases: [Record<string, string>, string][] = [
      [{ [file.path]: file.content }, 'fresh'],
      [{ [file.path]: file.content }, 'fresh'],
      [{ [file.path]: '{' }, 'broken'],
      [{}, 'none'],
    ]
    for (const [files, status] of cases) {
      const github = fakeGitHub({ [APP.dataRepo]: { files: { ...files, [PHONE.path]: PHONE.content } } })
      const state = await refreshApp(APP, TOKEN, { errors: new Map(), fetch: github.fetch, now })
      expect(state).toMatchObject({ status, errors: { files: [{ id: PHONE.path }] } })
    }
    expect(JSON.stringify(await db.getAll('seen'))).not.toContain('полка пуста')
  })

  it('чтение оборвалось или не дочитало файл — остаётся прочитанное раньше', () => {
    const file = (device: string, count = 1) => ({ id: errorsOn(device).path, file: parseErrors(errorsOn(device, count).content)! })
    const before = { dataRepo: APP.dataRepo, files: [file('phone'), file('laptop')], missed: [] }
    expect(keepErrors(before, undefined)).toBe(before)
    const cut = keepErrors(before, { dataRepo: APP.dataRepo, files: [file('laptop', 5)], missed: [PHONE.path] })
    expect(cut).toEqual({ dataRepo: APP.dataRepo, files: [file('laptop', 5), file('phone')], missed: [PHONE.path] })
    // Прочитано целиком — прежнее не держится; чужой репозиторий — тем более.
    const empty = { dataRepo: APP.dataRepo, files: [], missed: [] }
    expect(keepErrors(before, empty)).toBe(empty)
    const other = { dataRepo: 'someone/pond-data', files: [], missed: [PHONE.path] }
    expect(keepErrors(before, other)).toBe(other)
    expect(keepErrors(undefined, empty)).toBe(empty)
  })
})

describe('итог у свёрнутого блока (Р-13)', () => {
  it('прочитан — «посчитано ДД.ММ»', async () => {
    const state = await refreshApp(APP, TOKEN, { fetch: fakeGitHub(repoWith('2026-09-24')).fetch, now })
    expect(brief(state, TODAY)).toEqual({ text: 'посчитано 24.09', error: false })
  })

  it('без summary.json — «срез не отдаёт», не ошибка', async () => {
    const state = await refreshApp(APP, TOKEN, { fetch: fakeGitHub({ [APP.dataRepo]: { files: {} } }).fetch, now })
    expect(brief(state, TODAY)).toEqual({ text: NOT_GIVEN, error: false })
  })

  it('нет доступа и кривой срез — «не прочитан», ошибкой', async () => {
    const denied = await refreshApp(APP, TOKEN, { fetch: fakeGitHub({}).fetch, now })
    expect(brief(denied, TODAY)).toEqual({ text: 'не прочитан', error: true })
    const broken = { [APP.dataRepo]: { files: { 'summary.json': '{"format":1}' } } }
    expect(brief(await refreshApp(APP, TOKEN, { fetch: fakeGitHub(broken).fetch, now }), TODAY)?.error).toBe(true)
  })

  it('без сети — когда посчитан увиденный; не видели — пусто', async () => {
    const empty = await refreshApp(APP, TOKEN, { fetch: fakeGitHub({}, { offline: true }).fetch, now })
    expect(brief(empty, TODAY)).toBeUndefined()
    await refreshApp(APP, TOKEN, { fetch: fakeGitHub(repoWith('2026-09-22')).fetch, now })
    const cut = await refreshApp(APP, TOKEN, { fetch: fakeGitHub({}, { offline: true }).fetch, now })
    expect(brief(cut, TODAY)).toEqual({ text: 'посчитано 22.09', error: false })
  })

  it('день другого года — с годом: и расчёта, и прочтения (Р-63)', async () => {
    await refreshApp(APP, TOKEN, { fetch: fakeGitHub(repoWith('2026-09-22')).fetch, now: () => '2026-09-22T12:00:00.000Z' })
    const cut = await refreshApp(APP, TOKEN, { fetch: fakeGitHub({}, { offline: true }).fetch, now })
    expect(brief(cut, '2027-01-02')?.text).toBe('посчитано 22.09.2026')
    expect(stateLine(cut, '2027-01-02')).toMatch(/^прочитан 22\.09\.2026 \d\d:\d\d, сейчас нет связи$/)
  })

  it('не читали и в архиве пусто — пусто', () => {
    expect(brief(undefined, TODAY)).toBeUndefined()
    expect(brief(stored(undefined), TODAY)).toBeUndefined()
  })
})
