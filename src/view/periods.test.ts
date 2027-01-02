import { describe, expect, it } from 'vitest'
import { buildSummary, type Summary } from '../shared/core/summary.ts'
import { shelfSummary, type Session } from '../shared/testing/shelf.ts'
import {
  CHOICES,
  findPeriod,
  freshness,
  isOld,
  neighbours,
  oldBookmark,
  periodFrom,
  periodHref,
  periodName,
  periodTitle,
  screenPeriod,
  type Choice,
  type ScreenPeriod,
} from './periods.ts'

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
  it('четыре отрезка от сегодня', () => {
    expect(CHOICES.map((item) => item.id)).toEqual(['thisWeek', 'lastWeek', 'lastMonth', 'thisMonth'])
    // 24.09.2026 — четверг.
    const today = '2026-09-24'
    expect(screenPeriod('thisWeek', today)).toEqual({ grain: 'week', from: '2026-09-21', to: '2026-09-27', today })
    expect(screenPeriod('lastWeek', today)).toEqual({ grain: 'week', from: '2026-09-14', to: '2026-09-20', today })
    expect(screenPeriod('lastMonth', today)).toEqual({ grain: 'month', from: '2026-08-01', to: '2026-08-31', today })
    expect(screenPeriod('thisMonth', today)).toEqual({ grain: 'month', from: '2026-09-01', to: '2026-09-30', today })
  })

  it('старая закладка на отрезок — адрес «Экрана периода»; незнакомое и пустое — нет (Р-55)', () => {
    // 2.01.2027 — суббота: прошлая неделя и прошлый месяц — в прошлом году.
    const today = '2027-01-02'
    expect(oldBookmark('thisWeek', today)).toBe('/period?grain=week&from=2026-12-28')
    expect(oldBookmark('lastWeek', today)).toBe('/period?grain=week&from=2026-12-21')
    expect(oldBookmark('thisMonth', today)).toBe('/period?grain=month&from=2027-01-01')
    expect(oldBookmark('lastMonth', today)).toBe('/period?grain=month&from=2026-12-01')
    for (const value of ['nextYear', '', null]) expect(oldBookmark(value, today)).toBeNull()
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

describe('«Экран периода»: адрес, соседи, заголовок (Р-54)', () => {
  // 24.12.2026 — четверг, неделя — 21–27 декабря.
  const TODAY = '2026-12-24'
  const week = (from: string | null, today = TODAY) => periodFrom('week', from, today)
  const month = (from: string | null, today = TODAY) => periodFrom('month', from, today)

  it('любой день отрезка приводится к его началу', () => {
    expect(week('2026-12-07')).toEqual({ grain: 'week', from: '2026-12-07', to: '2026-12-13', today: TODAY })
    expect(week('2026-12-09')).toEqual(week('2026-12-07'))
    expect(month('2026-10-31')).toEqual({ grain: 'month', from: '2026-10-01', to: '2026-10-31', today: TODAY })
    // Воскресенье и год через неделю.
    expect(week('2026-01-04')).toMatchObject({ from: '2025-12-29', to: '2026-01-04' })
    expect(week('2025-12-31')).toEqual(week('2026-01-04'))
  })

  it('кривая дата, пусто, чужое зерно и будущее — отрезка нет, и ничего не кидает', () => {
    for (const from of ['2026-02-30', '2026-02', '09.12.2026', '', 'вчера', null, '2026-12-28', '9999-12-31', '0001-01-01', '0999-12-31']) {
      expect([from, week(from)]).toEqual([from, null])
    }
    expect(month('2027-01-01')).toBeNull()
    expect(periodFrom('year', '2026-12-07', TODAY)).toBeNull()
    expect(periodFrom(null, '2026-12-07', TODAY)).toBeNull()
    // Идущие — не будущее, хоть и кончаются позже.
    expect(week('2026-12-27')).toMatchObject({ from: '2026-12-21' })
    expect(month('2026-12-31')).toMatchObject({ from: '2026-12-01' })
  })

  it('адрес переживает разбор', () => {
    const params = new URLSearchParams(periodHref('month', '2026-10-01').split('?')[1])
    expect(periodFrom(params.get('grain'), params.get('from'), TODAY)).toEqual(month('2026-10-01'))
  })

  it('соседи: раньше — до края архива, позже — до идущего', () => {
    const at = (from: string, start: string | null) => {
      const screen = week(from)
      if (!screen) throw new Error(from)
      const { earlier, later } = neighbours(screen, start)
      return [earlier?.from ?? null, later?.from ?? null]
    }
    expect(at('2026-12-07', '2026-11-02')).toEqual(['2026-11-30', '2026-12-14'])
    expect(at('2026-11-02', '2026-11-02')).toEqual([null, '2026-11-09'])
    expect(at('2026-12-21', '2026-11-02')).toEqual(['2026-12-14', null])
    // Раньше края и пустой архив — только позже.
    expect(at('2026-10-05', '2026-11-02')).toEqual([null, '2026-10-12'])
    expect(at('2026-12-07', null)).toEqual([null, '2026-12-14'])
    const october = month('2026-10-01')
    expect(october && neighbours(october, '2026-09-01')).toMatchObject({
      earlier: { from: '2026-09-01', to: '2026-09-30' },
      later: { from: '2026-11-01', to: '2026-11-30' },
    })
  })

  it('заголовок: у недели этого года — без года, через год — с обоими', () => {
    const title = (screen: ScreenPeriod | null) => screen && periodTitle(screen)
    expect(title(week('2026-12-07'))).toBe('Неделя 7–13 декабря')
    expect(title(week('2026-11-30'))).toBe('Неделя 30 ноября – 6 декабря')
    expect(title(week('2026-01-01'))).toBe('Неделя 29 декабря 2025 – 4 января 2026')
    expect(title(week('2025-12-08'))).toBe('Неделя 8–14 декабря 2025')
    expect(title(month('2026-11-05'))).toBe('Ноябрь 2026')
    const november = month('2026-11-05')
    expect(november && periodName(november)).toBe('ноябрь 2026')
  })

  it('старый — всё, кроме четырёх нынешних', () => {
    for (const { id } of CHOICES) expect(isOld(screenPeriod(id, TODAY))).toBe(false)
    const old = [week('2026-12-07'), month('2026-10-01')]
    expect(old.map((screen) => screen && isOld(screen))).toEqual([true, true])
  })
})

describe('слова старого отрезка — без совета (Р-54)', () => {
  const going = (day: string, from: string, over: Partial<Summary['periods'][number]> = {}) => {
    const screen = periodFrom('week', from, '2026-12-24')
    if (!screen) throw new Error(from)
    const summary = summaryOn(day)
    const periods = summary.periods.map((period) => (period.grain === 'week' && period.from === from ? { ...period, ...over } : period))
    const view = findPeriod({ ...summary, periods }, screen)
    if (!view.found) throw new Error(view.text)
    return view.going
  }

  it('не досчитан — «посчитано только по»; данные короче — «данные только по»; досчитан — пусто', () => {
    expect(going('2026-12-10', '2026-12-07')).toBe('посчитано только по 10.12')
    expect(going('2026-12-13', '2026-12-07')).toBe('посчитано только по 13.12')
    expect(going('2026-12-10', '2026-12-07', { through: '2026-12-08' })).toBe('посчитано только по 08.12')
    expect(going('2026-12-15', '2026-12-07', { through: '2026-12-11' })).toBe('данные только по 11.12')
    expect(going('2026-12-15', '2026-12-07')).toBe('')
  })

  it('прошлая неделя — ещё нынешняя: слова «Сводки» с советом', () => {
    expect(going('2026-12-16', '2026-12-14')).toBe('Неделя закончилась 20.12, а посчитана не до конца — открой приложение с сетью')
  })
})

describe('свежесть', () => {
  it('посчитано и по записям по', () => {
    expect(freshness(summaryOn('2026-09-24'), '2026-09-24')).toBe('посчитано 24.09 · по записям по 23.09')
  })

  it('записей нет — так и сказано', () => {
    expect(freshness(buildSummary(shelfSummary({ sessions: [], books: [] }, '2026-09-24'), {}, '2026-09-24'), '2026-09-24')).toBe(
      'посчитано 24.09 · записей нет',
    )
  })
  it('прошлого года — с годом; расчёт в январе по декабрьским записям — год только у них (Р-63)', () => {
    expect(freshness(summaryOn('2026-09-24'), '2027-01-02')).toBe('посчитано 24.09.2026 · по записям по 23.09.2026')
    expect(freshness({ ...summaryOn('2026-09-24'), computedOn: '2027-01-02' }, '2027-01-02')).toBe('посчитано 02.01 · по записям по 23.09.2026')
  })

  it('слова отрезка: срез прошлого года, где отрезка нет, и неделя через Новый год (Р-63)', () => {
    const january = (id: 'thisWeek' | 'lastMonth') => screenPeriod(id, '2027-01-02')
    expect(findPeriod(summaryOn('2026-09-24'), january('thisWeek'))).toMatchObject({ text: 'не известно: срез посчитан 24.09.2026, этой недели в нём нет' })
    expect(findPeriod(summaryOn('2026-12-31'), january('thisWeek'))).toMatchObject({ going: 'идёт, по 31.12.2026' })
    expect(findPeriod(summaryOn('2026-12-31'), january('lastMonth'))).toMatchObject({
      going: 'Месяц закончился 31.12.2026, а посчитан не до конца — открой приложение с сетью',
    })
  })
})
