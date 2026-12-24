import { describe, expect, it } from 'vitest'
import { seenId, type Seen } from '../app/model.ts'
import { buildSummary, summaryPeriods } from '../shared/core/summary.ts'
import { earliest, latestFirst, latestWith } from './archive.ts'
import { periodFrom } from './periods.ts'

/** Выдуманный «Пруд» (Р-01). 24.12.2026 — четверг. */
const TODAY = '2026-12-24'

function slice(day: string): Seen {
  const periods = summaryPeriods(day).map((period) => ({ ...period, through: period.to >= day ? day : null, metrics: [] }))
  const summary = buildSummary({ periods, attention: [] }, {}, day)
  return { id: seenId('pond', day), updatedAt: '', app: 'pond', computedOn: day, readAt: '', sha: day, summary }
}

/** День расчёта выбранного среза. */
function picked(seen: readonly Seen[], from: string): string | null {
  const screen = periodFrom('week', from, TODAY)
  if (!screen) throw new Error(from)
  return latestWith(latestFirst(seen), screen)?.seen.computedOn ?? null
}

describe('отрезок в архиве — самый поздний срез, где он есть (Р-51, Р-54)', () => {
  // Неделя 30.11–06.12 есть в срезах 02.12 и 09.12, в срезе 24.12 её уже нет.
  const early = slice('2026-12-02')
  const late = slice('2026-12-09')
  const last = slice(TODAY)

  it('два среза с одним отрезком — поздний, в каком бы порядке ни лежали', () => {
    expect(picked([early, late], '2026-11-30')).toBe('2026-12-09')
    expect(picked([late, early], '2026-11-30')).toBe('2026-12-09')
  })

  it('последний — без отрезка — берётся прежний; нет нигде — `null`', () => {
    expect(picked([last, early, late], '2026-11-30')).toBe('2026-12-09')
    expect(picked([last, early], '2026-11-30')).toBe('2026-12-02')
    expect(picked([last, early, late], '2026-11-16')).toBeNull()
    expect(picked([], '2026-11-30')).toBeNull()
  })

  it('край архива — начало самого раннего отрезка своего зерна', () => {
    expect(earliest([last, early], 'week')).toBe('2026-11-23')
    expect(earliest([last, early], 'month')).toBe('2026-11-01')
    expect(earliest([], 'week')).toBeNull()
  })

  it('месяц не календарный — ищется по концам: не совпал — среза нет', () => {
    const odd = { ...last, summary: { ...last.summary, periods: last.summary.periods.map((one) => (one.from === '2026-11-01' ? { ...one, from: '2026-10-25', to: '2026-11-24' } : one)) } }
    const screen = periodFrom('month', '2026-11-01', TODAY)
    expect(screen && latestWith([odd], screen)).toBeNull()
  })
})
