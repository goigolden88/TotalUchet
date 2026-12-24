import { describe, expect, it } from 'vitest'
import { seenId, type Seen } from '../app/model.ts'
import { addDays, type DateStr } from '../shared/core/dates.ts'
import { buildSummary, summaryPeriods, type Metric, type PeriodSummary, type Unknown, type Value } from '../shared/core/summary.ts'
import { firstPastHref, grainFrom, HOLE, PAST_LENGTH, pastHref, pastView, ROW_ABSENT, type PastView } from './past.ts'

/** Выдуманный «Пруд» (Р-01). 24.12.2026 — четверг, неделя — 21–27 декабря. */
const TODAY = '2026-12-24'
const KEY = 'pond.visits'

const count = (n: number): Value => ({ n, unit: 'count' })
const metric = (value: Value, key = KEY): Metric => ({ key, label: 'Выходы к пруду', value, basis: 'по записям прогулок' })

/** Что в отрезке: значение строки, `null` — строки нет, `Unknown` под `whole` — «не известно» целиком. */
type Said = Value | null | { whole: Unknown }

/** Срез дня `day`: по местам — прошлая и идущая неделя, прошлый и идущий месяц. */
function slice(day: DateStr, said: readonly [Said, Said, Said?, Said?], over: Partial<PeriodSummary>[] = [], key = KEY): Seen {
  const periods = summaryPeriods(day).map((period, index) => {
    const one = said[index] ?? count(100)
    const metrics = one !== null && 'whole' in one ? one.whole : said[index] === null ? [metric(count(9), 'pond.other')] : [metric(one as Value, key)]
    return { ...period, through: period.to >= day ? day : null, metrics, ...over[index] }
  })
  const summary = buildSummary({ periods, attention: [] }, {}, day)
  return { id: seenId('pond', day), updatedAt: `${day}T08:00:00.000Z`, app: 'pond', computedOn: day, readAt: `${day}T08:00:00.000Z`, sha: day, summary }
}

function weeks(seen: readonly Seen[], key = KEY): PastView['rows'] {
  const view = pastView(seen, key, 'week', TODAY)
  if (!view) throw new Error('ряда нет')
  return view.rows
}

describe('«Как было» — откуда число (Р-51)', () => {
  it('две недели одного среза: идущая первой с «идёт, по», прошлая досчитана', () => {
    const view = pastView([slice(TODAY, [count(4), count(2)])], KEY, 'week', TODAY)
    expect(view).toEqual({
      label: 'Выходы к пруду',
      rows: [
        { from: '2026-12-21', href: '/period?grain=week&from=2026-12-21', dates: '21–27 декабря 2026', value: { text: '2', muted: false }, note: 'идёт, по 24.12', basis: 'по записям прогулок', bar: 0.5 },
        { from: '2026-12-14', href: '/period?grain=week&from=2026-12-14', dates: '14–20 декабря 2026', value: { text: '4', muted: false }, note: '', basis: 'по записям прогулок', bar: 1 },
      ],
    })
  })

  it('неделя в двух срезах — берётся поздний, в каком бы порядке ни лежал архив', () => {
    const early = slice('2026-12-18', [count(1), count(3)])
    const late = slice('2026-12-22', [count(7), count(1)])
    for (const seen of [[early, late], [late, early]]) {
      const rows = weeks(seen)
      expect(rows.map((row) => row.value.text)).toEqual(['1', '7', '1'])
      expect(rows[1]).toMatchObject({ from: '2026-12-14', note: '' })
    }
  })

  it('неделю видел только срез, посчитанный до её конца, — «посчитано только по», без совета открыть', () => {
    const rows = weeks([slice('2026-12-18', [count(1), count(3)]), slice(TODAY, [count(4), count(2)], [{ from: '2026-12-07', to: '2026-12-13' }])])
    expect(rows[1]).toMatchObject({ from: '2026-12-14', value: { text: '3' }, note: 'посчитано только по 18.12' })
  })

  it('посчитан позже, а данные короче — «данные только по» (Р-39)', () => {
    const rows = weeks([slice(TODAY, [count(4), count(2)], [{ through: '2026-12-17' }])])
    expect(rows[1]?.note).toBe('данные только по 17.12')
  })
})

describe('«Как было» — чего нет', () => {
  it('одна неделя без среза — названа своими датами', () => {
    // Срез 02.12 — недели 23.11 и 30.11; 24.12 — 14.12 и 21.12: дыра — 07.12.
    const rows = weeks([slice('2026-12-02', [count(5), count(6)]), slice(TODAY, [count(4), count(2)])])
    expect(rows.map((row) => row.from)).toEqual(['2026-12-21', '2026-12-14', '2026-12-07', '2026-11-30', '2026-11-23'])
    expect(rows[2]).toEqual({ from: '2026-12-07', href: '/period?grain=week&from=2026-12-07', dates: '7–13 декабря 2026', value: { text: HOLE.week.one, muted: true }, note: '', basis: '', bar: null })
  })

  it('несколько подряд — одной строкой «с… по…»', () => {
    const rows = weeks([slice('2026-11-18', [count(5), count(6)]), slice(TODAY, [count(4), count(2)])])
    expect(rows).toHaveLength(5)
    expect(rows[2]).toMatchObject({ dates: 'с 23.11.2026 по 13.12.2026', value: { text: HOLE.week.many, muted: true } })
  })

  it('на «Экран периода» ведёт строка одного отрезка, и дыра из одного; из нескольких — нет (Р-54)', () => {
    const many = weeks([slice('2026-11-18', [count(5), count(6)]), slice(TODAY, [count(4), count(2)])])
    expect(many.map((row) => row.href?.split('from=')[1] ?? null)).toEqual(['2026-12-21', '2026-12-14', null, '2026-11-16', '2026-11-09'])
    const months = pastView([slice(TODAY, [count(1), count(1), count(6), count(3)])], KEY, 'month', TODAY)?.rows ?? []
    expect(months.map((row) => row.href)).toEqual(['/period?grain=month&from=2026-12-01', '/period?grain=month&from=2026-11-01'])
  })

  it('ряд для экрана, открытого не с ряда: первая строка первого приложения, у которого она есть (Р-54)', () => {
    const app = (id: string, order: number) => ({ id, updatedAt: '', name: id, dataRepo: '', site: '', order })
    const silent = slice(TODAY, [{ whole: { unknown: 'no-data', text: 'нет' } }, { whole: { unknown: 'no-data', text: 'нет' } }, { whole: { unknown: 'no-data', text: 'нет' } }, { whole: { unknown: 'no-data', text: 'нет' } }])
    const apps = [app('empty', 1), app('silent', 2), app('pond', 3)]
    const archive = new Map([['silent', [silent]], ['pond', [slice(TODAY, [count(4), count(2)])]]])
    expect(firstPastHref(apps, archive, 'month')).toBe(pastHref('pond', 'month', KEY))
    expect(firstPastHref(apps, new Map(), 'week')).toBeNull()
  })

  it('срезов давно нет — дыра начинается с идущей недели', () => {
    const rows = weeks([slice('2026-12-09', [count(5), count(6)])])
    expect(rows[0]).toMatchObject({ dates: 'с 14.12.2026 по 27.12.2026', value: { text: HOLE.week.many } })
    expect(rows).toHaveLength(3)
  })

  it('строки нет в самом позднем срезе недели — «этой строки в срезе нет», а не ноль и не прежнее число', () => {
    const rows = weeks([slice('2026-12-18', [count(1), count(3)]), slice(TODAY, [null, count(2)])])
    expect(rows[1]).toEqual({ from: '2026-12-14', href: '/period?grain=week&from=2026-12-14', dates: '14–20 декабря 2026', value: { text: ROW_ABSENT, muted: true }, note: '', basis: '', bar: null })
  })

  it('отрезок «не известно» целиком — словами хозяина', () => {
    const rows = weeks([slice(TODAY, [{ whole: { unknown: 'no-data', text: 'прогулок не было' } }, count(2)])])
    expect(rows[1]).toMatchObject({ value: { text: 'не известно — прогулок не было', muted: true }, basis: '', bar: null })
  })

  it('ряд кончается на самом раннем отрезке архива и не длиннее положенного', () => {
    expect(weeks([slice(TODAY, [count(4), count(2)])])).toHaveLength(2)
    const long = Array.from({ length: 20 }, (_, back) => slice(addDays(TODAY, -7 * back), [count(1), count(2)]))
    expect(weeks(long)).toHaveLength(PAST_LENGTH.week)
  })

  it('архив старше ряда — дыра до его конца, а не пустота', () => {
    const rows = weeks([slice('2026-08-05', [count(5), count(6)])])
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ dates: 'с 28.09.2026 по 27.12.2026', value: { text: HOLE.week.many } })
  })

  it('строки нет ни в одном срезе или архив пуст — ряда нет', () => {
    expect(pastView([slice(TODAY, [count(4), count(2)])], 'pond.gone', 'week', TODAY)).toBeNull()
    expect(pastView([], KEY, 'week', TODAY)).toBeNull()
  })
})

describe('«Как было» — полосы', () => {
  const bars = (last: Value, current: Value) => weeks([slice(TODAY, [last, current])]).map((row) => row.bar)

  it('разные единицы или валюты в ряду — полос нет', () => {
    expect(bars(count(4), { n: 2, unit: 'minutes' })).toEqual([null, null])
    expect(bars({ money: 400, currency: 'RUB' }, { money: 200, currency: 'EUR' })).toEqual([null, null])
    expect(bars({ money: 400, currency: 'RUB' }, { money: 200, currency: 'RUB' })).toEqual([0.5, 1])
  })

  it('ноль, вердикт и «не известно» — без полосы; число одно — сравнивать не с чем', () => {
    expect(bars(count(4), count(0))).toEqual([null, 1])
    expect(bars(count(0), count(0))).toEqual([null, null])
    expect(bars({ verdict: 'met' }, { verdict: 'open' })).toEqual([null, null])
    expect(bars(count(4), { unknown: 'no-data', text: 'записей нет' })).toEqual([null, null])
  })
})

describe('«Как было» — месяцы и ключи', () => {
  it('месяцы: свежие сверху, дыра своими словами', () => {
    const seen = [slice('2026-09-10', [count(1), count(1), count(8), count(9)]), slice(TODAY, [count(1), count(1), count(6), count(3)])]
    const rows = pastView(seen, KEY, 'month', TODAY)?.rows ?? []
    expect(rows.map((row) => [row.from, row.value.text, row.note])).toEqual([
      ['2026-12-01', '3', 'идёт, по 24.12'],
      ['2026-11-01', '6', ''],
      ['2026-10-01', HOLE.month.one, ''],
      ['2026-09-01', '9', 'посчитано только по 10.09'],
      ['2026-08-01', '8', ''],
    ])
  })

  it('ключ с точками, пробелами, косой чертой и русскими словами — находится и переживает адрес', () => {
    const key = 'pond.group.пруд 2.0 / утро & вечер'
    expect(weeks([slice(TODAY, [count(4), count(2)], [], key)], key).map((row) => row.value.text)).toEqual(['2', '4'])
    const params = new URLSearchParams(pastHref('app-1', 'month', key).split('?')[1])
    expect([params.get('app'), params.get('grain'), params.get('key')]).toEqual(['app-1', 'month', key])
  })

  it('незнакомое зерно в адресе — недели', () => {
    expect([grainFrom('month'), grainFrom('год'), grainFrom(null)]).toEqual(['month', 'week', 'week'])
  })
})
