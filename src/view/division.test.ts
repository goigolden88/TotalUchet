import { describe, expect, it } from 'vitest'
import type { App } from '../app/model.ts'
import { buildSummary, summaryPeriods, type Metric, type Summary, type Value } from '../shared/core/summary.ts'
import { divide, isNothingLive, placedBrief, type Division } from './division.ts'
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
