import { describe, expect, it } from 'vitest'
import { seenId, type App, type Seen } from '../app/model.ts'
import { stateLine, stored, type AppState } from '../reading/refresh.ts'
import { buildSummary, summaryPeriods, type Metric, type NameList } from '../shared/core/summary.ts'
import { NO_SLICE_ANYWHERE, NOTHING_LIVE } from './division.ts'
import { CHOICES, periodFrom, screenPeriod } from './periods.ts'
import { pictureNow, pictureOn, unreadNow, type Archive, type Picture } from './picture.ts'

/** Всё выдуманное (Р-01). 24.12.2026 — четверг, неделя — 21–27 декабря. */
const TODAY = '2026-12-24'
const NOW = { reading: 0, noToken: false }

function app(id: string, order: number): App {
  return { id, updatedAt: '', name: id, dataRepo: `someone/${id}-data`, site: `https://example.org/${id}/`, order }
}

const metric = (n: number): Metric => ({ key: 'k', label: 'Строка', value: { n, unit: 'count' }, basis: 'по записям' })
const LISTS: NameList[] = [{ key: 'reading', label: 'Читаю', names: ['Яблоко'], link: '/reading', basis: 'одна книга' }]

function slice(id: string, day: string, n: number): Seen {
  const periods = summaryPeriods(day).map((period) => ({ ...period, through: period.to >= day ? day : null, metrics: [metric(n)] }))
  const summary = buildSummary({ periods, attention: [], lists: LISTS }, {}, day)
  return { id: seenId(id, day), updatedAt: '', app: id, computedOn: day, readAt: '', sha: day, summary }
}

const POND = app('pond', 1)
const SHELF = app('shelf', 2)
const GROVE = app('grove', 3)
const APPS = [POND, SHELF, GROVE]

/** «Пруд» и «Полка» прочитаны сегодня, «Роща» — с ошибкой, последний её срез — 10 декабря. */
const ARCHIVE: Archive = new Map([
  ['pond', [slice('pond', '2026-12-10', 5), slice('pond', TODAY, 1), slice('pond', '2026-12-08', 4)]],
  ['shelf', [slice('shelf', TODAY, 2)]],
  ['grove', [slice('grove', '2026-12-10', 7)]],
])
const FAILED: Pick<AppState, 'status' | 'text'> = { status: 'noAccess', text: 'токен не видит репозиторий' }
const STATES = new Map<string, AppState>([
  ['pond', stored(ARCHIVE.get('pond')?.[1])],
  ['shelf', stored(ARCHIVE.get('shelf')?.[0])],
  ['grove', { ...FAILED, seen: ARCHIVE.get('grove')?.[0] }],
])

function on(from: string, options: { apps?: App[]; archive?: Archive; states?: ReadonlyMap<string, AppState>; grain?: 'week' | 'month' } = {}): Picture {
  const screen = periodFrom(options.grain ?? 'week', from, TODAY)
  if (!screen) throw new Error(from)
  return pictureOn(options.apps ?? APPS, options.states ?? STATES, options.archive ?? ARCHIVE, screen, NOW)
}

const names = (apps: readonly { app: App }[]) => apps.map((each) => each.app.id)

describe('«Экран периода» — что показано (Р-54)', () => {
  it('четыре нынешних отрезка — тот же результат, что у «Сводки», с ошибками чтения', () => {
    for (const { id } of CHOICES) {
      const screen = screenPeriod(id, TODAY)
      const picture = pictureOn(APPS, STATES, ARCHIVE, screen, NOW)
      expect(picture).toEqual(pictureNow(APPS, STATES, screen, NOW))
      expect(picture.kind).toBe('now')
      expect(picture.states).toBe(STATES)
    }
    // И в виде из адреса — тоже: прошлая неделя.
    expect(on('2026-12-16')).toEqual(pictureNow(APPS, STATES, screenPeriod('lastWeek', TODAY), NOW))
  })

  it('старая неделя: поздний срез, где она есть, спокойно и без «Давно не открывали»', () => {
    const { kind, division, states, noSlice, nothingLive } = on('2026-12-07')
    expect(kind).toBe('archive')
    expect(names(division.live)).toEqual(['pond', 'grove'])
    expect(division.live.map(({ block }) => [block.freshness, block.body.kind === 'rows' && [block.body.going, block.body.rows[0]?.value.text]])).toEqual([
      ['посчитано 10.12 · записей нет', ['посчитано только по 10.12', '5']],
      ['посчитано 10.12 · записей нет', ['посчитано только по 10.12', '7']],
    ])
    expect(division.asleep).toEqual([])
    expect(division.unseen).toEqual([])
    expect([...states.values()].map((state) => stateLine(state, TODAY))).toEqual(['', '', ''])
    expect(nothingLive).toBe('')
    // Среза за неделю нет — отдельно: не известно, а не ноль.
    expect(noSlice.map((each) => each.id)).toEqual(['shelf'])
  })

  it('списки названий — только из последнего среза приложения', () => {
    const { division } = on('2026-12-07')
    expect(division.live.map(({ app: { id }, block }) => [id, block.lists.length])).toEqual([['pond', 0], ['grove', 1]])
  })

  it('срезы есть, записей ни у кого — «ничего нет»; у кого среза нет — отдельно', () => {
    const archive = new Map([['pond', [slice('pond', '2026-12-10', 0)]], ['shelf', [slice('shelf', TODAY, 2)]]])
    const picture = on('2026-12-07', { apps: [POND, SHELF], archive })
    expect(picture).toMatchObject({ kind: 'archive', nothingLive: NOTHING_LIVE, noSlice: [SHELF] })
    expect(names(picture.division.empty)).toEqual(['pond'])
  })

  it('отрезка нет ни у кого — и в дыре, и раньше края архива', () => {
    for (const from of ['2026-11-02', '2020-01-06']) expect(on(from)).toMatchObject({ kind: 'none', nothingLive: '', noSlice: APPS })
  })

  it('убранного приложения нет, хоть архив его и помнит; вернули — вернулось', () => {
    expect(names(on('2026-12-07', { apps: [POND] }).division.live)).toEqual(['pond'])
    expect(names(on('2026-12-07', { apps: [POND, GROVE] }).division.live)).toEqual(['pond', 'grove'])
  })

  it('срезов ещё нет ни одного — как на «Сводке»: состояние чтения у каждого', () => {
    const states = new Map<string, AppState>([['pond', { ...FAILED, seen: undefined }]])
    const picture = on('2026-12-07', { apps: [POND], archive: new Map([['pond', []]]), states })
    expect(picture).toMatchObject({ kind: 'now', division: { unseen: [POND] }, noSlice: [] })
    expect(picture.states).toBe(states)
  })

  it('первый срез уже прочитан, а в архив экрана ещё не попал — не «Давно не открывали»', () => {
    expect(on('2026-12-07', { apps: [SHELF], archive: new Map() })).toMatchObject({ kind: 'none', division: { asleep: [] } })
  })
})

describe('понедельник: приложения ещё не открывали (Р-63)', () => {
  const MONDAY = '2026-12-28'
  const at = (id: 'thisWeek' | 'lastWeek', shown: readonly [App, AppState][], now = NOW) =>
    pictureNow(shown.map(([each]) => each), new Map(shown.map(([each, state]) => [each.id, state])), screenPeriod(id, MONDAY), now).nothingLive
  const lastWeek = (each: App, n: number): [App, AppState] => [each, stored(slice(each.id, '2026-12-27', n))]
  const opened = (each: App, n: number): [App, AppState] => [each, stored(slice(each.id, MONDAY, n))]
  const failed = (each: App): [App, AppState] => [each, { ...FAILED, seen: undefined }]

  it('эту неделю не застал ни один срез — «не известно», хоть прошлая и была пустой', () => {
    expect(at('thisWeek', [lastWeek(POND, 3), lastWeek(SHELF, 0)])).toBe(NO_SLICE_ANYWHERE)
    expect(at('lastWeek', [lastWeek(POND, 0), lastWeek(SHELF, 0)])).toBe(NOTHING_LIVE)
  })

  it('один открыли, и там пусто, — «ничего нет»', () => {
    expect(at('thisWeek', [opened(POND, 0), lastWeek(SHELF, 2)])).toBe(NOTHING_LIVE)
  })

  it('не прочитанный назван; его первый срез ещё читается — ни слова', () => {
    expect(at('thisWeek', [lastWeek(POND, 3), failed(SHELF)])).toBe(`${NO_SLICE_ANYWHERE} Не прочитаны: shelf.`)
    expect(at('thisWeek', [lastWeek(POND, 3), failed(SHELF)], { reading: 1, noToken: false })).toBe('')
  })
})

describe('кого не прочитали — одно на «ничего нет» и «Зовут» (Р-63)', () => {
  const NEVER: AppState = { ...FAILED, seen: undefined }
  const unread = (states: ReadonlyMap<string, AppState>, now = NOW) => unreadNow(APPS, states, now)?.map(({ id }) => id) ?? null

  it('не прочитался сейчас, но прежний срез есть, — не назван', () => {
    expect(unread(STATES)).toEqual([])
  })

  it('ни разу не прочитался — назван; срез не отдаёт — нет', () => {
    expect(unread(new Map([...STATES, ['grove', NEVER]]))).toEqual(['grove'])
    expect(unread(new Map([...STATES, ['grove', { ...NEVER, status: 'none' as const }]]))).toEqual([])
  })

  it('чтение идёт, а чей-то срез ещё не видели — рано; увидены все — не ждём', () => {
    expect(unread(new Map([...STATES, ['grove', NEVER]]), { reading: 1, noToken: false })).toBeNull()
    expect(unread(STATES, { reading: 3, noToken: false })).toEqual([])
  })

  it('ещё не читали: с токеном — рано, без токена читать и не будут', () => {
    const states = new Map([...STATES, ['grove', stored(undefined)]])
    expect(unread(states)).toBeNull()
    expect(unread(states, { reading: 0, noToken: true })).toEqual(['grove'])
  })
})
