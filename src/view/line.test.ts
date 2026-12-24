import { describe, expect, it } from 'vitest'
import { seenId, type App, type Seen } from '../app/model.ts'
import { stored, type AppState } from '../reading/refresh.ts'
import type { Ahead } from '../shared/core/ahead.ts'
import { addDays } from '../shared/core/dates.ts'
import { buildSummary, summaryPeriods, type Metric, type Summary, type Value } from '../shared/core/summary.ts'
import { NOTHING_LIVE } from './division.ts'
import { NEAREST_PLANS, NO_SLICE_ANYWHERE, pastLine, PAST_MONTHS, PAST_WEEKS, plansAhead, type LineNode, type PlansAhead } from './line.ts'
import { periodFrom } from './periods.ts'
import { pictureOn, type Archive } from './picture.ts'

/** Всё выдуманное (Р-01). 25.12.2026 — пятница, неделя — 21–27 декабря. */
const TODAY = '2026-12-25'

function app(id: string, order: number): App {
  return { id, updatedAt: '', name: id, dataRepo: `someone/${id}-data`, site: `https://example.org/${id}/`, order }
}

const POND = app('Пруд', 1)
const SHELF = app('Полка', 2)
const GROVE = app('Роща', 3)
const APPS = [POND, SHELF, GROVE]

const count = (n: number): Value => ({ n, unit: 'count' })
const metric = (key: string, value: Value): Metric => ({ key, label: `Строка ${key}`, value, basis: 'по записям' })

function slice(owner: App, day: string, metrics: Metric[] = [metric('a', count(1))], ahead?: Ahead[]): Seen {
  const periods = summaryPeriods(day).map((period) => ({ ...period, through: period.to >= day ? day : null, metrics }))
  const summary = buildSummary({ periods, attention: [], ahead }, {}, day)
  return { id: seenId(owner.id, day), updatedAt: '', app: owner.id, computedOn: day, readAt: '', sha: day, summary }
}

describe('планы — «Впереди» (Р-55)', () => {
  const plan = (when: string, name = when, link = `/plan/${name}`): Ahead => ({ key: name, name, when, link })
  const latestOf = (...given: [App, Ahead[] | undefined, string?][]) =>
    new Map<string, Summary>(given.map(([owner, ahead, day]) => [owner.id, slice(owner, day ?? TODAY, [], ahead).summary]))
  const captions = (nodes: PlansAhead['near'] | undefined) => nodes?.map((node) => `${node.caption}: ${node.rows.map((row) => row.name).join(', ')}`)

  it('дальние выше, ближайший — у черты; месяц без дня — дальше всех своих дней', () => {
    const ahead = plansAhead([POND], latestOf([POND, [plan('2027-02'), plan('2027-01-12'), plan('2027-02-28')]]), TODAY)
    expect(captions(ahead?.near)).toEqual(['февраль, день не назван: 2027-02', '28 февраля: 2027-02-28', '12 января: 2027-01-12'])
    expect(ahead?.far).toBeNull()
  })

  it('сегодня, завтра и нынешний месяц без дня — словами', () => {
    const ahead = plansAhead([POND], latestOf([POND, [plan('2026-12'), plan('2026-12-26'), plan(TODAY)]]), TODAY)
    expect(captions(ahead?.near)).toEqual(['в этом месяце: 2026-12', 'завтра · 26 декабря: 2026-12-26', `сегодня · 25 декабря: ${TODAY}`])
  })

  it('один срок у трёх приложений — один узел, строки в порядке «Семьи»', () => {
    const day = '2027-01-12'
    const latest = latestOf([GROVE, [plan(day, 'в')]], [SHELF, [plan(day, 'б')]], [POND, [plan(day, 'а')]])
    const near = plansAhead([GROVE, SHELF, POND], latest, TODAY)?.near
    expect(captions(near)).toEqual(['12 января: а, б, в'])
    expect(near?.[0]?.rows.map((row) => row.app)).toEqual(['Пруд', 'Полка', 'Роща'])
  })

  it('видно сразу — три ближайших, остальные — «Дальше», по месяцам, дальние выше', () => {
    const days = ['2026-12-28', '2027-01-03', '2027-01-04', '2027-01-20', '2027-03-08', '2027-05-01', '2027-05']
    const ahead = plansAhead([POND], latestOf([POND, days.map((day) => plan(day))]), TODAY)
    expect(ahead?.near.flatMap((node) => node.rows)).toHaveLength(NEAREST_PLANS)
    expect(ahead?.near.map((node) => node.when)).toEqual(['2027-01-04', '2027-01-03', '2026-12-28'])
    expect(ahead?.far?.title).toBe('Дальше — 4, до мая')
    expect(ahead?.far?.months.map(({ name, nodes }) => [name, nodes.map((node) => node.when)])).toEqual([
      ['Май', ['2027-05', '2027-05-01']],
      ['Март', ['2027-03-08']],
      ['Январь', ['2027-01-20']],
    ])
  })

  it('сегодняшние и завтрашние видны все, хоть их и больше трёх', () => {
    const soon = [plan(TODAY, 'а'), plan(TODAY, 'б'), plan('2026-12-26', 'в'), plan('2026-12-26', 'г')]
    const ahead = plansAhead([POND], latestOf([POND, [...soon, plan('2026-12-27', 'д')]]), TODAY)
    expect(captions(ahead?.near)).toEqual(['завтра · 26 декабря: в, г', 'сегодня · 25 декабря: а, б'])
    expect(ahead?.far?.title).toBe('Дальше — 1, до декабря')
  })

  it('старый срез: прошедшее спрятано, у остального — «по срезу от»; ровно неделя — ещё свежий', () => {
    const plans = [plan('2026-12-13'), plan('2026-12-30')]
    const near = (day: string) => plansAhead([POND], latestOf([POND, plans, day]), TODAY)?.near
    expect(near('2026-12-12')?.map((node) => [node.when, node.rows[0]?.stale])).toEqual([['2026-12-30', 'по срезу от 12.12']])
    expect(near('2026-12-18')?.map((node) => [node.when, node.rows[0]?.stale])).toEqual([['2026-12-30', '']])
  })

  it('ссылка плана — в приложение; без ссылки — на его сайт', () => {
    const latest = latestOf([POND, [plan('2027-01-12', 'а', '/fish/1'), plan('2027-01-12', 'б', '')]])
    const rows = plansAhead([POND], latest, TODAY)?.near[0]?.rows
    expect(rows?.map((row) => row.href)).toEqual(['https://example.org/Пруд/#/fish/1', 'https://example.org/Пруд/'])
  })

  it('чего приложение не поместило — строкой с числом', () => {
    const latest = latestOf([POND, Array.from({ length: 24 }, (_, index) => plan(addDays(TODAY, index)))], [SHELF, []])
    expect(plansAhead(APPS, latest, TODAY)?.rest).toEqual([{ id: 'Пруд', text: 'Пруд: ещё 4 — в самом приложении', stale: '' }])
  })

  it('кривой раздел из архива: годные планы остаются, весь кривой — будто его нет', () => {
    const summary = slice(POND, TODAY).summary
    const odd = (ahead: unknown) => plansAhead([POND], new Map([['Пруд', { ...summary, ahead } as Summary]]), TODAY)
    expect(captions(odd({ items: [plan('2027-01-12'), { key: 'x', name: 'x', when: 'завтра', link: '/' }, null], rest: -1 })?.near)).toEqual([
      '12 января: 2027-01-12',
    ])
    for (const ahead of ['планы', null, [], { items: 'нет' }]) expect(odd(ahead)).toBeNull()
  })

  it('раздела нет ни у кого — ничего; раздел пустой — планов нет', () => {
    expect(plansAhead(APPS, latestOf([POND, undefined], [SHELF, undefined]), TODAY)).toBeNull()
    expect(plansAhead(APPS, new Map(), TODAY)).toBeNull()
    expect(plansAhead(APPS, latestOf([POND, undefined], [SHELF, []]), TODAY)).toEqual({ near: [], far: null, rest: [] })
  })

  it('план дальше года — с годом', () => {
    const summary = slice(POND, TODAY).summary
    const items = [plan('2028-01-12'), plan('2027-12')]
    const near = plansAhead([POND], new Map([['Пруд', { ...summary, ahead: { items, rest: 0 } }]]), TODAY)?.near
    expect(near?.map((node) => node.caption)).toEqual(['12 января 2028', 'декабрь 2027, день не назван'])
  })
})

describe('узлы прошлого (Р-55)', () => {
  /** Последние срезы — самые поздние из архива. */
  function statesOf(archive: Archive): Map<string, AppState> {
    return new Map(APPS.map(({ id }) => [id, stored([...(archive.get(id) ?? [])].sort((a, b) => b.computedOn.localeCompare(a.computedOn))[0])]))
  }
  const line = (archive: Archive, today = TODAY, apps = [POND]) => pastLine(apps, statesOf(archive), archive, today)
  const keys = (nodes: readonly { key: string }[]) => nodes.map((node) => node.key)
  const one = (seen: Seen[]): Archive => new Map([[POND.id, seen]])
  const node = (nodes: readonly LineNode[], key: string) => {
    const found = nodes.find((each) => each.key === key)
    if (!found) throw new Error(`${key} на линии нет`)
    return found
  }

  /** Срез каждую неделю назад от сегодня. */
  const weekly = (weeks: number, today = TODAY) => one(Array.from({ length: weeks }, (_, back) => slice(POND, addDays(today, -7 * back))))

  it('архиву один день — идущие, одна закончившаяся неделя и один месяц; пустых узлов нет', () => {
    const { nodes, earlier } = line(weekly(1))
    expect(keys(nodes)).toEqual(['week:2026-12-21', 'month:2026-12-01', 'week:2026-12-14', 'month:2026-11-01'])
    expect(nodes.map((each) => each.title)).toEqual(['Эта неделя', 'Этот месяц', 'Неделя 14–20 декабря', 'Ноябрь 2026'])
    expect(nodes.every((each) => each.rows.length === 1 && each.weeks.length === 0)).toBe(true)
    expect(earlier).toBeNull()
  })

  it('срезов нет — узлов нет', () => {
    expect(line(new Map())).toEqual({ nodes: [], earlier: null })
  })

  it('архив длинный: четыре недели, шесть месяцев и ссылка на следующий', () => {
    const { nodes, earlier } = line(weekly(40))
    expect(keys(nodes)).toEqual([
      'week:2026-12-21',
      'month:2026-12-01',
      ...['2026-12-14', '2026-12-07', '2026-11-30', '2026-11-23'].map((from) => `week:${from}`),
      ...['2026-11-01', '2026-10-01', '2026-09-01', '2026-08-01', '2026-07-01', '2026-06-01'].map((from) => `month:${from}`),
    ])
    expect(nodes).toHaveLength(2 + PAST_WEEKS + PAST_MONTHS)
    expect(earlier).toEqual({ name: 'май 2026', href: '/period?grain=month&from=2026-05-01' })
  })

  it('«По неделям» — только недели, которых на линии ещё нет, и не раньше начала архива', () => {
    const { nodes } = line(weekly(10))
    // Неделя 23–29 ноября уже стоит своим узлом; у декабря показаны все.
    expect(keys(node(nodes, 'month:2026-11-01').weeks)).toEqual(['week:2026-11-16', 'week:2026-11-09', 'week:2026-11-02', 'week:2026-10-26'])
    expect(keys(node(nodes, 'month:2026-12-01').weeks)).toEqual([])
    // Самый ранний срез — 23 октября: недели 12–18 октября в нём есть, раньше — нет.
    expect(keys(node(nodes, 'month:2026-10-01').weeks)).toEqual(['week:2026-10-19', 'week:2026-10-12'])
    expect(nodes.map((each) => each.back)).toEqual([0, 0, 0, 0, 0, 0, 1, 2, 3])
  })

  it('пятая закончившаяся неделя идущего месяца — под ним, а не пропадает', () => {
    // 31.05.2027 — понедельник: в мае закончились пять недель.
    const { nodes } = line(weekly(12, '2027-05-31'), '2027-05-31')
    expect(keys(node(nodes, 'month:2027-05-01').weeks)).toEqual(['week:2027-04-26'])
  })

  it('четыре недели через Новый год — с годом в названии', () => {
    const today = '2027-01-13'
    const { nodes } = line(weekly(8, today), today)
    expect(nodes.slice(2, 6).map((each) => each.title)).toEqual([
      'Неделя 4–10 января',
      'Неделя 28 декабря 2026 – 3 января 2027',
      'Неделя 21–27 декабря 2026',
      'Неделя 14–20 декабря 2026',
    ])
    expect(node(nodes, 'week:2026-12-28')).toMatchObject({ href: '/period?grain=week&from=2026-12-28', day: '2026-12-28' })
    expect(node(nodes, 'month:2026-12-01')).toMatchObject({ title: 'Декабрь 2026', name: 'Декабрь 2026', day: '2026-12' })
  })

  it('идущие — своим именем, для чтения с экрана — сам отрезок', () => {
    const [week, month] = line(weekly(1)).nodes
    expect(week).toMatchObject({ title: 'Эта неделя', dates: '21–27 декабря', name: 'Неделя 21–27 декабря' })
    expect(month).toMatchObject({ title: 'Этот месяц', dates: 'декабрь 2026', name: 'Декабрь 2026' })
  })

  it('строка приложения — первая, где есть что показать; дальше — только сколько их ещё', () => {
    const metrics = [
      metric('zero', count(0)),
      metric('unknown', { unknown: 'no-data', text: 'не мерили' }),
      metric('open', { verdict: 'open' }),
      metric('first', { n: 95, unit: 'minutes' }),
      metric('second', count(2)),
      metric('verdict', { verdict: 'failed' }),
    ]
    expect(line(one([slice(POND, TODAY, metrics)])).nodes[0]?.rows).toEqual([
      { id: 'Пруд', app: 'Пруд', label: 'Строка first', value: '1 ч 35 мин', more: 2, note: 'идёт, по 25.12' },
    ])
  })

  it('ноль рядом с непустой прошлой неделей — здесь ноль', () => {
    const seen = slice(POND, TODAY)
    const periods = seen.summary.periods.map((period, index) => ({ ...period, metrics: [metric('a', count(index === 1 ? 0 : 3))] }))
    const { nodes } = line(one([{ ...seen, summary: { ...seen.summary, periods } }]))
    expect(node(nodes, 'week:2026-12-21')).toMatchObject({ rows: [], quiet: [NOTHING_LIVE] })
    expect(node(nodes, 'week:2026-12-14').rows).toHaveLength(1)
  })

  it('нечего показать и среза нет — разными строками; у всех одно и то же — одной', () => {
    const zero = [metric('a', count(0))]
    const rows = (archive: Archive) => line(archive, TODAY, APPS).nodes[0]?.quiet
    expect(rows(new Map([['Пруд', [slice(POND, TODAY)]], ['Полка', [slice(SHELF, TODAY, zero)]]]))).toEqual([
      'Без записей: Полка',
      'Не известно, среза нет: Роща',
    ])
    expect(rows(new Map([['Пруд', [slice(POND, TODAY, zero)]]]))).toEqual(['Без записей: Пруд', 'Не известно, среза нет: Полка, Роща'])
    expect(rows(new Map(APPS.map((each) => [each.id, [slice(each, TODAY, zero)]])))).toEqual([NOTHING_LIVE])
    // Приложения давно не открывали: идущей недели нет ни в одном срезе.
    expect(rows(new Map([['Пруд', [slice(POND, '2026-11-20')]]]))).toEqual([NO_SLICE_ANYWHERE])
  })

  it('неполная — «посчитано только по», без совета; досчитанная — без слов', () => {
    const { nodes } = line(one([slice(POND, '2026-12-16'), slice(POND, '2026-12-09')]))
    expect(node(nodes, 'week:2026-12-14').rows[0]?.note).toBe('посчитано только по 16.12')
    expect(node(nodes, 'week:2026-12-07').rows[0]?.note).toBe('')
    expect(node(nodes, 'month:2026-12-01').rows[0]?.note).toBe('идёт, по 16.12')
  })

  it('узел и «Экран периода» берут один срез — на каждом узле', () => {
    const numbered = (owner: App, days: string[]) => days.map((day, index) => slice(owner, day, [metric('a', count(index + 1))]))
    const archive: Archive = new Map([
      ['Пруд', numbered(POND, ['2026-10-14', '2026-12-09', '2026-12-02', TODAY, '2026-11-11'])],
      ['Полка', numbered(SHELF, ['2026-12-10', '2026-11-19'])],
    ])
    const states = statesOf(archive)
    const { nodes } = pastLine(APPS, states, archive, TODAY)
    const all = [...nodes, ...nodes.flatMap((each) => each.weeks)]
    expect(all.length).toBeGreaterThan(10)
    for (const each of all) {
      const [grain, from] = each.key.split(':')
      const screen = periodFrom(grain ?? '', from ?? '', TODAY)
      if (!screen) throw new Error(each.key)
      const { division } = pictureOn(APPS, states, archive, screen, { reading: 0, noToken: false })
      const there = division.live.map(({ app: { id }, block }) => [id, block.body.kind === 'rows' && block.body.rows[0]?.value.text])
      expect([each.key, each.rows.map((row) => [row.id, row.value])]).toEqual([each.key, there])
    }
  })

  it('убранного приложения на линии нет', () => {
    const archive: Archive = new Map([['Пруд', [slice(POND, TODAY)]], ['Полка', [slice(SHELF, '2026-08-05')]]])
    const { nodes } = pastLine([POND, { ...SHELF, deleted: true }], statesOf(archive), archive, TODAY)
    expect(nodes).toHaveLength(4)
    expect(nodes[0]?.quiet).toEqual([])
  })
})
