import { describe, expect, it } from 'vitest'
import { buildSummary, type Summary } from '../shared/core/summary.ts'
import { shelfSummary, type Session } from '../shared/testing/shelf.ts'
import { CHOICES, DEFAULT_CHOICE, findPeriod, freshness, screenPeriod, type Choice } from './periods.ts'

/** Выдуманный срез «Полки» ядра (Р-01): по сеансу чтения в каждой неделе. */
const SESSIONS: Session[] = [
  { id: 's1', updatedAt: '2026-09-10T08:00:00.000Z', date: '2026-09-09', bookId: 'b', minutes: 90 },
  { id: 's2', updatedAt: '2026-09-17T08:00:00.000Z', date: '2026-09-16', bookId: 'b', minutes: 40 },
  { id: 's3', updatedAt: '2026-09-23T08:00:00.000Z', date: '2026-09-22', bookId: 'b', minutes: 25 },
]

function summaryOn(day: string) {
  const data = { sessions: SESSIONS.filter((session) => session.date <= day), books: [] }
  return buildSummary(shelfSummary(data, day), data, day)
}

describe('отрезок экрана (Р-04)', () => {
  it('по умолчанию — идущая неделя; четыре отрезка от сегодня', () => {
    expect(DEFAULT_CHOICE).toBe('thisWeek')
    expect(CHOICES.map((item) => item.id)).toEqual(['thisWeek', 'lastWeek', 'lastMonth', 'thisMonth'])
    // 24.09.2026 — четверг.
    const today = '2026-09-24'
    expect(screenPeriod('thisWeek', today)).toEqual({ grain: 'week', from: '2026-09-21', to: '2026-09-27', today })
    expect(screenPeriod('lastWeek', today)).toEqual({ grain: 'week', from: '2026-09-14', to: '2026-09-20', today })
    expect(screenPeriod('lastMonth', today)).toEqual({ grain: 'month', from: '2026-08-01', to: '2026-08-31', today })
    expect(screenPeriod('thisMonth', today)).toEqual({ grain: 'month', from: '2026-09-01', to: '2026-09-30', today })
  })
})

describe('досчитан ли отрезок — строка под свежестью (Р-39)', () => {
  /** Строка отрезка у среза, посчитанного в `day`, на экране дня `today`. */
  function goingOf(day: string, choice: Choice, today: string, summary: Summary = summaryOn(day)): string {
    const view = findPeriod(summary, screenPeriod(choice, today))
    if (!view.found) throw new Error(view.text)
    return view.going
  }

  /** Срез, у чьего отрезка на месте `index` (как в `CHOICES`) данные кончаются днём `through`. */
  function withThrough(day: string, index: number, through: string): Summary {
    const summary = summaryOn(day)
    return { ...summary, periods: summary.periods.map((period, at) => (at === index ? { ...period, through } : period)) }
  }

  /** У прошлого месяца данные кончаются днём `through` — не догружены. */
  const lastMonthThrough = (day: string, through: string) => withThrough(day, 2, through)

  const WEEK_UNFINISHED = 'Неделя закончилась 20.12, а посчитана не до конца — открой приложение с сетью'
  const MONTH_UNFINISHED = 'Месяц закончился 30.11, а посчитан не до конца — открой приложение с сетью'

  // 21.12.2026 — понедельник, 16.12.2026 — среда прошлой недели.
  it('срез среды, экран понедельника — неделя закончилась, а не «идёт»; день расчёта не повторяется (Р-46)', () => {
    expect(goingOf('2026-12-16', 'lastWeek', '2026-12-21')).toBe(WEEK_UNFINISHED)
  })

  it('срез воскресенья — тоже: вечер последнего дня в него не вошёл', () => {
    expect(goingOf('2026-12-20', 'lastWeek', '2026-12-21')).toBe(WEEK_UNFINISHED)
  })

  it('числа верны по день раньше расчёта — этот день назван (Р-46)', () => {
    // Идущие неделя и месяц среза — места 1 и 3.
    expect(goingOf('2026-12-16', 'lastWeek', '2026-12-21', withThrough('2026-12-16', 1, '2026-12-14'))).toBe(
      'Неделя закончилась 20.12, а посчитана только по 14.12 — открой приложение с сетью',
    )
    expect(goingOf('2026-11-20', 'lastMonth', '2026-12-01', withThrough('2026-11-20', 3, '2026-11-18'))).toBe(
      'Месяц закончился 30.11, а посчитан только по 18.11 — открой приложение с сетью',
    )
  })

  it('срез понедельника — досчитана, строки нет', () => {
    expect(goingOf('2026-12-21', 'lastWeek', '2026-12-21')).toBe('')
  })

  it('месяц — «закончился»; срез последнего дня — тоже, срез 1-го — строки нет', () => {
    expect(goingOf('2026-11-20', 'lastMonth', '2026-12-01')).toBe(MONTH_UNFINISHED)
    expect(goingOf('2026-11-30', 'lastMonth', '2026-12-01')).toBe(MONTH_UNFINISHED)
    expect(goingOf('2026-12-01', 'lastMonth', '2026-12-01')).toBe('')
  })

  it('срез поздний, а данные короче отрезка — «данные только по», без совета открыть', () => {
    const late = lastMonthThrough('2026-12-16', '2026-11-15')
    expect(goingOf('2026-12-16', 'lastMonth', '2026-12-21', late)).toBe('Месяц закончился 30.11, а данные только по 15.11')
    const week = withThrough('2026-12-21', 0, '2026-12-17')
    expect(goingOf('2026-12-21', 'lastWeek', '2026-12-21', week)).toBe('Неделя закончилась 20.12, а данные только по 17.12')
  })

  it('срез поздний, данные ровно по последний день — строки нет', () => {
    const full = lastMonthThrough('2026-12-16', '2026-11-30')
    expect(goingOf('2026-12-16', 'lastMonth', '2026-12-21', full)).toBe('')
  })

  it('неделя идёт, срез позавчерашний — «идёт, по», и в её последний день', () => {
    expect(goingOf('2026-12-16', 'thisWeek', '2026-12-18')).toBe('идёт, по 16.12')
    expect(goingOf('2026-12-18', 'thisWeek', '2026-12-20')).toBe('идёт, по 18.12')
  })
})

describe('отрезок среза — по концам, не по месту (Р-04)', () => {
  it('срез посчитан сегодня — отрезки совпадают', () => {
    const view = findPeriod(summaryOn('2026-09-24'), screenPeriod('thisWeek', '2026-09-24'))
    expect(view.found).toBe(true)
    if (!view.found) return
    expect(view.going).toBe('идёт, по 24.09')
    expect(view.period.metrics).toEqual([expect.objectContaining({ key: 'reading', value: { n: 25, unit: 'minutes' } })])
  })

  it('срез прошлой недели: его «идущая» — наша «прошлая», и она не подставляется в идущую', () => {
    const old = summaryOn('2026-09-17')
    const last = findPeriod(old, screenPeriod('lastWeek', '2026-09-24'))
    expect(last.found).toBe(true)
    if (last.found) expect(last.period.metrics).toEqual([expect.objectContaining({ value: { n: 40, unit: 'minutes' } })])

    const current = findPeriod(old, screenPeriod('thisWeek', '2026-09-24'))
    expect(current).toEqual({ found: false, text: 'не известно: срез посчитан 17.09, этой недели в нём нет' })
  })

  it('закончившийся отрезок — без «идёт» и без «окончательно» (Я-21)', () => {
    const view = findPeriod(summaryOn('2026-09-24'), screenPeriod('lastWeek', '2026-09-24'))
    expect(view.found && view.going).toBe('')
  })

  it('месяца нет — «этого месяца»', () => {
    const view = findPeriod(summaryOn('2026-07-15'), screenPeriod('thisMonth', '2026-09-24'))
    expect(view).toEqual({ found: false, text: 'не известно: срез посчитан 15.07, этого месяца в нём нет' })
  })

  it('месяц с тем же началом, но другим концом — не наш (Я-12)', () => {
    const summary = summaryOn('2026-09-24')
    const odd = { ...summary, periods: summary.periods.map((p) => (p.grain === 'month' && p.from === '2026-09-01' ? { ...p, to: '2026-09-24' } : p)) }
    expect(findPeriod(odd, screenPeriod('thisMonth', '2026-09-24')).found).toBe(false)
  })
})

describe('свежесть', () => {
  it('посчитано и по записям по', () => {
    expect(freshness(summaryOn('2026-09-24'))).toBe('посчитано 24.09 · по записям по 23.09')
  })

  it('записей нет — так и сказано', () => {
    expect(freshness(buildSummary(shelfSummary({ sessions: [], books: [] }, '2026-09-24'), {}, '2026-09-24'))).toBe(
      'посчитано 24.09 · записей нет',
    )
  })
})
