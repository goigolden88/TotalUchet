/**
 * «Спросить ИИ» (Р-41): период и вопросы — без React и без базы.
 *
 * Год — весь календарный, остальные — последние дни до сегодня включительно,
 * тех же длин, что у «Спросить ИИ» приложений (Я-50).
 */

import { ASK_SPANS, askPeriod, type AskQuestion } from '../shared/core/ask.ts'
import { days, yearPeriod, type DateStr, type Period } from '../shared/core/dates.ts'

export type FamilySpan = 'year' | 'quarter' | 'month'

/** Кнопки периода по порядку. */
export const FAMILY_SPANS: readonly FamilySpan[] = ['year', 'quarter', 'month']

/** Адрес без `span` — столько. */
export const DEFAULT_SPAN: FamilySpan = 'month'

/** Маршрут экрана: постоянный — на него ведёт «Линия». */
export const ASK_PATH = '/ai'

/** Маршрут «Итогов ИИ» (Р-61): список; `?id=` — один ответ. */
export const ANSWERS_PATH = `${ASK_PATH}/answers`

export function answerHref(id: string): string {
  return `${ANSWERS_PATH}?id=${encodeURIComponent(id)}`
}

export function askHref(span: FamilySpan): string {
  return `${ASK_PATH}?span=${span}`
}

/** `span` из адреса; незнакомый или пустой — по умолчанию. */
export function spanFrom(value: string | null): FamilySpan {
  return FAMILY_SPANS.find((span) => span === value) ?? DEFAULT_SPAN
}

/** Год «Моего года»: в январе — прошлый, итог подводят и после праздников; с февраля — текущий. */
export function askYear(day: DateStr): number {
  const year = Number(day.slice(0, 4))
  return day.slice(5, 7) === '01' ? year - 1 : year
}

export function familyPeriod(span: FamilySpan, day: DateStr): Period {
  return span === 'year' ? yearPeriod(askYear(day)) : askPeriod(span, day)
}

/** Длина периода словами: «90 дней». У года её нет — он называется годом. */
export function spanDays(span: Exclude<FamilySpan, 'year'>): string {
  return days(ASK_SPANS.find((each) => each.span === span)?.days ?? 0)
}

/** Подпись кнопки: «Мой 2026», «90 дней». */
export function spanLabel(span: FamilySpan, day: DateStr): string {
  return span === 'year' ? `Мой ${askYear(day)}` : spanDays(span)
}

// ─── Вопросы ───────────────────────────────────────────────────────────────

const YEAR_QUESTION = 'year'

function yearText(year: number): string {
  return (
    `Это мои записи за ${year} год из приложений, которые я веду. Сделай итог — «Мой ${year}». ` +
    'Сначала скажи, что известно: по каждому приложению — за какие месяцы записи есть. ' +
    'Чего нет — не додумывай и на весь год не растягивай. ' +
    'Дальше: главные факты года, у каждого — число и за какие месяцы оно; ' +
    'как менялось по месяцам — только там, где записи есть; ' +
    'лучшее из просмотренного и прочитанного по моим оценкам; ' +
    'что держалось, а что я бросил и когда; что удивило бы меня самого; три предложения на следующий год. ' +
    'Совпадение не называй причиной. Ты не врач: о здоровье — только что записано. ' +
    'В конце предложи оформить итог одной красивой страницей.'
  )
}

const CHANGE: AskQuestion = {
  id: 'change',
  label: 'Что изменилось',
  text:
    'Сравни первую и вторую половину периода по всем приложениям: что изменилось, что с чем совпало по времени, ' +
    'что я забросил, что стоит заметить. Каждый вывод — с числами и днями. ' +
    'Где записей мало или они обрываются — так и скажи. Совпадение не называй причиной. ' +
    'В конце — два-три маленьких шага на ближайшую неделю.',
}

/** Готовые вопросы периода, первый — выбранный при входе. «Итог года» — только у года. */
export function familyQuestions(span: FamilySpan, day: DateStr): readonly AskQuestion[] {
  if (span !== 'year') return [CHANGE]
  return [{ id: YEAR_QUESTION, label: 'Итог года', text: yearText(askYear(day)) }, CHANGE]
}
