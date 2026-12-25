import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { db } from '../app/core.ts'
import type { App } from '../app/model.ts'
import { addDays, type DateStr } from '../shared/core/dates.ts'
import { buildSummary, SUMMARY_PATH, summaryFile } from '../shared/core/summary.ts'
import { shelfSummary } from '../shared/testing/shelf.ts'
import { fakeGitHub, type FakeRepo } from './fakeGitHub.ts'
import { HISTORY_WEEKS } from './history.ts'
import { HISTORY_DAY_KEY, leftToRead, missedText, newLaunch, readFamilyHistory, readPass, type FamilyOptions, type HistoryDay } from './historyQueue.ts'
import { failureText } from './read.ts'
import { allSeen } from './seen.ts'

/** Выдуманные приложения, репозитории и срезы (Р-01). */
const app = (id: string, name: string, order: number): App => ({ id, updatedAt: '2026-12-01T08:00:00.000Z', name, dataRepo: `someone/${id}-data`, site: 'https://example.org/', order })
const SHELF = app('shelf', 'Полка', 1)
const POND = app('pond', 'Пруд', 2)
const GROVE = app('grove', 'Роща', 3)
const FAMILY = [SHELF, POND, GROVE]
const TOKEN = 'fake-family-token'

/** Среда; неделя — с понедельника 14.12. */
const TODAY = '2026-12-16'
const TOMORROW = addDays(TODAY, 1)

const version = (day: DateStr) => {
  const sessions = [{ id: 's', updatedAt: `${day}T08:00:00.000Z`, date: day, bookId: 'b', minutes: 30 }]
  const content = summaryFile(buildSummary(shelfSummary({ sessions, books: [] }, day), { sessions }, day)).content
  return { path: SUMMARY_PATH, at: new Date(`${day}T12:00:00`).toISOString(), content }
}

/** Версии двух недель; остальных нет и в истории. */
const RECENT: FakeRepo = { history: [version(addDays(TODAY, -7)), version(addDays(TODAY, -14))] }
/** Версия каждой недели — не хватать ничего не будет. */
const WHOLE: FakeRepo = { history: Array.from({ length: HISTORY_WEEKS + 1 }, (_, back) => version(addDays(TODAY, -7 * back))) }

const gitHubOf = (over: Partial<Record<'shelf' | 'pond' | 'grove', FakeRepo>> = {}) =>
  fakeGitHub({ [SHELF.dataRepo]: over.shelf ?? RECENT, [POND.dataRepo]: over.pond ?? RECENT, [GROVE.dataRepo]: over.grove ?? RECENT })

/** Новый запуск, если не передан прежний. */
const readAll = (github: { fetch: typeof globalThis.fetch }, over: Partial<FamilyOptions> = {}) =>
  readFamilyHistory({ apps: FAMILY, token: TOKEN, today: TODAY, isReached: () => true, isGone: () => false, launch: newLaunch(), fetch: github.fetch, ...over })

/** Чьи репозитории спрошены, по порядку, без повторов подряд. */
const order = (paths: readonly string[]) =>
  paths.map((path) => /^someone\/(\w+)-data/.exec(path)?.[1]).filter((id, index, all) => id !== all[index - 1])
const lastDay = () => db.settings.get<HistoryDay>(HISTORY_DAY_KEY)
const daysOf = async (one: App) => (await allSeen(one.id)).map((seen) => seen.computedOn).sort()

beforeEach(async () => {
  await db.close().catch(() => {})
  globalThis.indexedDB = new IDBFactory()
})

afterEach(async () => {
  await db.close().catch(() => {})
})

describe('кого сегодня дочитывать (Р-56)', () => {
  const full: HistoryDay = { day: TODAY, apps: FAMILY.map((one) => `${one.id} ${one.dataRepo}`) }

  it('ещё не дочитывали или день сменился — всех, в порядке «Семьи»', () => {
    expect(leftToRead([GROVE, SHELF, POND], undefined, TODAY)).toEqual(FAMILY)
    expect(leftToRead(FAMILY, full, TOMORROW)).toEqual(FAMILY)
  })

  it('сегодня дочитали — никого; добавленное и с другим репозиторием — да', () => {
    expect(leftToRead(FAMILY, full, TODAY)).toEqual([])
    const brook = app('brook', 'Ручей', 4)
    const moved = { ...POND, dataRepo: 'someone/lake-data' }
    expect(leftToRead([SHELF, moved, GROVE, brook], full, TODAY)).toEqual([moved, brook])
  })

  it('переименовали или переставили — не повод', () => {
    expect(leftToRead([{ ...SHELF, name: 'Стеллаж', order: 9 }, POND, GROVE], full, TODAY)).toEqual([])
  })
})

describe('очередь по семье (Р-56)', () => {
  it('приложения по одному, в порядке «Семьи»; недели — в архиве, день записан', async () => {
    const github = gitHubOf()
    const steps: string[] = []
    let current = 0
    const onApp = () => {
      const mine = ++current
      steps.push(`начато ${mine}`)
      return () => steps.push(`кончено ${mine}`)
    }
    expect(await readAll(github, { apps: [GROVE, POND, SHELF], onApp })).toEqual([])
    expect(order(github.paths)).toEqual(['shelf', 'pond', 'grove'])
    expect(steps).toEqual(['начато 1', 'кончено 1', 'начато 2', 'кончено 2', 'начато 3', 'кончено 3'])
    for (const one of FAMILY) expect(await daysOf(one)).toEqual([addDays(TODAY, -14), addDays(TODAY, -7)])
    expect((await lastDay())?.day).toBe(TODAY)
  })

  it('второй запуск в тот же день — ни одного запроса; назавтра — без повторного скачивания файлов', async () => {
    await readAll(gitHubOf())
    const same = gitHubOf()
    expect(await readAll(same)).toEqual([])
    expect(same.paths).toEqual([])

    const next = gitHubOf()
    await readAll(next, { today: TOMORROW })
    expect(next.paths.length).toBeGreaterThan(0)
    // На неделю — один вопрос «были ли правки», файл не качается.
    expect(next.paths.every((path) => path.includes('/commits?'))).toBe(true)
    expect(new Set(next.paths).size).toBe(next.paths.length)
    expect((await lastDay())?.day).toBe(TOMORROW)
  })

  it('приложение не перезапускали, а день сменился — спрашивается снова', async () => {
    const launch = newLaunch()
    await readAll(gitHubOf(), { launch })
    const next = gitHubOf()
    await readAll(next, { launch, today: TOMORROW })
    expect(order(next.paths)).toEqual(['shelf', 'pond', 'grove'])
  })

  it('всех недель хватает — ни одного запроса и слова «дочитываю», день записан', async () => {
    const whole = { shelf: WHOLE, pond: WHOLE, grove: WHOLE }
    await readAll(gitHubOf(whole))
    const next = gitHubOf(whole)
    let isStarted = false
    await readAll(next, { today: TOMORROW, onStart: () => (isStarted = true) })
    expect(next.paths).toEqual([])
    expect(isStarted).toBe(false)
    expect((await lastDay())?.day).toBe(TOMORROW)
  })

  it('добавили приложение — в тот же день дочитано только оно', async () => {
    await readAll(gitHubOf(), { apps: [SHELF, POND] })
    const github = gitHubOf()
    await readAll(github)
    expect(order(github.paths)).toEqual(['grove'])
    const again = gitHubOf()
    await readAll(again)
    expect(again.paths).toEqual([])
  })

  it('ушёл с экрана — дальше не идёт, день не записан; вернулся — с того же места', async () => {
    const launch = newLaunch()
    const github = gitHubOf({ shelf: WHOLE })
    let ends = 0
    const isGone = () => order(github.paths).includes('pond')
    expect(await readAll(github, { launch, isGone, onApp: () => () => ends++ })).toBeNull()
    expect(order(github.paths)).toEqual(['shelf', 'pond'])
    expect(ends).toBe(2)
    expect(await lastDay()).toBeUndefined()

    const before = github.paths.length
    expect(await readAll(github, { launch })).toEqual([])
    const rest = github.paths.slice(before)
    expect(order(rest)).toEqual(['pond', 'grove'])
    expect(new Set(github.paths).size).toBe(github.paths.length)
    expect((await lastDay())?.day).toBe(TODAY)
  })

  it('одно упало — остальные дочитаны, день не записан; в следующий раз спрашивается только оно', async () => {
    const launch = newLaunch()
    const broken = gitHubOf({ pond: { filesStatus: 403 } })
    const text = failureText('noRights', POND.dataRepo)
    expect(await readAll(broken, { launch })).toEqual([{ name: 'Пруд', failure: 'noRights', text }])
    expect(await daysOf(GROVE)).toHaveLength(2)
    expect(await lastDay()).toBeUndefined()

    const healed = gitHubOf()
    expect(await readAll(healed, { launch })).toEqual([])
    expect(order(healed.paths)).toEqual(['pond'])
    expect((await lastDay())?.day).toBe(TODAY)
  })

  it('предел запросов — стоп сразу: следующих не спрашивает', async () => {
    const github = gitHubOf({ pond: { filesStatus: 403, limited: true } })
    expect(await readAll(github)).toEqual([{ name: 'Пруд', failure: 'limit', text: failureText('limit', POND.dataRepo) }])
    expect(order(github.paths)).toEqual(['shelf', 'pond'])
    expect(await lastDay()).toBeUndefined()
  })

  it('обычное чтение до приложения не дошло — не спрашивается и молчит, но день не записан', async () => {
    const github = gitHubOf()
    expect(await readAll(github, { isReached: (one) => one.id !== 'pond' })).toEqual([])
    expect(order(github.paths)).toEqual(['shelf', 'grove'])
    expect(await lastDay()).toBeUndefined()
  })
})

describe('проход общий с «Как было» (Р-52, Р-56)', () => {
  const readOne = (github: { fetch: typeof globalThis.fetch }, launch: ReturnType<typeof newLaunch>) =>
    readPass({ app: POND, token: TOKEN, today: TODAY, isGone: () => false, launch, fetch: github.fetch })

  it('дочитанное в «Как было» «Линия» не спрашивает, и наоборот', async () => {
    const launch = newLaunch()
    const github = gitHubOf()
    await readOne(github, launch)
    const before = github.paths.length
    await readAll(github, { launch })
    expect(order(github.paths.slice(before))).toEqual(['shelf', 'grove'])

    const after = github.paths.length
    expect(await readOne(github, launch)).toEqual({ kind: 'done' })
    expect(github.paths).toHaveLength(after)
  })

  it('читается прямо сейчас — второй ждёт, запросы не удваиваются', async () => {
    const launch = newLaunch()
    const github = gitHubOf()
    await Promise.all([readOne(github, launch), readAll(github, { launch }), readOne(github, launch)])
    expect(new Set(github.paths).size).toBe(github.paths.length)
  })

  it('ошибку «Как было» за запуск не повторяет, причина остаётся; другой токен — повод', async () => {
    const launch = newLaunch()
    const failed = await readOne(gitHubOf({ pond: { filesStatus: 401 } }), launch)
    expect(failed).toMatchObject({ kind: 'failed', failure: 'badToken' })
    const github = gitHubOf()
    expect(await readOne(github, launch)).toEqual(failed)
    expect(github.paths).toEqual([])
    expect(await readPass({ app: POND, token: `${TOKEN}-2`, today: TODAY, isGone: () => false, launch, fetch: github.fetch })).toEqual({ kind: 'done' })
  })
})

describe('кого не дочитали — одной строкой', () => {
  it('одинаковая причина — один раз, разные — через точку с запятой', () => {
    const offline = { text: 'нет связи', failure: 'offline' } as const
    expect(missedText([{ name: 'Полка', ...offline }])).toBe('Полка — нет связи')
    expect(missedText([{ name: 'Полка', ...offline }, { name: 'Пруд', text: 'не прочитано', failure: 'other' }, { name: 'Роща', ...offline }])).toBe('Полка, Роща — нет связи; Пруд — не прочитано')
  })
})
