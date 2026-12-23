import { describe, expect, it } from 'vitest'
import { choiceFrom, isPicked, NO_CHOICE, unitHint, withPick } from './choice.ts'

describe('выбор приложений «Спросить ИИ» (Р-41)', () => {
  it('сами входят все, кроме приложения с деньгами; не узнан — входит', () => {
    expect(['polka', null, undefined, 'zloty'].map((dbName) => isPicked(NO_CHOICE, 'a', dbName))).toEqual([true, true, true, false])
  })

  it('нажатие человека сильнее; второе отменяет первое', () => {
    const on = withPick(NO_CHOICE, 'money', true)
    expect(isPicked(on, 'money', 'zloty')).toBe(true)
    const off = withPick(on, 'money', false)
    expect(off).toEqual({ on: [], off: ['money'] })
    expect(isPicked(off, 'money', 'polka')).toBe(false)
    expect(isPicked(off, 'новое', 'polka')).toBe(true)
  })

  it('испорченное в базе — как будто не нажимали', () => {
    expect([undefined, null, 'a', { on: 'a', off: [1, 'b'] }].map(choiceFrom)).toEqual([NO_CHOICE, NO_CHOICE, NO_CHOICE, { on: [], off: ['b'] }])
  })

  it('подсказка о единицах — у знакомого app', () => {
    expect(unitHint('deluvremya')).toContain('минуты')
    expect([unitHint('polka'), unitHint(null), unitHint('constructor')]).toEqual([null, null, null])
  })
})
