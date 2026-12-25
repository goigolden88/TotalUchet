/**
 * Скрытые на этом устройстве ошибки приложений (Р-58): настройка устройства —
 * ни в синхронизацию, ни в файл-копию не идёт. Правила — `view/errors.ts`.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { db } from '../app/core.ts'
import type { App } from '../app/model.ts'
import type { AppState } from '../reading/refresh.ts'
import { cleanHidden, parseHidden, withHidden, type ErrorItem, type HiddenErrors } from '../view/errors.ts'

/** Ключ в `settings` устройства. */
const HIDDEN_ERRORS_KEY = 'errorsHidden'

/**
 * Отметки и «Скрыть». `undefined` — ещё не прочитаны. Отметки, которых в
 * прочитанных файлах больше нет, убираются сами. Не записалось — скрыто до
 * перезапуска, потом ошибка покажется снова.
 */
export function useHiddenErrors(
  apps: readonly App[] | null,
  states: ReadonlyMap<string, AppState>,
): { hiddenErrors: HiddenErrors | undefined; hideErrors: (app: string, items: readonly ErrorItem[]) => void } {
  const [hiddenErrors, setHidden] = useState<HiddenErrors | undefined>(undefined)
  // Два быстрых нажатия: второе дописывает к первому, а не к тому, что было на экране.
  const latest = useRef<HiddenErrors>({})

  const keep = useCallback((next: HiddenErrors) => {
    latest.current = next
    setHidden(next)
  }, [])

  const save = useCallback(
    (next: HiddenErrors) => {
      keep(next)
      db.settings.set(HIDDEN_ERRORS_KEY, next).catch(() => undefined)
    },
    [keep],
  )

  useEffect(() => {
    let alive = true
    db.settings.get<unknown>(HIDDEN_ERRORS_KEY).then(
      (value) => alive && keep(parseHidden(value)),
      () => alive && keep({}),
    )
    return () => {
      alive = false
    }
  }, [keep])

  useEffect(() => {
    if (!apps || !hiddenErrors) return
    const next = cleanHidden(hiddenErrors, apps, states, Date.now())
    if (next !== hiddenErrors) save(next)
  }, [apps, states, hiddenErrors, save])

  const hideErrors = useCallback((app: string, items: readonly ErrorItem[]) => save(withHidden(latest.current, app, items)), [save])

  return { hiddenErrors, hideErrors }
}
