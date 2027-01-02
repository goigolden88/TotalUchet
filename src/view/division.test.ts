import { describe, expect, it } from 'vitest'
import type { App } from '../app/model.ts'
import type { AppState } from '../reading/refresh.ts'
import { buildSummary, summaryPeriods, type Metric, type Summary, type Value } from '../shared/core/summary.ts'
import { divide, isNothingLive, NO_SLICE_ANYWHERE, NOTHING_LIVE, nothingLiveText, placedBrief, unreadApps, type Division } from './division.ts'
import { screenPeriod, type Choice } from './periods.ts'

/** Всё выдуманное (Р-01). 23.12.2026 — среда. */
const TODAY = '2026-12-23'

function app(id: string, order: number, name = id): App {
  return { id, updatedAt: '', name, dataRepo: `someone/${id}-data`, site: `https://example.org/${id}/`, order }
}

const metric = (key: string, value: Value): Metric => ({ key, label: key, value, basis: 'по записям' })
const n = (key: string, amount: number) => metric(key, { n: amount, unit: 'count' })

/** Срез дня `day`: у идущих отрезков — `now`, у закончившихся — `before`. */
function slice(day: string, now: Metric[], before: Metric[] = now): Summary {
  const periods = summaryPeriods(day).map((period) => ({
    ...period,
    through: period.to >= day ? day : null,
    metrics: period.to >= day ? now : before,
  }))
  return buildSummary({ periods, attention: [] }, {}, day)
}

/** Кто в какой группе — по id. */
const ids = ({ live, empty, asleep, unseen }: Division) => ({
  live: live.map((each) => each.app.id),
  empty: empty.map((each) => each.app.id),
  asleep: asleep.map((each) => each.app.id),
  unseen: unseen.map((each) => each.id),
})

/** Группа одного приложения со срезом на отрезке. */
function placeOf(summary: Summary, choice: Choice = 'thisWeek'): string {
  const division = ids(divide([app('a', 1)], new Map([['a', summary]]), screenPeriod(choice, TODAY)))
  return Object.entries(division).find(([, group]) => group.length > 0)?.[0] ?? ''
}

describe('деление приложений на отрезке (Р-45)', () => {
  it('пять приложений во всех состояниях; внутри групп — порядок человека', () => {
    const apps = [app('sleepy', 5), app('zeros', 2), app('second', 4), app('failed', 3), app('first', 1)]
    const latest = new Map([
      ['sleepy', slice('2026-10-20', [n('k', 3)])],
      ['zeros', slice(TODAY, [n('k', 0)])],
      ['second', slice(TODAY, [n('k', 3)])],
      ['first', slice(TODAY, [n('k', 1)])],
    ])
    const division = divide(apps, latest, screenPeriod('thisWeek', TODAY))
    expect(ids(division)).toEqual({ live: ['first', 'second'], empty: ['zeros'], asleep: ['sleepy'], unseen: ['failed'] })
    expect(isNothingLive(division)).toBe(false)
  })

  it('порядок человека — и у пустых, и у спящих; убранного приложения нет', () => {
    const apps = [app('d', 4), app('c', 3), { ...app('x', 0), deleted: true }, app('b', 2), app('a', 1)]
    const latest = new Map([
      ['a', slice('2026-10-18', [])],
      ['b', slice(TODAY, [n('k', 0)])],
      ['c', slice('2026-10-20', [])],
      ['d', slice(TODAY, [n('k', 0)])],
      ['x', slice(TODAY, [n('k', 9)])],
    ])
    expect(ids(divide(apps, latest, screenPeriod('thisWeek', TODAY)))).toEqual({ live: [], empty: ['b', 'd'], asleep: ['a', 'c'], unseen: [] })
  })

  it('одни нули, «не известно» и «не ясно» — пусто; весь отрезок «не известно» — тоже', () => {
    expect(placeOf(slice(TODAY, [n('a', 0), metric('b', { money: 0, currency: 'RUB' })]))).toBe('empty')
    expect(placeOf(slice(TODAY, [n('a', 0), metric('b', { unknown: 'no-data', text: 'записей нет' }), metric('c', { verdict: 'open' })]))).toBe('empty')
    const summary = slice(TODAY, [n('a', 5)])
    const unknown = summary.periods.map((period) => ({ ...period, metrics: { unknown: 'no-data', text: 'записей нет' } }))
    expect(placeOf({ ...summary, periods: unknown })).toBe('empty')
  })

  it('число, деньги, «выполнено» или «не выполнено» хоть в одной строке — живое', () => {
    expect(placeOf(slice(TODAY, [n('a', 0), n('b', 1)]))).toBe('live')
    expect(placeOf(slice(TODAY, [metric('a', { money: -500, currency: 'RUB' })]))).toBe('live')
    expect(placeOf(slice(TODAY, [metric('a', { verdict: 'met' })]))).toBe('live')
    expect(placeOf(slice(TODAY, [n('a', 0), metric('b', { verdict: 'failed' })]))).toBe('live')
  })

  it('ноль, а в прошлом отрезке было — живое; отрезок закончился — прошлое не в счёт', () => {
    const summary = slice(TODAY, [n('a', 0)], [n('a', 3)])
    expect(placeOf(summary)).toBe('live')
    expect(placeOf(slice(TODAY, [n('a', 3)], [n('a', 0)]), 'lastWeek')).toBe('empty')
  })

  it('отрезка в срезе нет — спящее; срез старый, но отрезок в нём есть — живое: делится заново на каждом отрезке', () => {
    const november = slice('2026-11-20', [n('a', 3)])
    expect(placeOf(november)).toBe('asleep')
    expect(placeOf(november, 'thisMonth')).toBe('asleep')
    expect(placeOf(november, 'lastMonth')).toBe('live')
  })

  it('срез не прочитался: виден прежний — по нему и делится, не виден — отдельно', () => {
    // На вход идёт последний увиденный срез: из архива он или прочитан сейчас, делению всё равно.
    const seen = new Map([['a', slice('2026-12-21', [n('k', 2)])]])
    expect(ids(divide([app('a', 1), app('b', 2)], seen, screenPeriod('thisWeek', TODAY)))).toMatchObject({ live: ['a'], unseen: ['b'] })
  })
})

describe('дни болезни — строкой у остальных живых (Р-47)', () => {
  const ill = (amount: number): Metric => ({ key: 'illness.days', label: 'Дни болезни', value: { n: amount, unit: 'days' }, basis: 'по записям' })
  const other = n('k', 5)

  /** Строка у каждого живого — по id; хозяин — «Луг» (`owner`), первый по порядку. */
  function besides(owner: Summary, choice: Choice = 'thisWeek', today = TODAY): Record<string, string> {
    const apps = [app('owner', 1, 'Луг'), app('a', 2), app('b', 3)]
    const latest = new Map([['owner', owner], ['a', slice(today, [other])], ['b', slice(today, [other])]])
    return besidesOf(divide(apps, latest, screenPeriod(choice, today)))
  }
  const besidesOf = ({ live }: Division) => Object.fromEntries(live.map((each) => [each.app.id, each.beside]))

  it('больше нуля — у всех живых слова и числа хозяина с прошлым; у самого хозяина строки нет', () => {
    const line = 'Дни болезни: 3 дня · за всю прошлую — 2 дня («Луг»)'
    expect(besides(slice(TODAY, [other, ill(3)], [ill(2)]))).toEqual({ owner: '', a: line, b: line })
  })

  it('на четырёх отрезках: у месяца «за весь прошлый», у закончившихся прошлого рядом нет', () => {
    const summary = slice(TODAY, [ill(3)], [ill(2)])
    expect(besides(summary, 'thisMonth').a).toBe('Дни болезни: 3 дня · за весь прошлый — 2 дня («Луг»)')
    expect(besides(summary, 'lastWeek').a).toBe('Дни болезни: 2 дня («Луг»)')
    expect(besides(summary, 'lastMonth').a).toBe('Дни болезни: 2 дня («Луг»)')
  })

  it('ноль, а на прошлой болел — строка есть; ноль и там, и там — нет', () => {
    expect(besides(slice(TODAY, [ill(0)], [ill(3)])).a).toBe('Дни болезни: 0 дней · за всю прошлую — 3 дня («Луг»)')
    expect(besides(slice(TODAY, [other, ill(0)], [ill(0)]))).toEqual({ owner: '', a: '', b: '' })
    expect(besides(slice(TODAY, [other, ill(0)], [ill(3)]), 'thisWeek').owner).toBe('')
  })

  it('«не известно», строки нет, отрезок «не известно» целиком — ни слова', () => {
    const unknown: Metric = { ...ill(0), value: { unknown: 'no-data', text: 'записей нет' } }
    expect(besides(slice(TODAY, [other, unknown], [ill(3)]))).toEqual({ owner: '', a: '', b: '' })
    expect(besides(slice(TODAY, [other], [ill(3)]))).toEqual({ owner: '', a: '', b: '' })
    const summary = slice(TODAY, [ill(3)])
    const periods = summary.periods.map((period) => ({ ...period, metrics: { unknown: 'no-data', text: 'записей нет' } }))
    expect(besides({ ...summary, periods })).toEqual({ a: '', b: '' })
  })

  it('хозяин спит или его среза не видели — ни слова', () => {
    expect(besides(slice('2026-11-20', [ill(3)]))).toEqual({ a: '', b: '' })
    const division = divide([app('owner', 1), app('a', 2)], new Map([['a', slice(TODAY, [other])]]), screenPeriod('thisWeek', TODAY))
    expect(besidesOf(division)).toEqual({ a: '' })
  })

  it('у пустых и спящих строки нет', () => {
    const apps = [app('owner', 1), app('zeros', 2), app('sleepy', 3)]
    const latest = new Map([['owner', slice(TODAY, [ill(3)])], ['zeros', slice(TODAY, [n('k', 0)])], ['sleepy', slice('2026-10-20', [other])]])
    const { empty, asleep } = divide(apps, latest, screenPeriod('thisWeek', TODAY))
    expect([...empty, ...asleep].map((each) => [each.app.id, each.beside])).toEqual([['zeros', ''], ['sleepy', '']])
  })

  it('двое отдают строку — берётся первый в порядке человека; у первого показать нечего — следующий', () => {
    const apps = [app('second', 2, 'Пруд'), app('first', 1, 'Луг'), app('a', 3)]
    const divided = (first: number) =>
      besidesOf(
        divide(
          apps,
          new Map([['second', slice(TODAY, [ill(4)])], ['first', slice(TODAY, [other, ill(first)])], ['a', slice(TODAY, [other])]]),
          screenPeriod('lastWeek', TODAY),
        ),
      )
    expect(divided(3)).toEqual({ first: '', second: 'Дни болезни: 3 дня («Луг»)', a: 'Дни болезни: 3 дня («Луг»)' })
    expect(divided(0)).toEqual({ first: 'Дни болезни: 4 дня («Пруд»)', second: '', a: 'Дни болезни: 4 дня («Пруд»)' })
  })

  it('хозяин отстаёт — назван день, по который верны его числа; досчитан — дня нет', () => {
    // Идёт: срез вчерашний. 21.12.2026 — понедельник, неделя 14–20.12 закончилась.
    expect(besides(slice('2026-12-22', [ill(3)], [ill(0)])).a).toBe('Дни болезни: 3 дня · за всю прошлую — 0 дней («Луг», по 22.12)')
    const monday = '2026-12-21'
    expect(besides(slice('2026-12-16', [ill(3)]), 'lastWeek', monday).a).toBe('Дни болезни: 3 дня («Луг», по 16.12)')
    expect(besides(slice('2026-12-20', [ill(3)]), 'lastWeek', monday).a).toBe('Дни болезни: 3 дня («Луг», по 20.12)')
    expect(besides(slice(monday, [ill(3)]), 'lastWeek', monday).a).toBe('Дни болезни: 3 дня («Луг»)')
  })

  it('данные хозяина короче отрезка — день из `through`; `through` нет — день расчёта', () => {
    const summary = slice(TODAY, [ill(3)])
    const cut = { ...summary, periods: summary.periods.map((period) => (period.to === '2026-12-20' ? { ...period, through: '2026-12-17' } : period)) }
    expect(besides(cut, 'lastWeek').a).toBe('Дни болезни: 3 дня («Луг», по 17.12)')
    const behind = slice('2026-12-22', [ill(3)], [])
    const silent = { ...behind, periods: behind.periods.map((period) => ({ ...period, through: null })) }
    expect(besides(silent).a).toBe('Дни болезни: 3 дня («Луг», по 22.12)')
  })
})

describe('строка группы и «ничего нет» (Р-45)', () => {
  it('у спящих — день расчёта, другого года — с годом; у пустых — имена', () => {
    const apps = [app('a', 1, 'Полка'), app('b', 2, 'Пруд'), app('c', 3, 'Луг'), app('d', 4, 'Роща')]
    const latest = new Map([
      ['a', slice('2026-10-20', [])],
      ['b', slice('2025-10-18', [])],
      ['c', slice(TODAY, [n('k', 0)])],
      ['d', slice(TODAY, [n('k', 0)])],
    ])
    const { asleep, empty } = divide(apps, latest, screenPeriod('thisWeek', TODAY))
    expect(placedBrief(asleep)).toBe('Полка — с 20.10, Пруд — с 18.10.2025')
    expect(placedBrief(empty)).toBe('Луг, Роща')
  })

  it('«ничего нет» — только когда хоть один срез увиден (Я-21)', () => {
    const screen = screenPeriod('thisWeek', TODAY)
    expect(isNothingLive(divide([app('a', 1)], new Map(), screen))).toBe(false)
    expect(isNothingLive(divide([app('a', 1), app('b', 2)], new Map([['a', slice(TODAY, [n('k', 0)])]]), screen))).toBe(true)
  })
})

describe('непрочитанное — не «ничего нет» (Р-48)', () => {
  const zeros = app('zeros', 1, 'Луг')
  const pond = app('pond', 3, 'Пруд')
  const shelf = app('shelf', 2, 'Полка')
  type States = Record<string, AppState['status']>

  /** Фраза «Сводки»: у «Луга» срез с нулями, остальных ещё не видели; `null` — ещё читаются. */
  function phrase(states: States, options: { noToken?: boolean; seen?: Summary | null } = {}): string | null {
    const seen = options.seen === undefined ? slice(TODAY, [n('k', 0)]) : options.seen
    const apps = [zeros, pond, shelf].filter((each) => each === zeros || each.id in states)
    const division = divide(apps, new Map(seen ? [['zeros', seen]] : []), screenPeriod('thisWeek', TODAY))
    const known = new Map(Object.entries(states).map(([id, status]) => [id, { status }]))
    const unread = unreadApps(division.unseen, known, options.noToken ?? false)
    return unread && nothingLiveText(division, unread)
  }

  it('не прочитались — названы в порядке человека', () => {
    expect(phrase({ pond: 'noAccess', shelf: 'broken' })).toBe(
      'За этот отрезок ничего нет ни в одном прочитанном приложении. Не прочитаны: Полка, Пруд.',
    )
    expect(phrase({ pond: 'offline' })).toBe('За этот отрезок ничего нет ни в одном прочитанном приложении. Не прочитаны: Пруд.')
  })

  it('не прочитанных нет — прежняя фраза', () => {
    expect(phrase({})).toBe('За этот отрезок ни в одном приложении ничего нет.')
  })

  it('«срез не отдаёт» — не сбой: не назван', () => {
    expect(phrase({ pond: 'none' })).toBe(NOTHING_LIVE)
    expect(phrase({ pond: 'none', shelf: 'limit' })).toMatch(/Не прочитаны: Полка\.$/)
  })

  it('токен не вписан, срез ни разу не видели — не прочитано; с токеном — ещё читается', () => {
    expect(phrase({ pond: 'fresh' }, { noToken: true })).toMatch(/Не прочитаны: Пруд\.$/)
    expect(phrase({ pond: 'fresh' })).toBeNull()
  })

  it('не прочиталось, но прежний срез есть, — не назван', () => {
    expect(phrase({ zeros: 'noAccess' })).toBe(NOTHING_LIVE)
  })

  it('отрезка нет ни в одном срезе — «не известно», а не «ничего нет» (Р-63)', () => {
    const asleep = slice('2026-10-20', [n('k', 0)])
    expect(phrase({}, { seen: asleep })).toBe(NO_SLICE_ANYWHERE)
    expect(phrase({ pond: 'none' }, { seen: asleep })).toBe(NO_SLICE_ANYWHERE)
    expect(phrase({ pond: 'noAccess', shelf: 'broken' }, { seen: asleep })).toBe('Не известно: среза нет ни у кого. Не прочитаны: Полка, Пруд.')
  })

  it('пустой и спящий — «ничего нет»: хоть один срез с отрезком есть (Р-63)', () => {
    const latest = new Map([['zeros', slice(TODAY, [n('k', 0)])], ['pond', slice('2026-10-20', [n('k', 3)])]])
    const division = divide([zeros, pond], latest, screenPeriod('thisWeek', TODAY))
    expect(ids(division)).toMatchObject({ empty: ['zeros'], asleep: ['pond'] })
    expect(nothingLiveText(division, [])).toBe(NOTHING_LIVE)
  })

  it('никого не видели или живое есть — ни слова', () => {
    expect(phrase({ zeros: 'noAccess', pond: 'noAccess' }, { seen: null })).toBe('')
    expect(phrase({ pond: 'noAccess' }, { seen: slice(TODAY, [n('k', 1)]) })).toBe('')
  })
})
