/**
 * Связка на экране (Р-17, Р-19, Р-20): строки разных приложений рядом.
 *
 * Только раскладка: значения и основания — те же функции, что у блока
 * приложения, по одному за раз. Между строками ничего не считается — ни
 * суммы, ни разности, ни доли (Я-15). Отсутствие строки не толкуется (Я-21):
 * сказано, где её нет, а не почему.
 */

import { rowId } from '../app/bundles.ts'
import type { App, Bundle, BundleRow } from '../app/model.ts'
import { isCalm, stateLine, type AppState } from '../reading/refresh.ts'
import { HOLE } from './past.ts'
import { findPeriod, freshness, isOld, type ScreenPeriod } from './periods.ts'
import { rowChoices, type RowChoice } from './rows.ts'
import { dayWithYear, formatValue, type ValueText } from './values.ts'

/** Подписи по архиву: id приложения → ключ → подпись. */
export type ArchiveLabels = ReadonlyMap<string, ReadonlyMap<string, string>>

/** Подпись строки: из последнего среза, иначе из архива, иначе — сам ключ. */
function labelOf(key: string, choices: readonly RowChoice[], archive: ReadonlyMap<string, string> | undefined): string {
  return choices.find((choice) => choice.key === key)?.label ?? archive?.get(key) ?? key
}

export type BundleRowView =
  | { kind: 'value'; key: string; label: string; value: ValueText; basis: string }
  /** Строки нет. `fix` — нет ни в одном отрезке среза: пора поправить связку. */
  | { kind: 'absent'; key: string; text: string; fix: boolean }

export type BundleAppView = {
  app: App
  /** «посчитано ДД.ММ · по записям по ДД.ММ»; среза нет — пусто. */
  fresh: string
  /** Идёт отрезок или закончился недосчитанным (Р-39); досчитан — пусто. Место — сразу под свежестью. */
  going: string
  /** Строка над строками: состояние чтения, «не известно» отрезка — или пусто. */
  notes: { text: string; calm: boolean }[]
  rows: BundleRowView[]
}

/**
 * Связка на отрезке экрана — по приложениям в порядке человека. Строки
 * убранного приложения не показываются: его на экране нет (Р-20).
 */
export function bundleView(
  bundle: Bundle,
  apps: readonly App[],
  states: ReadonlyMap<string, AppState>,
  screen: ScreenPeriod,
  archive: ArchiveLabels,
): BundleAppView[] {
  const views: BundleAppView[] = []
  for (const app of apps) {
    const keys = bundle.rows.filter((row) => row.app === app.id).map((row) => row.key)
    if (keys.length === 0) continue
    views.push(appView(app, keys, states.get(app.id), screen, archive.get(app.id)))
  }
  return views
}

function appView(
  app: App,
  keys: readonly string[],
  state: AppState | undefined,
  screen: ScreenPeriod,
  archive: ReadonlyMap<string, string> | undefined,
): BundleAppView {
  const view: BundleAppView = { app, fresh: '', going: '', notes: [], rows: [] }
  if (!state) {
    view.notes.push({ text: '…', calm: true })
    return view
  }
  const line = stateLine(state, screen.today)
  if (line) view.notes.push({ text: line, calm: isCalm(state) })

  const old = isOld(screen)
  const summary = state.seen?.summary
  if (!summary) {
    if (old && !line) view.notes.push({ text: HOLE[screen.grain].one, calm: true })
    return view
  }
  view.fresh = freshness(summary, screen.today)

  const choices = rowChoices(summary)
  const inSlice = new Set(choices.map((choice) => choice.key))
  const wanted = new Set(keys)
  const shown = new Set<string>()

  const period = findPeriod(summary, screen)
  if (!period.found) view.notes.push({ text: period.text, calm: true })
  else {
    view.going = period.going
    if ('unknown' in period.period.metrics) view.notes.push({ text: formatValue(period.period.metrics).text, calm: true })
    else {
      // Порядок хозяина, а не порядок выбора.
      for (const metric of period.period.metrics) {
        if (!wanted.has(metric.key)) continue
        shown.add(metric.key)
        view.rows.push({ kind: 'value', key: metric.key, label: metric.label, value: formatValue(metric.value), basis: metric.basis })
      }
    }
  }

  // Отрезок, которого нет, или «не известно» целиком уже сказаны строкой выше —
  // «нет за этот отрезок» у каждой строки их бы повторило. Нет нигде — говорится всегда,
  // кроме старого отрезка (Р-54): строка могла появиться позже, и связка верна.
  const periodSaid = !period.found || 'unknown' in period.period.metrics
  for (const key of keys) {
    if (shown.has(key)) continue
    const label = labelOf(key, choices, archive)
    if (!inSlice.has(key) && !old) {
      view.rows.push({
        kind: 'absent',
        key,
        text: `${label} — в срезе от ${dayWithYear(summary.computedOn, screen.today)} этой строки нет ни в одном отрезке`,
        fix: true,
      })
    } else if (!periodSaid) {
      view.rows.push({ kind: 'absent', key, text: `${label} — нет в срезе за этот отрезок`, fix: false })
    }
  }
  return view
}

/** Итог у свёрнутой связки — имена приложений, без чисел (Р-19). */
export function bundleBrief(bundle: Bundle, apps: readonly App[]): string {
  const names = apps.filter((app) => bundle.rows.some((row) => row.app === app.id)).map((app) => app.name)
  return names.length === 0 ? 'строк нет' : names.join(' · ')
}

/** Есть ли в связке строка, которой нет ни в одном отрезке последнего среза. */
export function needsFix(views: readonly BundleAppView[]): boolean {
  return views.some((view) => view.rows.some((row) => row.kind === 'absent' && row.fix))
}

// ─── Форма связки (Р-21) ───────────────────────────────────────────────────

/** Строка в форме: можно ли выбрать и что о ней сказать. */
export type RowOption = {
  row: BundleRow
  label: string
  /** Имя другой связки, где строка уже лежит; `null` — свободна. */
  taken: string | null
  /** Строка этой связки, которой нет в последнем срезе (Р-20). */
  missing: boolean
}

export type AppOptions = {
  app: App
  options: RowOption[]
  /** Среза нет — выбрать нечего: почему. */
  note: string
}

export type FormOptions = {
  apps: AppOptions[]
  /** Строки этой связки у приложений, убранных из «Семьи» (Р-20). */
  removed: RowOption[]
}

/** Строка, которую форма держит, что бы ни стало со срезом. `label` — подпись, с которой её отметили. */
export type OwnRow = BundleRow & { label?: string }

/**
 * Что показать в форме: строки последних срезов по приложениям в порядке
 * человека, в порядке хозяина. Строки связки и отмеченные в форме (Р-59),
 * которых в срезе нет, — следом, с пометкой; строки убранных приложений —
 * отдельно. Повтор в `own` — одна строка.
 */
export function formOptions(
  own: readonly OwnRow[],
  apps: readonly App[],
  states: ReadonlyMap<string, AppState>,
  archive: ArchiveLabels,
  taken: ReadonlyMap<string, string>,
): FormOptions {
  const option = (row: BundleRow, label: string, missing: boolean): RowOption => ({
    row: { app: row.app, key: row.key },
    label,
    taken: taken.get(rowId(row)) ?? null,
    missing,
  })
  const kept = [...new Map(own.map((row) => [rowId(row), row])).values()]
  /** Подпись строки, которой в срезе нет: из архива, с какой отметили, иначе — ключ. */
  const lostLabel = ({ app, key, label }: OwnRow) => archive.get(app)?.get(key) ?? label ?? key

  const result: FormOptions = { apps: [], removed: [] }
  for (const app of apps) {
    const summary = states.get(app.id)?.seen?.summary
    const choices = summary ? rowChoices(summary) : []
    const options = choices.map((choice) => option({ app: app.id, key: choice.key }, choice.label, false))
    const listed = new Set(choices.map((choice) => choice.key))
    for (const row of kept) {
      if (row.app !== app.id || listed.has(row.key)) continue
      options.push(option(row, lostLabel(row), true))
    }
    result.apps.push({ app, options, note: summary ? '' : 'среза ещё не видели — выбрать нечего' })
  }

  const live = new Set(apps.map((app) => app.id))
  for (const row of kept) {
    if (!live.has(row.app)) result.removed.push(option(row, lostLabel(row), false))
  }
  return result
}
