import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { db } from '../app/core.ts'
import type { Answer } from '../app/model.ts'
import { toDateStr } from '../shared/core/dates.ts'
import { blobSha } from '../shared/core/github.ts'
import {
  ANSWER_MAX,
  ANSWER_MAX_BYTES,
  byFresh,
  carriedApps,
  checkAnswer,
  decodeFile,
  dropAnswer,
  fileTooBig,
  lastFrom,
  MEMORY_ASKED,
  MEMORY_END,
  MEMORY_MAX,
  MEMORY_REQUEST,
  MEMORY_START,
  memoryOf,
  oddYears,
  pastAnswer,
  pastChoice,
  pastLine,
  periodText,
  pickAfterApp,
  saveAnswer,
  savedOn,
  START_LENGTH,
  startOf,
  type AnswerInput,
  type PastPick,
} from './answers.ts'

/** «Итоги ИИ» (Р-61). Ответы — выдуманные (Р-01). */

const TODAY = '2026-12-26'
const INPUT: AnswerInput = {
  day: TODAY,
  from: '2026-11-27',
  to: TODAY,
  question: 'Что изменилось',
  text: '# Итог\n\nЧитал чаще.',
  apps: ['a', 'b'],
}

const problemsOf = (over: Partial<AnswerInput>) => {
  const checked = checkAnswer({ ...INPUT, ...over }, TODAY)
  return checked.ok ? {} : checked.problems
}

describe('проверка формы', () => {
  it('готовый текст: переводы строк — \\n, края обрезаны', () => {
    const checked = checkAnswer({ ...INPUT, text: '\r\n  Раз\r\nдва\rтри \n', question: ' Свой  ' }, TODAY)
    expect(checked).toEqual({ ok: true, fields: { ...INPUT, text: 'Раз\nдва\nтри', question: 'Свой' } })
  })

  it('пустое и одни пробелы — нет; без вопроса — можно', () => {
    expect(problemsOf({ text: ' \n ' }).text).toBeTruthy()
    expect(problemsOf({ question: '' })).toEqual({})
  })

  it('предел: ровно столько — можно; длиннее — сколько сейчас и сколько можно', () => {
    expect(problemsOf({ text: 'я'.repeat(ANSWER_MAX) })).toEqual({})
    const said = (problemsOf({ text: 'я'.repeat(ANSWER_MAX + 1) }).text ?? '').replace(/\s/g, '')
    expect(said).toContain(String(ANSWER_MAX + 1))
    expect(said).toContain(`${ANSWER_MAX}`)
  })

  it('даты: настоящие, начало не позже конца, «Собран» не позже сегодня', () => {
    expect(Object.keys(problemsOf({ day: '', from: '2026-02-31', to: 'вчера' })).sort()).toEqual(['day', 'from', 'to'])
    expect(Object.keys(problemsOf({ from: '2026-12-27', to: TODAY }))).toEqual(['from'])
    expect(Object.keys(problemsOf({ day: '2026-12-27' }))).toEqual(['day'])
    // Год в «Моём году» кончается позже сегодняшнего дня.
    expect(problemsOf({ from: '2026-01-01', to: '2026-12-31' })).toEqual({})
  })

  it('год раньше 2000 или дальше следующего — вопрос, а не отказ (Р-63)', () => {
    const asked = (from: string, to: string) => oddYears({ from, to }, TODAY).map(({ text }) => text)
    expect(asked('2000-01-01', '2027-12-31')).toEqual([])
    expect(asked('1999-12-31', TODAY)).toEqual(['«С» — 31.12.1999'])
    expect(asked('0202-11-27', '2028-01-01')).toEqual(['«С» — 27.11.0202', '«По» — 01.01.2028'])
    expect(problemsOf({ from: '0202-11-27', to: '2028-01-01' })).toEqual({})
  })
})

describe('последний отданный файл — askLast', () => {
  const LAST = { day: TODAY, from: '2026-11-27', to: TODAY, question: 'Что изменилось', apps: ['a'] }

  it('целое — как есть, лишнее отброшено', () => {
    expect(lastFrom({ ...LAST, extra: 1 })).toEqual(LAST)
  })

  it('состав неизвестен — null, и это не кривое', () => {
    expect(lastFrom({ ...LAST, apps: null })).toEqual({ ...LAST, apps: null })
  })

  it('кривое — как будто не отдавали', () => {
    const bad = [
      undefined,
      null,
      'a',
      [],
      { ...LAST, day: 'сегодня' },
      { ...LAST, from: '2026-12-31' },
      { ...LAST, to: 5 },
      { ...LAST, question: null },
      { ...LAST, apps: undefined },
      { ...LAST, apps: [1] },
    ]
    for (const value of bad) expect(lastFrom(value)).toBeNull()
  })
})

describe('файл с ответом', () => {
  it('UTF-8; не разобрался — windows-1251; метка порядка байт — не текст ответа', () => {
    expect(decodeFile(new TextEncoder().encode('﻿Итог'))).toEqual({ ok: true, text: 'Итог' })
    expect(decodeFile(new Uint8Array([0xc8, 0xf2, 0xee, 0xe3]))).toEqual({ ok: true, text: 'Итог' })
  })

  it('нулевой знак — не текст; пустой — назван пустым', () => {
    expect(decodeFile(new Uint8Array([0x41, 0, 0x42]))).toEqual({ ok: false, reason: 'Это не текст' })
    expect(decodeFile(new Uint8Array()).ok).toBe(false)
  })

  it('слишком большой виден по размеру; самый длинный из возможных ответов — проходит', () => {
    expect(new TextEncoder().encode('—'.repeat(ANSWER_MAX)).length).toBe(ANSWER_MAX_BYTES)
    expect(fileTooBig(ANSWER_MAX_BYTES)).toBe('')
    expect(fileTooBig(ANSWER_MAX_BYTES + 1)).not.toBe('')
  })
})

describe('список', () => {
  it('начало — первая непустая строка без знаков разметки', () => {
    expect(startOf('\n\n## **Мой 2026** — итог\nдальше')).toBe('Мой 2026 — итог')
    expect(startOf('---\n```\n> - `Сон` и [записи](https://example.org/)')).toBe('Сон и записи')
    expect(startOf('| Месяц | Книг |\n|---|---|')).toBe('Месяц Книг')
  })

  it('знаки, которые не разметка, на месте', () => {
    expect(startOf('-5 °C, 5 * 3 и snake_case')).toBe('-5 °C, 5 * 3 и snake_case')
    expect(startOf('<b>жирный</b>')).toBe('<b>жирный</b>')
    expect(startOf('***')).toBe('***')
    expect(startOf('')).toBe('')
  })

  it('длинное обрезано до предела, смайлик не разорван', () => {
    const start = startOf('🙂'.repeat(START_LENGTH + 1))
    expect([...start]).toHaveLength(START_LENGTH)
    expect(start).toBe(`${'🙂'.repeat(START_LENGTH - 1)}…`)
    expect(startOf('я'.repeat(START_LENGTH))).toBe('я'.repeat(START_LENGTH))
  })

  it('свежие сверху: по дню, при равном — по времени записи', () => {
    const one = (id: string, day: string, updatedAt: string): Answer => ({ ...INPUT, id, day, updatedAt })
    const list = [one('a', '2026-12-01', '2026-12-20T10:00:00.000Z'), one('b', TODAY, '2026-12-26T08:00:00.000Z'), one('c', TODAY, '2026-12-26T09:00:00.000Z')]
    expect(byFresh(list).map((each) => each.id)).toEqual(['c', 'b', 'a'])
  })

  it('период — коротко; битая дата не роняет', () => {
    expect(periodText({ from: '2026-11-27', to: '2026-12-26' })).toBe('27.11–26.12.2026')
    expect(periodText({ from: '2025-12-27', to: '2026-01-26' })).toBe('27.12.2025–26.01.2026')
    expect(periodText({ from: TODAY, to: TODAY })).toBe('26.12.2026')
    expect(periodText({ from: 'никогда', to: TODAY })).toBe('никогда–26.12.2026')
  })
})

describe('память из сохранённого ответа', () => {
  const block = (...inside: string[]) => [MEMORY_START, ...inside, MEMORY_END].join('\n')
  const memory = (text: string) => ({ kind: 'memory', text, isCut: false })

  it('блок между двумя строками; остальной ответ не берётся', () => {
    expect(memoryOf(`# Итог\n\nДлинный разбор.\n\n${block('', 'Читал чаще: 12 вечеров.', '', 'Проверить сон.', '')}\nСпасибо!`)).toEqual(
      memory('Читал чаще: 12 вечеров.\n\nПроверить сон.'),
    )
  })

  it('просьбу файла и разбор держат одни и те же строки', () => {
    expect(MEMORY_REQUEST.split('\n')).toEqual(expect.arrayContaining([MEMORY_START, MEMORY_END]))
    expect(MEMORY_REQUEST).toContain(`${MEMORY_ASKED} знаков`)
  })

  it('блоков два — последний; последний пуст — как будто его нет', () => {
    expect(memoryOf(`${block('старое')}\n${block('новое')}`)).toEqual(memory('новое'))
    expect(memoryOf(`${block('старое')}\n${block('', '```', '')}`)).toEqual(memory('старое'))
  })

  it('разметка вокруг строк и регистр не мешают', () => {
    expect(memoryOf(`## **${MEMORY_START}:**\nраз\n> \`${MEMORY_END.toLowerCase()}\``)).toEqual(memory('раз'))
    expect(memoryOf(`__Память для следующего анализа__ :\nраз\n### ${MEMORY_END}`)).toEqual(memory('раз'))
  })

  it('та же фраза внутри предложения — не начало', () => {
    const text = `Ниже — ${MEMORY_START}, как ты просил.\nраз`
    expect(memoryOf(text)).toEqual({ kind: 'whole', text, isCut: false })
  })

  it('нет конца — до конца текста', () => {
    expect(memoryOf(`Итог\n${MEMORY_START}\nраз\nдва`)).toEqual(memory('раз\nдва'))
  })

  it('пустой блок — берётся весь ответ', () => {
    const text = `Итог\n${block('', ' ')}`
    expect(memoryOf(text)).toEqual({ kind: 'whole', text, isCut: false })
  })

  it('без блока: ровно предел — весь; длиннее — начало по границе строки', () => {
    const full = 'я'.repeat(MEMORY_MAX)
    expect(memoryOf(full)).toEqual({ kind: 'whole', text: full, isCut: false })
    expect(memoryOf(`${full}\nещё`)).toEqual({ kind: 'start', text: full, isCut: true })
    expect(memoryOf(`раз\nдва\n${full}`)).toEqual({ kind: 'start', text: 'раз\nдва', isCut: true })
  })

  it('одна строка длиннее предела — по слову, смайлик не разорван', () => {
    const words = memoryOf('слово '.repeat(MEMORY_MAX))
    expect(words.text.length).toBeLessThanOrEqual(MEMORY_MAX)
    expect(words.text.endsWith(' слово')).toBe(true)
    expect(memoryOf(`я${'🙂'.repeat(MEMORY_MAX)}`).text).toBe(`я${'🙂'.repeat(MEMORY_MAX / 2 - 1)}`)
  })

  it('блок длиннее предела — его начало', () => {
    expect(memoryOf(block('раз', 'я'.repeat(MEMORY_MAX)))).toEqual({ kind: 'memory', text: 'раз', isCut: true })
  })
})

describe('какой итог — прошлый', () => {
  const one = (id: string, over: Partial<Answer>): Answer => ({ ...INPUT, id, updatedAt: '2026-12-26T08:00:00.000Z', ...over })
  const PERIOD = { to: TODAY }

  it('последний по дню, при равном — по времени записи; период не обязан пересекаться', () => {
    const old = one('a', { day: '2026-11-20', from: '2026-10-22', to: '2026-11-20', updatedAt: '2026-12-26T23:00:00.000Z' })
    const early = one('b', {})
    const late = one('c', { updatedAt: '2026-12-26T09:00:00.000Z' })
    expect(pastAnswer([old, late, early], PERIOD)?.id).toBe('c')
    expect(pastAnswer([old], PERIOD)?.id).toBe('a')
    expect(pastAnswer([], PERIOD)).toBeNull()
  })

  it('начинается позже конца выбранного — пропущен; в тот же день — нет', () => {
    const later = one('a', { from: '2026-12-27', to: '2026-12-31', day: '2026-12-31' })
    const sameDay = one('b', { from: TODAY, to: TODAY })
    expect(pastAnswer([later], PERIOD)).toBeNull()
    expect(pastAnswer([later, sameDay], PERIOD)?.id).toBe('b')
  })

  it('строка у чипа: день, период, что взято и сколько', () => {
    const line = (text: string) => pastLine(INPUT, memoryOf(text)).replace(/\s/g, ' ')
    expect(line(`${MEMORY_START}\n${'я'.repeat(850)}`)).toBe('от 26.12.2026, за 27.11–26.12.2026 · память, 850 знаков')
    expect(line('я')).toContain('· весь ответ, 1 знак')
    expect(line(`${'я'.repeat(3000)}\n${'я'.repeat(3000)}`)).toContain('· начало ответа, 3 000 знаков')
  })
})

describe('чип «Прошлый итог»', () => {
  const past = (apps: string[] | null) => ({ id: 'answer', apps })
  const apps = (...off: string[]) =>
    [
      { id: 'a', name: 'Полка' },
      { id: 'b', name: 'Пруд' },
      { id: 'c', name: 'Кошелёк' },
    ].map((app) => ({ ...app, picked: !off.includes(app.id) }))
  const auto = (inside: string[] | null, ...off: string[]) => pastChoice(past(inside), apps(...off), [], null)

  it('все приложения из него включены — включён сам, снятые посторонние не мешают', () => {
    expect(auto(['a', 'b'], 'c')).toEqual({ isOn: true, why: '' })
  })

  it('снято приложение, которое в нём есть, — снят, и названы все такие', () => {
    expect(auto(['a', 'c'], 'c')).toEqual({
      isOn: false,
      why: '«Прошлый итог» снят: в нём есть «Кошелёк», а сейчас это приложение снято. Включи сам, если готов отдать.',
    })
    expect(auto(['a', 'c'], 'a', 'b', 'c').why).toContain('есть «Полка», «Кошелёк», а сейчас они сняты')
  })

  it('состав неизвестен — только когда включены все', () => {
    expect(auto(null).isOn).toBe(true)
    expect(auto(null, 'b')).toEqual({ isOn: false, why: expect.stringContaining('не знаю, что в нём, а часть приложений снята') })
  })

  it('был сам «Учёт» — внутри могло быть всё', () => {
    expect(pastChoice(past(['a', 'own']), apps(), ['own'], null).isOn).toBe(true)
    expect(pastChoice(past(['a', 'own']), apps('b'), ['own'], null).why).toContain('не знаю')
  })

  it('приложения уже нет в «Семье» — снят', () => {
    expect(auto(['a', 'gone']).why).toContain('в нём есть приложение, которого в «Семье» уже нет.')
    expect(auto(['a', 'gone', 'lost'], 'a').why).toContain('«Полка», а сейчас это приложение снято; ещё есть приложения, которых в «Семье» уже нет')
  })

  it('снятое руками не возвращается, что бы ни делал с приложениями', () => {
    let pick: PastPick = 'off'
    for (const isOn of [false, true]) pick = pickAfterApp(pick, isOn)
    expect(pastChoice(past(['a']), apps(), [], pick)).toEqual({ isOn: false, why: '' })
  })

  it('включённое руками держится, пока не снимут ещё одно приложение', () => {
    const on: PastPick = { on: 'answer' }
    expect(pastChoice(past(['a', 'c']), apps('c'), [], pickAfterApp(on, true)).isOn).toBe(true)
    expect(pastChoice(past(['a', 'c']), apps('b', 'c'), [], pickAfterApp(on, false)).isOn).toBe(false)
  })

  it('включили один итог, а период подставил другой — решает правило', () => {
    expect(pastChoice(past(['c']), apps('c'), [], { on: 'other' }).isOn).toBe(false)
  })

  it('цепочка: приложения прошлого итога — и в следующем; неизвестное остаётся неизвестным', () => {
    expect(carriedApps(['a', 'b'], null)).toEqual(['a', 'b'])
    expect(carriedApps(['a', 'b'], past(['b', 'c']))).toEqual(['a', 'b', 'c'])
    expect(carriedApps(['a'], past(null))).toBeNull()
  })
})

describe('запись и удаление', () => {
  beforeEach(async () => {
    await db.close().catch(() => {})
    globalThis.indexedDB = new IDBFactory()
  })

  afterEach(async () => {
    await db.close().catch(() => {})
  })

  const all = () => db.getAll('answers', { includeDeleted: true })

  it('id — отпечаток текста; в базе ровно то, что проверено', async () => {
    const { kind, answer } = await saveAnswer(INPUT)
    expect(kind).toBe('saved')
    expect(answer).toEqual({ id: await blobSha(INPUT.text), updatedAt: answer.updatedAt, ...INPUT })
    expect(await db.get('answers', answer.id)).toEqual(answer)
    expect(savedOn(answer)).toBe(toDateStr(new Date(answer.updatedAt)).split('-').reverse().join('.'))
  })

  it('повтор с другим вопросом — ничего не пишется, прежний цел', async () => {
    const first = await saveAnswer(INPUT)
    const again = await saveAnswer({ ...INPUT, question: 'Другой', day: '2026-12-01' })
    expect(again).toEqual({ kind: 'same', answer: first.answer })
    expect(await all()).toEqual([first.answer])
  })

  it('два сохранения разом — одна запись', async () => {
    const kinds = (await Promise.all([saveAnswer(INPUT), saveAnswer(INPUT)])).map((each) => each.kind)
    expect(kinds.sort()).toEqual(['same', 'saved'])
    expect(await all()).toHaveLength(1)
  })

  it('удаление стирает текст, вопрос и приложения, дни остаются', async () => {
    const { answer } = await saveAnswer(INPUT)
    await dropAnswer(answer.id)
    const [grave] = await all()
    expect(grave).toMatchObject({ deleted: true, text: '', question: '', apps: null, day: INPUT.day, from: INPUT.from, to: INPUT.to })
    expect(JSON.stringify(grave)).not.toContain('Читал чаще')
    expect(await db.getAll('answers')).toEqual([])
  })

  it('удалённый и вставленный снова — жив, время позже надгробия', async () => {
    const { answer } = await saveAnswer(INPUT)
    await dropAnswer(answer.id)
    const grave = (await all())[0]
    const back = await saveAnswer({ ...INPUT, question: 'Снова' })
    expect(back.kind).toBe('saved')
    const lying = await all()
    expect(lying).toHaveLength(1)
    expect(lying[0]?.deleted).toBeUndefined()
    expect(lying[0]).toMatchObject({ id: answer.id, text: INPUT.text, question: 'Снова' })
    expect((lying[0]?.updatedAt ?? '') > (grave?.updatedAt ?? '')).toBe(true)
  })
})
