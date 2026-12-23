import { describe, expect, it } from 'vitest'
import { buildSummary, type Metric, type NameList, type Summary } from '../shared/core/summary.ts'
import { shelfSummary, type Session } from '../shared/testing/shelf.ts'
import { appBlock, REST_FROM, SERIES_KEY_PARTS, splitRows } from './block.ts'
import { CHOICES, screenPeriod, type Choice } from './periods.ts'
import { formatMoney } from './values.ts'

/** Выдуманный срез «Полки» ядра (Р-01). 24.09.2026 — четверг. */
const DAY = '2026-09-24'
const SESSIONS: Session[] = [
  { id: 's1', updatedAt: '2026-09-17T08:00:00.000Z', date: '2026-09-16', bookId: 'b', minutes: 40 },
  { id: 's2', updatedAt: '2026-09-23T08:00:00.000Z', date: '2026-09-22', bookId: 'b', minutes: 25 },
]
const DATA = { sessions: SESSIONS, books: [] }
const SUMMARY = buildSummary(shelfSummary(DATA, DAY), DATA, DAY)

describe('блок приложения — одна сборка на «Сводку» и бота (Р-26)', () => {
  it('строки хозяина со значением словами и основанием; идущий отрезок — «идёт, по»', () => {
    const block = appBlock(SUMMARY, screenPeriod('thisWeek', DAY))
    expect(block.freshness).toBe('посчитано 24.09 · по записям по 23.09')
    expect(block.body).toEqual({
      kind: 'rows',
      going: 'идёт, по 24.09',
      rows: [
        {
          key: 'reading',
          label: expect.any(String),
          value: { text: '25 мин', muted: false },
          past: 'за всю прошлую — 40 мин',
          state: 'live',
          basis: expect.any(String),
          bar: null,
        },
      ],
    })
  })

  it('закончившийся отрезок — без «идёт» (Я-21)', () => {
    const block = appBlock(SUMMARY, screenPeriod('lastWeek', DAY))
    expect(block.body.kind === 'rows' && block.body.going).toBe('')
  })

  it('отрезка нет в срезе — одна строка', () => {
    const block = appBlock(SUMMARY, screenPeriod('thisWeek', '2026-10-05'))
    expect(block.body).toEqual({ kind: 'missing', text: 'не известно: срез посчитан 24.09, этой недели в нём нет' })
  })

  it('отрезок «не известно» целиком — словами хозяина', () => {
    const odd: Summary = {
      ...SUMMARY,
      periods: SUMMARY.periods.map((period) =>
        period.grain === 'month' ? { ...period, metrics: { unknown: 'not-provided', text: 'месяцы не считаются' } } : period,
      ),
    }
    expect(appBlock(odd, screenPeriod('thisMonth', DAY)).body).toEqual({
      kind: 'unknown',
      going: 'идёт, по 24.09',
      text: 'не известно — месяцы не считаются',
    })
  })
})

describe('полосы у строк серии (Р-35)', () => {
  /** Срез «Полки» с выдуманными строками прошлой недели в форме ключей «Делу Время» (Р-01). */
  function withRows(metrics: Metric[]): Summary {
    return { ...SUMMARY, periods: SUMMARY.periods.map((period) => ({ ...period, metrics })) }
  }
  const minutes = (key: string, n: number): Metric => ({ key, label: key, value: { n, unit: 'minutes' }, basis: 'по записям' })
  const count = (key: string, n: number): Metric => ({ key, label: key, value: { n, unit: 'count' }, basis: 'по плану' })
  const unknown = (key: string): Metric => ({ key, label: key, value: { unknown: 'no-data', text: 'записей нет' }, basis: 'нет записей' })
  const rows = (metrics: Metric[]) => {
    const body = appBlock(withRows(metrics), screenPeriod('lastWeek', DAY)).body
    return body.kind === 'rows' ? body.rows : []
  }
  const bars = (metrics: Metric[]) => rows(metrics).map((row) => row.bar)

  it('наибольшая — во всю длину, остальные — в том же масштабе; порядок, числа и основания хозяина', () => {
    const result = rows([minutes('time.group.beta', 30), minutes('time.group.alpha', 120), minutes('time.group.gamma', 60)])
    expect(result.map((row) => row.key)).toEqual(['time.group.beta', 'time.group.alpha', 'time.group.gamma'])
    expect(result.map((row) => row.bar)).toEqual([0.25, 1, 0.5])
    expect(result.map((row) => row.value.text)).toEqual(['30 мин', '2 ч', '1 ч'])
    expect(result.map((row) => row.basis)).toEqual(['по записям', 'по записям', 'по записям'])
  })

  it('«Всего», «Без группы» и строки плана — без полос; строки групп между ними — одна серия', () => {
    const result = bars([
      minutes('time.total', 600),
      minutes('time.group.alpha', 200),
      minutes('time.ungrouped', 300),
      minutes('time.group.beta', 100),
      count('plan.planned', 8),
      count('plan.done', 4),
      count('plan.late', 1),
    ])
    expect(SERIES_KEY_PARTS).toBe(3)
    expect(result).toEqual([null, 1, null, 0.5, null, null, null])
  })

  it('у каждой серии свой масштаб: `time.background.*` — отдельно от групп', () => {
    expect(
      bars([minutes('time.group.alpha', 40), minutes('time.group.beta', 20), minutes('time.background.music', 10), minutes('time.background.radio', 5)]),
    ).toEqual([1, 0.5, 1, 0.5])
  })

  it('одна строка с таким ключом — не серия', () => {
    expect(bars([minutes('time.group.alpha', 40), minutes('time.background.music', 10), minutes('time.total', 50)])).toEqual([null, null, null])
  })

  it('разные единицы под одним началом — не серия', () => {
    expect(bars([minutes('pond.walk.morning', 90), count('pond.walk.evening', 3)])).toEqual([null, null])
  })

  it('ноль — без полосы, строка на месте; «не известно» — без полосы и не в масштабе', () => {
    const result = rows([minutes('time.group.alpha', 0), unknown('time.group.beta'), minutes('time.group.gamma', 50), minutes('time.group.delta', 25)])
    expect(result.map((row) => row.key)).toEqual(['time.group.alpha', 'time.group.beta', 'time.group.gamma', 'time.group.delta'])
    expect(result.map((row) => row.bar)).toEqual([null, null, 1, 0.5])
    expect(result[1]?.value.text).toBe('не известно — записей нет')
  })

  it('в серии все нули и «не известно» — полос нет', () => {
    expect(bars([minutes('time.group.alpha', 0), unknown('time.group.beta'), minutes('time.group.gamma', 0)])).toEqual([null, null, null])
  })

  it('точка в названии группы серию не рвёт: полоса у каждой, самая длинная — у самой большой (Р-43)', () => {
    expect(bars([minutes('time.group.работа', 600), minutes('time.group.т.е.х.', 1200), minutes('time.group.отдых', 300)])).toEqual([0.5, 1, 0.25])
  })

  it('две группы с точкой и общим началом названия — в одной серии с остальными (Р-43)', () => {
    expect(
      bars([minutes('time.group.проект 2.0', 100), minutes('time.group.работа', 400), minutes('time.group.проект 2.1', 200), minutes('time.total', 700)]),
    ).toEqual([0.25, 1, 0.5, null])
  })
})

describe('полосы у денежных строк серии (Р-38)', () => {
  /** Выдуманное приложение «Тачка»: машина без пробега, траты по видам (Р-01). */
  function withRows(metrics: Metric[]): Summary {
    return { ...SUMMARY, periods: SUMMARY.periods.map((period) => ({ ...period, metrics })) }
  }
  const money = (key: string, amount: number, currency = 'RUB'): Metric => ({
    key,
    label: key,
    value: { money: amount, currency },
    basis: 'по чекам',
  })
  const count = (key: string, n: number): Metric => ({ key, label: key, value: { n, unit: 'count' }, basis: 'по чекам' })
  const unknown = (key: string): Metric => ({ key, label: key, value: { unknown: 'no-data', text: 'чеков нет' }, basis: 'нет чеков' })
  const rows = (metrics: Metric[]) => {
    const body = appBlock(withRows(metrics), screenPeriod('lastWeek', DAY)).body
    return body.kind === 'rows' ? body.rows : []
  }
  const bars = (metrics: Metric[]) => rows(metrics).map((row) => row.bar)

  it('траты одной валюты по видам — серия: наибольшая во всю длину; общая трата из двух частей — без полосы', () => {
    const result = rows([
      money('cart.spend', 1_000_000),
      money('cart.spend.fuel', 200_000),
      money('cart.spend.repair', 800_000),
      money('cart.spend.wash', 0),
    ])
    expect(result.map((row) => row.bar)).toEqual([null, 0.25, 1, null])
    expect(result.map((row) => row.value.text)).toEqual([1_000_000, 200_000, 800_000, 0].map((amount) => formatMoney(amount, 'RUB')))
  })

  it('разные валюты под одним началом — не серия', () => {
    expect(bars([money('cart.spend.fuel', 200_000, 'RUB'), money('cart.spend.repair', 50_000, 'EUR')])).toEqual([null, null])
  })

  it('деньги вместе с числом под одним началом — не серия', () => {
    expect(bars([money('cart.spend.fuel', 200_000), count('cart.spend.count', 3)])).toEqual([null, null])
  })

  it('«не известно» — без полосы и не в масштабе', () => {
    expect(bars([money('cart.spend.fuel', 100_000), unknown('cart.spend.repair'), money('cart.spend.fine', 400_000)])).toEqual([0.25, null, 1])
  })

  it('у каждой машины свой масштаб — траты разных машин не сравниваются', () => {
    expect(
      bars([money('cart.one.fuel', 100_000), money('cart.one.wash', 50_000), money('cart.two.fuel', 900_000), money('cart.two.wash', 300_000)]),
    ).toEqual([1, 0.5, 1, 1 / 3])
  })

  it('числовые серии — как раньше, рядом с денежными', () => {
    expect(bars([count('cart.fix.oil', 2), count('cart.fix.tyre', 4), money('cart.pay.fuel', 30_000), money('cart.pay.wash', 60_000)])).toEqual([
      0.5, 1, 0.5, 1,
    ])
  })

  /** Строки одной выдуманной машины: итог, виды трат, пробег, цена километра, штрафы. */
  const car = (id: string, fuel: number, wash: number, km: Metric['value'], fines: number): Metric[] => [
    money(`car.${id}.spend`, fuel + wash),
    money(`car.${id}.spend.fuel`, fuel),
    money(`car.${id}.spend.wash`, wash),
    { key: `car.${id}.km`, label: 'Пробег', value: km, basis: 'по одометру' },
    money(`car.${id}.kmCost`, 900),
    count(`car.${id}.fine.count`, fines),
  ]

  it('под началом вперемешку единицы — начало длиннее: у двух машин полосы только у видов трат, масштаб у каждой свой (Р-43)', () => {
    expect(bars([...car('one', 100_000, 50_000, { n: 300, unit: 'km' }, 2), ...car('two', 200_000, 800_000, { n: 900, unit: 'km' }, 1)])).toEqual([
      ...[null, 1, 0.5, null, null, null],
      ...[null, 0.25, 1, null, null, null],
    ])
  })

  it('ноль штрафов и неизвестный пробег итог в серию не пускают: единица нуля — тоже единица (Р-43)', () => {
    expect(bars(car('one', 100_000, 50_000, { unknown: 'no-data', text: 'записей нет' }, 0))).toEqual([null, 1, 0.5, null, null, null])
  })
})

/** Число, деньги, вердикт и «не известно» — выдуманные строки для Р-45 (Р-01). */
const n = (key: string, amount: number): Metric => ({ key, label: key, value: { n: amount, unit: 'count' }, basis: 'по записям' })
const rub = (key: string, money: number): Metric => ({ key, label: key, value: { money, currency: 'RUB' }, basis: 'по чекам' })
const verdict = (key: string, word: 'met' | 'failed' | 'open'): Metric => ({ key, label: key, value: { verdict: word }, basis: 'по норме' })
const none = (key: string): Metric => ({ key, label: key, value: { unknown: 'no-data', text: 'записей нет' }, basis: 'нет записей' })

describe('рядом с идущим отрезком — прошлый (Р-45)', () => {
  type Metrics = Summary['periods'][number]['metrics']
  /** Срез, у которого идущие отрезки — `now`, а прошлые — `before`. */
  function slice(now: Metrics, before: Metrics): Summary {
    return { ...SUMMARY, periods: SUMMARY.periods.map((period) => ({ ...period, metrics: period.to >= DAY ? now : before })) }
  }
  const rows = (summary: Summary, choice: Choice = 'thisWeek') => {
    const { body } = appBlock(summary, screenPeriod(choice, DAY))
    return body.kind === 'rows' ? body.rows : []
  }
  const pasts = (summary: Summary, choice?: Choice) => rows(summary, choice).map((row) => row.past)

  it('та же строка по ключу, словами своего отрезка; порядок в прошлом другой — не мешает', () => {
    const summary = slice([n('a', 2), rub('b', 100_00)], [rub('b', 300_00), n('a', 5)])
    expect(pasts(summary)).toEqual(['за всю прошлую — 5', `за всю прошлую — ${formatMoney(300_00, 'RUB')}`])
    expect(pasts(summary, 'thisMonth')).toEqual(['за весь прошлый — 5', `за весь прошлый — ${formatMoney(300_00, 'RUB')}`])
  })

  it('строки в прошлом нет, она «не известно» или вердикт — ничего не пишется', () => {
    expect(pasts(slice([n('a', 2), n('b', 2), n('c', 2)], [none('b'), verdict('c', 'met')]))).toEqual(['', '', ''])
  })

  it('прошлый «не известно» целиком или его нет в срезе — ничего', () => {
    expect(pasts(slice([n('a', 2)], { unknown: 'no-data', text: 'записей нет' }))).toEqual([''])
    const summary = slice([n('a', 2)], [n('a', 5)])
    expect(pasts({ ...summary, periods: summary.periods.filter((period) => period.to >= DAY) })).toEqual([''])
  })

  it('прошлый сам посчитан не до конца — ничего', () => {
    const summary = slice([n('a', 0)], [n('a', 5)])
    const short = summary.periods.map((period) => (period.to >= DAY ? period : { ...period, through: period.from }))
    expect(pasts({ ...summary, periods: short })).toEqual([''])
    expect(rows({ ...summary, periods: short })[0]?.state).toBe('zero')
  })

  it('закончившийся отрезок — прошлого рядом нет', () => {
    const summary = slice([n('a', 2)], [n('a', 5)])
    expect(pasts(summary, 'lastWeek')).toEqual([''])
    expect(pasts(summary, 'lastMonth')).toEqual([''])
  })

  it('сейчас ноль, а в прошлом было — строка не нулевая; было тоже ноль — нулевая', () => {
    const summary = slice([n('a', 0), n('b', 0)], [n('a', 3), n('b', 0)])
    expect(rows(summary).map((row) => [row.value.text, row.past, row.state])).toEqual([
      ['0', 'за всю прошлую — 3', 'live'],
      ['0', 'за всю прошлую — 0', 'zero'],
    ])
  })
})

describe('нулевые и неизвестные строки — свёрнуты (Р-45)', () => {
  const split = (metrics: Metric[]) => {
    const summary: Summary = { ...SUMMARY, periods: SUMMARY.periods.map((period) => ({ ...period, metrics })) }
    const { body } = appBlock(summary, screenPeriod('lastWeek', DAY))
    const { shown, rest } = splitRows(body.kind === 'rows' ? body.rows : [])
    return { shown: shown.map((row) => row.key), title: rest?.title ?? null, rest: rest?.rows.map((row) => row.key) ?? [] }
  }

  it('одна — остаётся на месте', () => {
    expect(REST_FROM).toBe(2)
    expect(split([n('a', 1), n('b', 0), n('c', 2)])).toEqual({ shown: ['a', 'b', 'c'], title: null, rest: [] })
    expect(split([none('a'), n('b', 1)])).toEqual({ shown: ['a', 'b'], title: null, rest: [] })
  })

  it('две и больше — в конце, со счётом; порядок хозяина внутри обеих частей прежний', () => {
    expect(split([n('a', 0), none('b'), n('c', 1), rub('d', 0), n('e', 2), none('f'), n('g', 0)])).toEqual({
      shown: ['c', 'e'],
      title: 'Ещё нулевых: 3 · не известно: 2',
      rest: ['a', 'b', 'd', 'f', 'g'],
    })
  })

  it('только нулевые или только неизвестные — второго счёта нет', () => {
    expect(split([n('a', 0), n('b', 0), n('c', 1)]).title).toBe('Ещё нулевых: 2')
    expect(split([none('a'), none('b'), n('c', 1)]).title).toBe('Ещё не известно: 2')
  })

  it('вердикты не прячутся никогда, и «не ясно» тоже', () => {
    expect(split([verdict('a', 'open'), n('b', 0), verdict('c', 'failed'), none('d'), verdict('e', 'met')]).shown).toEqual(['a', 'c', 'e'])
  })
})

describe('списки названий в блоке (Я-43, Р-31)', () => {
  /** Выдуманные списки выдуманной «Полки» (Р-01): порядок хозяина — не алфавитный. */
  const LISTS: NameList[] = [
    { key: 'shelf.reading', label: 'Читаю', names: ['Яблоко', 'Борода'], link: '/reading', basis: '2 книги со статусом «читаю»' },
    { key: 'shelf.next', label: 'Что почитать', names: [], link: '/next', basis: 'в «прочитать» пусто' },
  ]
  const WITH_LISTS: Summary = { ...SUMMARY, lists: LISTS }

  it('нет раздела — списков нет, блок как прежде', () => {
    expect(SUMMARY.lists).toBeUndefined()
    expect(appBlock(SUMMARY, screenPeriod('thisWeek', DAY)).lists).toEqual([])
  })

  it('на всех отрезках — как есть, в порядке хозяина; пустой список — подпись и основание', () => {
    for (const choice of CHOICES) {
      expect(appBlock(WITH_LISTS, screenPeriod(choice.id, DAY)).lists).toEqual(LISTS)
    }
  })

  it('отрезка нет в срезе — списки на месте', () => {
    const block = appBlock(WITH_LISTS, screenPeriod('thisWeek', '2026-10-05'))
    expect(block.body.kind).toBe('missing')
    expect(block.lists).toEqual(LISTS)
  })

  it('отрезок «не известно» целиком — списки на месте', () => {
    const odd: Summary = {
      ...WITH_LISTS,
      periods: WITH_LISTS.periods.map((period) => ({ ...period, metrics: { unknown: 'not-provided', text: 'не считается' } })),
    }
    const block = appBlock(odd, screenPeriod('lastMonth', DAY))
    expect(block.body.kind).toBe('unknown')
    expect(block.lists).toEqual(LISTS)
  })
})
