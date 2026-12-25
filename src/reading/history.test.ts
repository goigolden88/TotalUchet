import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { db } from '../app/core.ts'
import { seenId } from '../app/model.ts'
import { addDays, type DateStr } from '../shared/core/dates.ts'
import { buildSummary, SUMMARY_PATH, summaryFile } from '../shared/core/summary.ts'
import { shelfSummary } from '../shared/testing/shelf.ts'
import { fakeGitHub, type FakeRepo, type FakeVersion } from './fakeGitHub.ts'
import { HISTORY_WEEKS, missingWeeks, readHistory, type HistoryOptions } from './history.ts'
import { failureText } from './read.ts'
import { allSeen, remember } from './seen.ts'

/** Выдуманные приложение, репозиторий и срезы (Р-01). */
const APP = { id: '01JAPP0000000000000000000A', dataRepo: 'someone/shelf-data' }
const TOKEN = 'fake-family-token'

/** Среда; неделя — с понедельника 14.12. */
const TODAY = '2026-12-16'
const THIS_WEEK = '2026-12-14'
const weekBack = (count: number): DateStr => addDays(THIS_WEEK, -7 * count)

const sliceOn = (day: DateStr, minutes = 30) => {
  const sessions = [{ id: 's', updatedAt: `${day}T08:00:00.000Z`, date: day, bookId: 'b', minutes }]
  return buildSummary(shelfSummary({ sessions, books: [] }, day), { sessions }, day)
}

/** Полдень по часам устройства — в любом поясе тот же день. */
const noon = (day: DateStr) => new Date(`${day}T12:00:00`).toISOString()
const version = (day: DateStr, content: string | null = summaryFile(sliceOn(day)).content): FakeVersion => ({ path: SUMMARY_PATH, at: noon(day), content })

/** По версии в среду каждой недели, от идущей назад. */
const everyWeek = (count: number) => Array.from({ length: count }, (_, back) => version(addDays(weekBack(back), 2)))

function read(github: { fetch: typeof globalThis.fetch }, over: Partial<HistoryOptions> = {}) {
  return readHistory({ app: APP, token: TOKEN, today: TODAY, asked: new Map(), fetch: github.fetch, now: () => '2026-12-16T09:00:00.000Z', ...over })
}

const gitHubWith = (repo: FakeRepo) => fakeGitHub({ [APP.dataRepo]: repo })
const lists = (paths: readonly string[]) => paths.filter((path) => path.includes('/commits?'))
const files = (paths: readonly string[]) => paths.filter((path) => path.includes('/contents/'))
const daysInArchive = async () => (await allSeen(APP.id)).map((one) => one.computedOn).sort()

/** Понедельники недель, у которых спросили список версий, — по местным часам. */
const askedWeeks = (paths: readonly string[]) =>
  lists(paths).map((path) => {
    const since = new Date(new URLSearchParams(path.split('?')[1]).get('since') ?? '')
    return `${since.getFullYear()}-${String(since.getMonth() + 1).padStart(2, '0')}-${String(since.getDate()).padStart(2, '0')}`
  })

beforeEach(async () => {
  await db.close().catch(() => {})
  globalThis.indexedDB = new IDBFactory()
})

afterEach(async () => {
  await db.close().catch(() => {})
})

describe('каких недель не хватает (Р-52)', () => {
  it('архив пуст — все закончившиеся, свежие сверху; идущей нет', () => {
    const weeks = missingWeeks([], TODAY)
    expect(weeks).toHaveLength(HISTORY_WEEKS)
    expect(weeks[0]).toBe(weekBack(1))
    expect(weeks.at(-1)).toBe(weekBack(HISTORY_WEEKS))
  })

  it('досчитывает неделю только срез, посчитанный после её конца', async () => {
    const day = addDays(weekBack(2), 6)
    await remember(APP.id, 'a', sliceOn(day), noon(day))
    const weeks = missingWeeks(await allSeen(APP.id), TODAY)
    expect(weeks).toContain(weekBack(2))
    expect(weeks).not.toContain(weekBack(3))
  })
})

describe('чтение истории (Р-52)', () => {
  it('архив пуст, версии есть каждую неделю — по одной на неделю, вместе с идущей', async () => {
    const github = gitHubWith({ history: everyWeek(HISTORY_WEEKS + 5) })
    expect(await read(github)).toEqual({ kind: 'done' })
    expect(askedWeeks(github.paths).sort()).toEqual(Array.from({ length: HISTORY_WEEKS }, (_, back) => weekBack(back)).sort())
    expect(files(github.paths)).toHaveLength(HISTORY_WEEKS)
    expect(missingWeeks(await allSeen(APP.id), TODAY)).toEqual([])
  })

  it('берётся последняя версия недели; чужие файлы не в счёт', async () => {
    const monday = weekBack(1)
    const other = { path: 'meta.json', at: noon(addDays(monday, 5)), content: '{}' }
    await read(gitHubWith({ history: [version(addDays(monday, 1)), version(addDays(monday, 4)), other] }))
    expect(await daysInArchive()).toEqual([addDays(monday, 4)])
  })

  it('чего хватает — не просится: спрошена одна неделя, та, что досчитает дыру', async () => {
    // Есть срезы каждой недели, кроме одной: дыра — неделя перед ней.
    for (let back = 0; back <= HISTORY_WEEKS; back++) {
      if (back === 4) continue
      const day = addDays(weekBack(back), 2)
      await remember(APP.id, `s${back}`, sliceOn(day), noon(day))
    }
    const github = gitHubWith({ history: everyWeek(HISTORY_WEEKS + 1) })
    await read(github)
    expect(askedWeeks(github.paths)).toEqual([weekBack(4)])
    expect(files(github.paths)).toHaveLength(1)

    const again = gitHubWith({ history: everyWeek(HISTORY_WEEKS + 1) })
    let isStarted = false
    await read(again, { onStart: () => (isStarted = true) })
    expect(again.paths).toEqual([])
    expect(isStarted).toBe(false)
  })

  it('у следующей недели версий нет — берётся версия самой; второй запуск файл не качает', async () => {
    const day = addDays(weekBack(3), 2)
    const github = gitHubWith({ history: [version(day)] })
    expect(await read(github)).toEqual({ kind: 'done' })
    expect(await daysInArchive()).toEqual([day])
    // Неделя досчитана не до конца и остаётся недостающей; предыдущую тот же срез закрыл.
    const weeks = missingWeeks(await allSeen(APP.id), TODAY)
    expect(weeks).toContain(weekBack(3))
    expect(weeks).not.toContain(weekBack(4))

    const again = gitHubWith({ history: [version(day)] })
    await read(again)
    expect(lists(again.paths).length).toBeGreaterThan(0)
    expect(files(again.paths)).toEqual([])
  })

  it('срез судится по своему дню расчёта, а не по времени коммита', async () => {
    // Посчитан в воскресенье, закоммичен в понедельник: прошлую неделю он не досчитывает.
    const sunday = addDays(weekBack(1), 6)
    const late = { path: SUMMARY_PATH, at: noon(THIS_WEEK), content: summaryFile(sliceOn(sunday)).content }
    await read(gitHubWith({ history: [late] }))
    expect(await daysInArchive()).toEqual([sunday])
    expect(missingWeeks(await allSeen(APP.id), TODAY)[0]).toBe(weekBack(1))
  })

  it('битая, старой формы и удалённая версии пропускаются, остальные читаются', async () => {
    const history = everyWeek(HISTORY_WEEKS + 1)
    history[3] = version(addDays(weekBack(3), 2), '{')
    history[8] = version(addDays(weekBack(8), 2), '{"format":0}')
    history[12] = version(addDays(weekBack(12), 2), null)
    expect(await read(gitHubWith({ history }))).toEqual({ kind: 'done' })
    expect(missingWeeks(await allSeen(APP.id), TODAY)).toEqual([weekBack(4), weekBack(9), weekBack(13)])
  })

  it('запись за тот же день расчёта не трогается', async () => {
    // Архив знает прошлую среду, а версия той недели — той же среды, но с другими числами.
    const day = addDays(weekBack(5), 2)
    const own = await remember(APP.id, 'own', sliceOn(day, 45), noon(day))
    // Закоммичена днём позже: список скажет, что версия новее, и файл прочитается.
    const late = { ...version(day), at: noon(addDays(day, 1)) }
    const github = gitHubWith({ history: [late] })
    await read(github)
    expect(files(github.paths)).toHaveLength(1)
    expect(await db.get('seen', seenId(APP.id, day))).toEqual(own)
  })

  it('русские буквы в файле целы; readAt — время чтения, sha — отпечаток файла', async () => {
    const day = addDays(weekBack(0), 1)
    await read(gitHubWith({ history: [version(day)] }))
    const [one] = await allSeen(APP.id)
    expect(one?.summary).toEqual(sliceOn(day))
    expect(JSON.stringify(one?.summary)).toContain('Чтение')
    expect(one?.readAt).toBe('2026-12-16T09:00:00.000Z')
    expect(one?.sha).toMatch(/^[0-9a-f]{40}$/)
  })

  it('планы вперёд из прежних недель не берутся, если в архиве есть день позже (Р-53)', async () => {
    const withPlan = (day: DateStr) => {
      const ahead = [{ key: 'b', name: 'Вернуть книгу', when: addDays(day, 10), link: '#/book/1' }]
      return buildSummary({ ...shelfSummary({ sessions: [], books: [] }, day), ahead }, {}, day)
    }
    await remember(APP.id, 'new', withPlan(TODAY), noon(TODAY))
    const history = everyWeek(5).map((one, back) => ({ ...one, content: summaryFile(withPlan(addDays(weekBack(back), 1))).content }))
    expect(await read(gitHubWith({ history }))).toEqual({ kind: 'done' })
    const seen = await allSeen(APP.id)
    expect(seen.length).toBeGreaterThan(3)
    expect(seen.filter((one) => 'ahead' in one.summary).map((one) => one.computedOn)).toEqual([TODAY])
  })

  it('пустая история и репозиторий без коммитов — не ошибка', async () => {
    expect(await read(gitHubWith({}))).toEqual({ kind: 'done' })
    expect(await read(gitHubWith({ files: null }))).toEqual({ kind: 'done' })
  })

  it('ни одного запроса, кроме двух видов, и только с токеном в заголовке', async () => {
    const seen: { url: string; method: string }[] = []
    const github = gitHubWith({ history: everyWeek(HISTORY_WEEKS + 1), files: { 'meta.json': '{}' } })
    const spy: typeof globalThis.fetch = (input, init) => {
      seen.push({ url: String(input), method: init?.method ?? 'GET' })
      return github.fetch(input, init)
    }
    await read({ fetch: spy })
    const allowed = /^https:\/\/api\.github\.com\/repos\/someone\/shelf-data\/(commits\?path=summary\.json&since=[^&]+&until=[^&]+&per_page=1|contents\/summary\.json\?ref=\w+)$/
    expect(seen.filter(({ url, method }) => method !== 'GET' || !allowed.test(url))).toEqual([])
    expect(new Set(github.auth)).toEqual(new Set([`Bearer ${TOKEN}`]))
    expect(seen.some(({ url }) => url.includes(TOKEN))).toBe(false)
  })

  it('разом — не больше четырёх запросов', async () => {
    const github = gitHubWith({ history: everyWeek(HISTORY_WEEKS + 1) })
    let going = 0
    let most = 0
    const slow: typeof globalThis.fetch = async (input, init) => {
      most = Math.max(most, ++going)
      await new Promise((done) => setTimeout(done, 1))
      const response = await github.fetch(input, init)
      going--
      return response
    }
    await read({ fetch: slow })
    expect(most).toBe(4)
  })
})

describe('не вышло целиком (Р-52)', () => {
  it('401 и 403 — причины словами «Сводки»; 404 — токен не видит репозиторий', async () => {
    const failed = (failure: 'badToken' | 'limit' | 'noRights' | 'noAccess') => ({ kind: 'failed', failure, text: failureText(failure, APP.dataRepo) })
    expect(await read(gitHubWith({ filesStatus: 401 }))).toEqual(failed('badToken'))
    expect(await read(gitHubWith({ filesStatus: 403, limited: true }))).toEqual(failed('limit'))
    expect(await read(gitHubWith({ filesStatus: 403 }))).toEqual(failed('noRights'))
    expect(await read(fakeGitHub({}))).toEqual(failed('noAccess'))
  })

  it('GitHub просит подождать — лимит, а не права; 403 без всего — права (Р-59)', async () => {
    const answer = async (status: number, headers: Record<string, string>, body: string) => {
      const result = await read({ fetch: async () => new Response(body, { status, headers }) })
      return result.kind === 'failed' ? result.failure : result.kind
    }
    const refused = JSON.stringify({ message: 'Resource not accessible by personal access token' })
    expect(await answer(403, { 'retry-after': '60' }, refused)).toBe('limit')
    expect(await answer(429, {}, refused)).toBe('limit')
    expect(await answer(403, { 'x-ratelimit-remaining': '4000' }, JSON.stringify({ message: 'You have exceeded a secondary rate limit.' }))).toBe('limit')
    expect(await answer(403, { 'x-ratelimit-remaining': '4000' }, refused)).toBe('noRights')
    expect(await answer(403, {}, '')).toBe('noRights')
  })

  it('имя репозитория не разобралось — ни одного запроса', async () => {
    const github = gitHubWith({})
    expect(await read(github, { app: { ...APP, dataRepo: 'не имя' } })).toMatchObject({ kind: 'failed', failure: 'badRepo' })
    expect(github.paths).toEqual([])
  })

  it('обрыв посередине — «нет связи», прочитанное сохранено, новые запросы не идут', async () => {
    const github = gitHubWith({ history: everyWeek(HISTORY_WEEKS + 1) })
    let count = 0
    const cut: typeof globalThis.fetch = (input, init) => (++count > 20 ? Promise.reject(new TypeError('Failed to fetch')) : github.fetch(input, init))
    expect(await read({ fetch: cut })).toEqual({ kind: 'failed', failure: 'offline', text: 'нет связи' })
    expect(count).toBeLessThanOrEqual(24)
    const kept = (await daysInArchive()).length
    expect(kept).toBe(files(github.paths).length)
    expect(kept).toBeGreaterThan(0)
  })

  it('ответ оборвался на теле — тоже «нет связи»', async () => {
    const body = () => new ReadableStream({ start: (stream) => stream.error(new TypeError('network error')) })
    const cut: typeof globalThis.fetch = async () => new Response(body(), { status: 200 })
    expect(await read({ fetch: cut })).toMatchObject({ kind: 'failed', failure: 'offline' })
  })

  it('ушёл с экрана — новых запросов нет; вернулся — дочитано, спрошенное не повторяется', async () => {
    const github = gitHubWith({ history: everyWeek(HISTORY_WEEKS + 1) })
    const asked = new Map()
    expect(await read(github, { asked, isGone: () => github.paths.length >= 10 })).toEqual({ kind: 'left' })
    expect(github.paths).toHaveLength(10)
    const before = (await daysInArchive()).length
    expect(before).toBeGreaterThan(0)

    expect(await read(github, { asked })).toEqual({ kind: 'done' })
    expect(missingWeeks(await allSeen(APP.id), TODAY)).toEqual([])
    expect(new Set(files(github.paths)).size).toBe(files(github.paths).length)
  })
})
