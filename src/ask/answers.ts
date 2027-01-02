/**
 * «Итоги ИИ» (Р-61): ответ, который человек вставил сам, — проверка формы,
 * начало для списка, запись и удаление. И что из сохранённого идёт в следующий
 * файл «Спросить ИИ» (Р-62). Без React.
 *
 * Внутри здоровье и деньги: ни ответ, ни вопрос не идут ни в текст ошибки,
 * ни в бота, ни на «Линию».
 */

import { db } from '../app/core.ts'
import type { Answer } from '../app/model.ts'
import { formatDateLoose, isDateStr, nowIso, plural, toDateStr, type DateStr } from '../shared/core/dates.ts'
import { blobSha } from '../shared/core/github.ts'
import { shortDate } from '../view/values.ts'

/** Предел ответа, знаков: у ядра предела на запись нет, его ставит форма. */
export const ANSWER_MAX = 300_000

/** Файл больше этого ответом не станет: знак в UTF-8 — не больше трёх байт. Проверяется до чтения. */
export const ANSWER_MAX_BYTES = ANSWER_MAX * 3

/** Сколько знаков ответа видно в списке. */
export const START_LENGTH = 140

// ─── Последний отданный файл ───────────────────────────────────────────────

/** Ключ в `settings` устройства. */
export const LAST_KEY = 'askLast'

/** Что было в последнем отданном файле «Спросить ИИ»; самого файла здесь нет. */
export type AskLast = Pick<Answer, 'day' | 'from' | 'to' | 'question' | 'apps'>

/** Из базы: кривое или пустое — как будто файлов не отдавали. */
export function lastFrom(value: unknown): AskLast | null {
  if (typeof value !== 'object' || value === null) return null
  const { day, from, to, question, apps } = value as Record<string, unknown>
  if (!isDay(day) || !isDay(from) || !isDay(to) || from > to) return null
  if (typeof question !== 'string') return null
  if (apps !== null && !(Array.isArray(apps) && apps.every((id) => typeof id === 'string'))) return null
  return { day, from, to, question, apps }
}

/**
 * Чьи записи ушли в файл. С прошлым итогом — и те, что были в нём: иначе
 * память о снятом приложении через один анализ стала бы «без него». Состав
 * прошлого неизвестен — неизвестен и этот.
 */
export function carriedApps(read: readonly string[], past: Pick<Answer, 'apps'> | null): string[] | null {
  if (past === null) return [...read]
  return past.apps === null ? null : [...new Set([...read, ...past.apps])]
}

function isDay(value: unknown): value is DateStr {
  return typeof value === 'string' && isDateStr(value)
}

// ─── Форма ─────────────────────────────────────────────────────────────────

/** Поля формы, кроме самого ответа. */
export type AnswerDates = Pick<Answer, 'day' | 'from' | 'to' | 'question'>

export type AnswerInput = AnswerDates & Pick<Answer, 'text' | 'apps'>

/** Причина — у того поля, к которому относится. */
export type AnswerProblems = Partial<Record<'text' | 'day' | 'from' | 'to', string>>

export type AnswerChecked = { ok: true; fields: AnswerInput } | { ok: false; problems: AnswerProblems }

/** Ответ, каким он запишется: переводы строк — `\n`, края обрезаны. */
export function readyText(text: string): string {
  return text.replace(/\r\n?/g, '\n').trim()
}

const NOT_A_DAY = 'Такой даты нет'

export function checkAnswer(input: AnswerInput, today: DateStr): AnswerChecked {
  const problems: AnswerProblems = {}

  const text = readyText(input.text)
  if (text === '') problems.text = 'Ответ не вставлен'
  else if (text.length > ANSWER_MAX) problems.text = `Ответ слишком длинный: ${signs(text.length)}, а можно не больше ${amount(ANSWER_MAX)}`

  if (!isDateStr(input.day)) problems.day = NOT_A_DAY
  else if (input.day > today) problems.day = 'Этот день ещё не наступил'
  if (!isDateStr(input.from)) problems.from = NOT_A_DAY
  if (!isDateStr(input.to)) problems.to = NOT_A_DAY
  if (!problems.from && !problems.to && input.from > input.to) problems.from = 'Начало позже конца'

  if (Object.keys(problems).length > 0) return { ok: false, problems }
  const { day, from, to, apps } = input
  return { ok: true, fields: { day, from, to, question: input.question.trim(), text, apps } }
}

/** Раньше этого года записей, о которых спрашивают ИИ, не бывает: год недобран — «0202». */
export const YEAR_MIN = 2000

/** На сколько лет вперёд период ещё не странный: план на следующий год. */
export const YEARS_AHEAD = 1

/** Поле периода со странным годом. */
export type OddYear = { field: 'from' | 'to'; text: string }

/**
 * Годы периода, похожие на опечатку (Р-63): дата верная, поэтому это вопрос,
 * а не отказ. Сохранённое не правится — спросить надо до записи.
 */
export function oddYears(period: Pick<Answer, 'from' | 'to'>, today: DateStr): OddYear[] {
  const max = Number(today.slice(0, 4)) + YEARS_AHEAD
  const names = { from: 'С', to: 'По' } as const
  return (['from', 'to'] as const).flatMap((field) => {
    const year = Number(period[field].slice(0, 4))
    return year < YEAR_MIN || year > max ? [{ field, text: `«${names[field]}» — ${formatDateLoose(period[field])}` }] : []
  })
}

const amount = (n: number) => n.toLocaleString('ru-RU')
const signs = (n: number) => `${amount(n)} ${plural(n, ['знак', 'знака', 'знаков'])}`

// ─── Файл с ответом ────────────────────────────────────────────────────────

export type AnswerFile = { ok: true; text: string } | { ok: false; reason: string }

/** Слишком большой — отвергается, не читая. */
export function fileTooBig(bytes: number): string {
  if (bytes <= ANSWER_MAX_BYTES) return ''
  return `Файл слишком большой: в ответе — не больше ${signs(ANSWER_MAX)}`
}

/** Текст файла: UTF-8, а не разобрался — windows-1251. */
export function decodeFile(bytes: Uint8Array): AnswerFile {
  const text = decode(bytes)
  if (text.includes('\0')) return { ok: false, reason: 'Это не текст' }
  if (text.trim() === '') return { ok: false, reason: 'Файл пустой' }
  return { ok: true, text }
}

function decode(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder('windows-1251').decode(bytes)
  }
}

// ─── Список ────────────────────────────────────────────────────────────────

/** Свежие сверху: по дню файла, при равном — по времени записи. */
export function byFresh(answers: readonly Answer[]): Answer[] {
  const compare = (a: string, b: string) => (a === b ? 0 : a > b ? -1 : 1)
  return [...answers].sort((a, b) => compare(a.day, b.day) || compare(a.updatedAt, b.updatedAt) || compare(a.id, b.id))
}

/** «27.11–26.12.2026»; годы разные — с обоими. Битая дата — как есть. */
export function periodText({ from, to }: Pick<Answer, 'from' | 'to'>): string {
  if (from === to) return formatDateLoose(from)
  const isShort = isDateStr(from) && isDateStr(to) && from.slice(0, 4) === to.slice(0, 4)
  return `${isShort ? shortDate(from) : formatDateLoose(from)}–${formatDateLoose(to)}`
}

/** Первая непустая строка ответа без знаков разметки. */
export function startOf(text: string): string {
  const lines = text.split('\n').filter((line) => line.trim() !== '')
  for (const line of lines) {
    const plain = isMarkupOnly(line) ? '' : withoutMarkup(line)
    if (plain !== '') return cut(plain, START_LENGTH)
  }
  return cut(lines[0]?.trim() ?? '', START_LENGTH)
}

/** Черта, ограда кода, разделитель таблицы: слов в них нет. */
function isMarkupOnly(line: string): boolean {
  return /^\s*(```|~~~)/.test(line) || /^[\s\-*_=#>|:`~+]+$/.test(line)
}

/**
 * Разметка узнаётся по виду, а не разбирается: здесь только начало строки.
 * Длиннее `LINE_LOOK` не смотрим — до списка оно всё равно не дойдёт.
 */
function withoutMarkup(line: string): string {
  return line
    .slice(0, LINE_LOOK)
    .replace(/^\s*(?:(?:#{1,6}|[-*+•])\s+|>+\s*)+/, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(\*{1,3}|_{2,3}|~~|`+)(\S(?:.*?\S)?)\1/g, '$2')
    .replace(/\|/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

const LINE_LOOK = 1000

function cut(text: string, max: number): string {
  // По знакам, а не по половинам: смайлик не режется пополам.
  const all = [...text.slice(0, LINE_LOOK)]
  return all.length <= max ? all.join('') : `${all.slice(0, max - 1).join('').trimEnd()}…`
}

// ─── Память для следующего анализа (Р-62) ──────────────────────────────────

/** Две строки, между которыми ИИ кладёт память: их просит файл и ищет разбор. */
export const MEMORY_START = 'ПАМЯТЬ ДЛЯ СЛЕДУЮЩЕГО АНАЛИЗА'
export const MEMORY_END = 'КОНЕЦ ПАМЯТИ'

/** Сколько знаков памяти просим. */
export const MEMORY_ASKED = 1500

/** Больше этого из прошлого итога в файл не идёт. */
export const MEMORY_MAX = 4000

/** Просьба о памяти — под вопросом в каждом файле, и у своего вопроса тоже. */
export const MEMORY_REQUEST = [
  'В самом конце ответа, после всего остального, добавь блок обычным текстом — он пойдёт в мой следующий анализ. ' +
    'Начни и закончи его двумя строками, каждая — отдельно:',
  MEMORY_START,
  MEMORY_END,
  `Между ними, до ${MEMORY_ASKED} знаков: главные выводы с числами и датами; что ты посоветовал; ` +
    'что осталось неясным или не записано; что проверить в следующий раз. ' +
    'Есть в этом файле память прошлого анализа — перенеси из неё то, что ещё важно.',
].join('\n')

/** Что взято из ответа: блок памяти, весь ответ или его начало. `isCut` — дальше обрезано. */
export type Memory = { kind: 'memory' | 'whole' | 'start'; text: string; isCut: boolean }

/** Последний непустой блок памяти; нет его — весь ответ, а длинный — началом. */
export function memoryOf(text: string): Memory {
  const lines = text.split('\n')
  let end = lines.length
  for (let index = lines.length - 1; index >= 0; index--) {
    const mark = markOf(lines[index] ?? '')
    if (mark === null) continue
    if (mark === MEMORY_START) {
      const block = lines.slice(index + 1, end).join('\n').trim()
      if (/[\p{L}\p{N}]/u.test(block)) return { kind: 'memory', ...startWithin(block) }
    }
    end = index
  }
  const whole = startWithin(text)
  return { kind: whole.isCut ? 'start' : 'whole', ...whole }
}

/** Строка длиннее — точно не граница памяти, сколько бы разметки вокруг ни было. */
const MARK_LOOK = 200

/** Граница памяти отдельной строкой: регистр и знаки разметки вокруг не мешают. */
function markOf(line: string): typeof MEMORY_START | typeof MEMORY_END | null {
  if (line.length > MARK_LOOK) return null
  const plain = line
    .replace(/^[\s#*_>`:]+/, '')
    .replace(/[\s#*_>`:]+$/, '')
    .replace(/\s+/g, ' ')
    .toUpperCase()
  return plain === MEMORY_START || plain === MEMORY_END ? plain : null
}

/** До `MEMORY_MAX` по границе строки; первая же строка длиннее — по слову. */
function startWithin(text: string): { text: string; isCut: boolean } {
  if (text.length <= MEMORY_MAX) return { text, isCut: false }
  // Знак за пределом виден: строка ровно до предела остаётся целой.
  const start = text.slice(0, MEMORY_MAX + 1)
  const byLine = start.slice(0, Math.max(start.lastIndexOf('\n'), 0)).trimEnd()
  if (byLine !== '') return { text: byLine, isCut: true }
  const word = start.lastIndexOf(' ')
  // Без пробелов — по пределу, но смайлик пополам не режется.
  const byWord = start.slice(0, word > 0 ? word : MEMORY_MAX).trimEnd()
  return { text: byWord.replace(/[\uD800-\uDBFF]$/, ''), isCut: true }
}

// ─── Прошлый итог в файле «Спросить ИИ» (Р-62) ─────────────────────────────

/** Последний итог; те, чей период начинается позже конца выбранного, пропускаются. */
export function pastAnswer(answers: readonly Answer[], { to }: Pick<Answer, 'to'>): Answer | null {
  return byFresh(answers.filter(({ from }) => from <= to))[0] ?? null
}

const MEMORY_KINDS: Readonly<Record<Memory['kind'], string>> = { memory: 'память', whole: 'весь ответ', start: 'начало ответа' }

/** «от 26.12.2026, за 27.11–26.12.2026 · память, 850 знаков». */
export function pastLine(answer: Pick<Answer, 'day' | 'from' | 'to'>, { kind, text }: Memory): string {
  return `от ${formatDateLoose(answer.day)}, за ${periodText(answer)} · ${MEMORY_KINDS[kind]}, ${signs(text.length)}`
}

/**
 * Нажатие человека на «Прошлый итог»; `null` — решает правило. Включённое
 * помнит, какой итог включили: другой период может подставить другой, а на
 * него человек не соглашался.
 */
export type PastPick = { on: string } | 'off' | null

/** Человек нажал приложение: снял — включённый руками итог решается заново, снятый руками остаётся снятым. */
export function pickAfterApp(pick: PastPick, isAppOn: boolean): PastPick {
  return isAppOn || pick === 'off' ? pick : null
}

/** Приложения экрана: чип и включён ли он. */
type PastApp = { id: string; name: string; picked: boolean }

/**
 * Входит ли прошлый итог в файл; `why` — почему снят сам. Сам входит, когда
 * включены все приложения, чьи записи в нём были. Состав неизвестен — внутри
 * может быть всё; `own` — сам «Учёт»: в нём итоги и срезы всей семьи, то же самое.
 */
export function pastChoice(
  answer: Pick<Answer, 'id' | 'apps'>,
  apps: readonly PastApp[],
  own: readonly string[],
  pick: PastPick,
): { isOn: boolean; why: string } {
  if (pick === 'off') return { isOn: false, why: '' }
  if (pick?.on === answer.id) return { isOn: true, why: '' }
  const reason = reasonOff(answer.apps, apps, own)
  return reason === '' ? { isOn: true, why: '' } : { isOn: false, why: `«Прошлый итог» снят: ${reason}. Включи сам, если готов отдать.` }
}

function reasonOff(inside: readonly string[] | null, apps: readonly PastApp[], own: readonly string[]): string {
  if (inside === null || inside.some((id) => own.includes(id))) {
    return apps.every((app) => app.picked) ? '' : 'не знаю, что в нём, а часть приложений снята'
  }
  const off = apps.filter((app) => !app.picked && inside.includes(app.id)).map((app) => `«${app.name}»`)
  const gone = inside.filter((id) => !apps.some((app) => app.id === id)).length
  const parts: string[] = []
  // Род имени неизвестен: одно — «это приложение», а не «она снята».
  if (off.length > 0) parts.push(`${off.join(', ')}, а сейчас ${off.length === 1 ? 'это приложение снято' : 'они сняты'}`)
  if (gone > 0) parts.push(gone === 1 ? 'приложение, которого в «Семье» уже нет' : 'приложения, которых в «Семье» уже нет')
  return parts.length === 0 ? '' : `в нём есть ${parts.join('; ещё есть ')}`
}

// ─── Запись ────────────────────────────────────────────────────────────────

/** `same` — ровно такой ответ уже лежит, и ничего не записано. */
export type AnswerSaved = { kind: 'saved' | 'same'; answer: Answer }

/**
 * Записать проверенный ответ. Есть ли такой уже, решает транзакция базы, а не
 * список на экране; удалённый с тем же текстом возвращается.
 */
export async function saveAnswer(fields: AnswerInput): Promise<AnswerSaved> {
  const id = await blobSha(fields.text)
  let same: Answer | undefined
  const [saved] = await db.updateMany('answers', (living) => {
    same = living.find((each) => each.id === id)
    return same ? [] : [{ id, updatedAt: nowIso(), ...fields }]
  })
  if (saved) return { kind: 'saved', answer: saved }
  if (same) return { kind: 'same', answer: same }
  throw new Error('ответ не записан')
}

/**
 * Удалить вместе с текстом: `db.remove` оставил бы его в надгробии. Дни
 * остаются — по ним запись знает свой файл.
 */
export async function dropAnswer(id: string): Promise<void> {
  await db.update('answers', id, (fresh) => ({ ...fresh, deleted: true, text: '', question: '', apps: null }))
}

/** Когда ответ сохранили: сохранённое не правится, и время записи — это оно. */
export function savedOn(answer: Answer): string {
  const at = new Date(answer.updatedAt)
  return formatDateLoose(Number.isNaN(at.getTime()) ? answer.day : toDateStr(at))
}
