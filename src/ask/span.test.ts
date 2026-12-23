import { describe, expect, it } from 'vitest'
import { askHref, askYear, DEFAULT_SPAN, familyPeriod, familyQuestions, spanFrom, spanLabel } from './span.ts'

describe('период «Спросить ИИ» (Р-41)', () => {
  it('год: в январе — прошлый, с февраля — текущий', () => {
    expect(['2026-12-31', '2027-01-01', '2027-01-31', '2027-02-01'].map(askYear)).toEqual([2026, 2026, 2026, 2027])
  })

  it('год — календарный целиком, остальные — последние дни до сегодня включительно', () => {
    expect(familyPeriod('year', '2027-01-01')).toEqual({ from: '2026-01-01', to: '2026-12-31' })
    expect(familyPeriod('month', '2026-12-30')).toEqual({ from: '2026-12-01', to: '2026-12-30' })
    expect(familyPeriod('quarter', '2026-12-31')).toEqual({ from: '2026-10-03', to: '2026-12-31' })
  })

  it('адрес: без span и с незнакомым — по умолчанию; подписи', () => {
    expect([null, 'week', 'year', 'quarter'].map(spanFrom)).toEqual([DEFAULT_SPAN, DEFAULT_SPAN, 'year', 'quarter'])
    expect(askHref('year')).toBe('/ai?span=year')
    expect((['year', 'quarter', 'month'] as const).map((span) => spanLabel(span, '2026-12-23'))).toEqual(['Мой 2026', '90 дней', '30 дней'])
  })

  it('«Итог года» — только у года, первым и с годом в тексте', () => {
    expect(familyQuestions('year', '2027-01-01').map((each) => each.label)).toEqual(['Итог года', 'Что изменилось'])
    expect(familyQuestions('quarter', '2027-01-01').map((each) => each.label)).toEqual(['Что изменилось'])
    expect(familyQuestions('year', '2027-01-01')[0]?.text).toContain('записи за 2026 год')
  })
})
