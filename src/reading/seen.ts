/**
 * Архив увиденных срезов (Р-08) — хранилище `seen`.
 *
 * Последний увиденный срез приложения — запись с наибольшим `computedOn`:
 * по нему «Сводка» работает без сети (Р-05). Записи удалённого приложения
 * остаются — это история.
 *
 * Планы вперёд (`summary.ahead`) — только у самого свежего дня (Р-53).
 */

import { db } from '../app/core.ts'
import { seenId, type Seen } from '../app/model.ts'
import { stampAfter, type DateStr } from '../shared/core/dates.ts'
import type { Summary } from '../shared/core/summary.ts'
import { labelsFrom } from '../view/rows.ts'

/** Последний увиденный срез приложения; не видели — `undefined`. */
export async function lastSeen(app: string): Promise<Seen | undefined> {
  const all = await db.getByIndex('seen', 'app', app)
  let latest: Seen | undefined
  for (const one of all) {
    if (!latest || one.computedOn > latest.computedOn) latest = one
  }
  return latest
}

/** Весь архив приложения — для «Как было» (Р-51); порядок не обещан. */
export function allSeen(app: string): Promise<Seen[]> {
  return db.getByIndex('seen', 'app', app)
}

/** Последние увиденные срезы всех приложений: id приложения → запись. */
export async function lastSeenAll(apps: readonly string[]): Promise<Map<string, Seen>> {
  const found = new Map<string, Seen>()
  for (const app of apps) {
    const seen = await lastSeen(app)
    if (seen) found.set(app, seen)
  }
  return found
}

/**
 * Новый срез — в архив. Тот же день расчёта — та же запись: позднее
 * прочтение её перезаписывает (Р-08).
 */
export async function remember(app: string, sha: string, summary: Summary, readAt: string): Promise<Seen> {
  return db.put('seen', {
    id: seenId(app, summary.computedOn),
    updatedAt: readAt,
    app,
    computedOn: summary.computedOn,
    readAt,
    sha,
    summary,
  })
}

/**
 * Срез из истории (Р-52) — в архив, если за этот день расчёта записи ещё нет;
 * есть — она не трогается. В архиве уже есть день позже — срез ложится сразу
 * без планов вперёд (Р-53); смотрим базу перед самой записью: недели читаются
 * по нескольку разом.
 */
export async function rememberMissing(app: string, sha: string, summary: Summary, readAt: string): Promise<void> {
  if (await db.get('seen', seenId(app, summary.computedOn))) return
  const latest = 'ahead' in summary ? await lastSeen(app) : undefined
  const isPast = latest !== undefined && latest.computedOn > summary.computedOn
  await remember(app, sha, isPast ? withoutAhead(summary) : summary, readAt)
}

/** Срез без планов вперёд: ключа нет вовсе, остальное как было. */
function withoutAhead(summary: Summary): Summary {
  const { ahead: _ahead, ...rest } = summary
  return rest
}

/**
 * Запись архива без планов вперёд (Р-53). `updatedAt` — прежний плюс миллисекунда,
 * а не «сейчас»: такая запись побеждает только ту же самую версию. Более позднее
 * прочтение того же дня с другого устройства остаётся сильнее, а два устройства,
 * вырезавшие порознь, получают одинаковое.
 */
export function cutAhead(seen: Seen): Seen {
  return { ...seen, updatedAt: stampAfter(seen.updatedAt, seen.updatedAt), summary: withoutAhead(seen.summary) }
}

/**
 * Пришёл срез дня `computedOn` — у прежних дней приложения планы вперёд
 * вырезаются (Р-53). Сам этот день и более поздние не трогаются, записи без
 * планов — тоже: иначе каждый день уезжал бы весь архив.
 *
 * `merge`, а не `put`: `put` поставил бы «сейчас» и затёр бы ещё не доехавшие
 * вечерние числа другого устройства.
 */
export async function forgetOldAhead(app: string, computedOn: DateStr): Promise<void> {
  const old = (await allSeen(app)).filter((one) => one.computedOn < computedOn && 'ahead' in one.summary)
  await db.merge('seen', old.map(cutAhead), 'imported')
}

/** Отпечаток тот же — срез прежний, но проверен сейчас: новый `readAt` (Р-11). */
export async function confirm(seen: Seen, readAt: string): Promise<Seen> {
  return db.put('seen', { ...seen, readAt })
}

/**
 * Подписи строк по архиву — для строк связки, которых в последнем срезе нет
 * (Р-20): id приложения → ключ → подпись из самого позднего среза, где была.
 */
export async function archiveLabels(apps: readonly string[]): Promise<Map<string, Map<string, string>>> {
  const labels = new Map<string, Map<string, string>>()
  for (const app of new Set(apps)) labels.set(app, labelsFrom(await db.getByIndex('seen', 'app', app)))
  return labels
}
