import { describe, expect, it } from 'vitest'
import { addDays } from '../shared/core/dates.ts'
import { botList, listText, parseBotList } from './list.ts'
import { dueToday, LAST_DAYS, lastDayHint, parsePeriod, planToday, QUIET, type LastDay } from './schedule.ts'

/** 07.12.2026 — понедельник; 1-го числа в этой неделе нет. */
const MONDAY = '2026-12-07'
const WEEK = Array.from({ length: 7 }, (_, index) => addDays(MONDAY, index))
const WEDNESDAY = '2026-12-09'

const LIST = (lastDay?: LastDay) => botList([], 'Мой учёт', 'https://example.org/meta/', lastDay)

describe('что слать сегодня (Р-44)', () => {
  it.each([
    ['thursday', 4, 'thisWeek'],
    ['friday', 5, 'thisWeek'],
    ['saturday', 6, 'thisWeek'],
    ['sunday', 0, 'lastWeek'],
  ] as const)('%s — неделя следующим утром, в остальные шесть дней — ничего', (lastDay, sendDay, choice) => {
    expect(WEEK.map((day) => dueToday(lastDay, day))).toEqual(WEEK.map((_, index) => (index === sendDay ? [choice] : [])))
  })

  it('1-е число в день сводки — неделя, за ней месяц', () => {
    // 01.02.2027 — понедельник, 01.08.2027 — воскресенье.
    expect(dueToday('sunday', '2027-02-01')).toEqual(['lastWeek', 'lastMonth'])
    expect(dueToday('saturday', '2027-08-01')).toEqual(['thisWeek', 'lastMonth'])
  })

  it('1-е число не в день сводки — только месяц', () => {
    expect(dueToday('saturday', '2027-02-01')).toEqual(['lastMonth'])
    expect(dueToday('sunday', '2027-08-01')).toEqual(['lastMonth'])
  })

  it('1 января: вчера — прошлый год', () => {
    // 01.01.2027 — пятница.
    expect(dueToday('thursday', '2027-01-01')).toEqual(['thisWeek', 'lastMonth'])
    expect(dueToday('sunday', '2027-01-01')).toEqual(['lastMonth'])
  })

  it('список с выбором — по нему; старый, без выбора, — воскресенье', () => {
    const chosen = parseBotList(listText(LIST('saturday')))
    expect(planToday(chosen, '2026-12-13')).toMatchObject({ kind: 'send', choices: ['thisWeek'] })
    expect(planToday(chosen, MONDAY)).toEqual({ kind: 'quiet', log: QUIET })

    const { lastDay: _, ...before } = LIST()
    const old = parseBotList(JSON.stringify(before))
    expect(planToday(old, MONDAY)).toMatchObject({ kind: 'send', choices: ['lastWeek'] })
    expect(planToday(old, '2026-12-13')).toEqual({ kind: 'quiet', log: QUIET })
  })

  it('сломанный список: в понедельник и 1-го числа — сказать, в среду и 2-го — тишина с причиной (Р-49)', () => {
    const broken = parseBotList('{')
    const problem = { kind: 'problem', problem: 'файл — не JSON' }
    expect(planToday(broken, MONDAY)).toEqual(problem)
    // 01.01.2027 — пятница, 02.01.2027 — суббота.
    expect(planToday(broken, '2027-01-01')).toEqual(problem)
    const quiet = { kind: 'quiet', log: `${QUIET}; список приложений не читается: файл — не JSON` }
    expect(planToday(broken, WEDNESDAY)).toEqual(quiet)
    expect(planToday(broken, '2027-01-02')).toEqual(quiet)
  })

  it('причина в логе — без слов из файла (Я-33, Р-01)', () => {
    const bad = parseBotList(JSON.stringify({ ...LIST(), apps: [{ id: 'A1', name: 'Полка', dataRepo: 'полка-без-слеша', site: 'https://example.org/', order: 1 }] }))
    expect(planToday(bad, MONDAY)).toMatchObject({ kind: 'problem', problem: expect.stringContaining('полка-без-слеша') })
    expect(planToday(bad, WEDNESDAY)).toEqual({
      kind: 'quiet',
      log: `${QUIET}; список приложений не читается: приложение 1 не проходит проверку «Семьи»`,
    })
  })
})

describe('BOT_PERIOD', () => {
  it('прежние отрезки, новые `thisWeek` и `auto`; пусто — прошлая неделя; чужое — отказ', () => {
    for (const period of ['lastWeek', 'lastMonth', 'thisWeek', 'auto']) expect(parsePeriod(period)).toBe(period)
    expect(parsePeriod(' lastMonth ')).toBe('lastMonth')
    expect(parsePeriod(undefined)).toBe('lastWeek')
    expect(parsePeriod('')).toBe('lastWeek')
    expect(parsePeriod('thisMonth')).toBeNull()
  })
})

describe('подсказка под выбором', () => {
  it('среда 23.12.2026 — ближайшие даты каждого выбора', () => {
    expect(LAST_DAYS.map((item) => lastDayHint(item.id, '2026-12-23'))).toEqual([
      'Придёт в пятницу утром: неделя с 21.12, по четверг 24.12',
      'Придёт в субботу утром: неделя с 21.12, по пятницу 25.12',
      'Придёт в воскресенье утром: неделя с 21.12, по субботу 26.12',
      'Придёт в понедельник утром: вся неделя 21.12–27.12',
    ])
  })

  it('выбранный день — сегодня: сводка завтра; был вчера — уже следующая неделя', () => {
    expect(lastDayHint('saturday', '2026-12-26')).toContain('с 21.12, по субботу 26.12')
    expect(lastDayHint('saturday', '2026-12-27')).toContain('с 28.12, по субботу 02.01.2027')
    expect(lastDayHint('sunday', '2026-12-28')).toContain('28.12–03.01.2027')
  })

  it('обещанный день — тот, в который бот и шлёт', () => {
    for (const { id, comes } of LAST_DAYS) {
      const send = WEEK.find((day) => dueToday(id, day).length > 0) ?? ''
      const names = ['понедельник', 'вторник', 'среду', 'четверг', 'пятницу', 'субботу', 'воскресенье']
      expect(names[WEEK.indexOf(send)]).toBe(comes)
    }
  })
})
