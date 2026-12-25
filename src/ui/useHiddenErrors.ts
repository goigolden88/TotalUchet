/**
 * Скрытые на этом устройстве ошибки приложений (Р-58): настройка устройства —
 * ни в синхронизацию, ни в файл-копию не идёт. Правила — `view/errors.ts`.
 *
 * Окон бывает два, а база у них одна (Р-59): каждая правка читает отметки
 * заново и дописывает к ним, а не к тому, что помнит окно.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { db } from '../app/core.ts'
import type { App } from '../app/model.ts'
import type { AppErrors } from '../reading/read.ts'
import type { AppState } from '../reading/refresh.ts'
import { cleanHidden, parseHidden, withHidden, type ErrorItem, type HiddenErrors } from '../view/errors.ts'

/** Ключ в `settings` устройства. */
export const HIDDEN_ERRORS_KEY = 'errorsHidden'

type Marked = readonly Pick<ErrorItem, 'marks'>[]

/** Отметки одного окна. `show` зовётся на каждое их изменение; `reload`, `hide` и `clean` идут по очереди. */
export function hiddenMarks(show: (hidden: HiddenErrors) => void) {
  let shown: HiddenErrors = {}
  let queue = Promise.resolve()
  /** Скрытое здесь, но ещё не записанное: не записалось — держится до перезапуска. */
  let unsaved: { app: string; items: Marked }[] = []

  function keep(next: HiddenErrors) {
    shown = next
    show(next)
  }

  async function change(apply: (hidden: HiddenErrors) => HiddenErrors): Promise<void> {
    let stored: HiddenErrors
    try {
      stored = parseHidden(await db.settings.get<unknown>(HIDDEN_ERRORS_KEY))
    } catch {
      // Что в базе, не известно — писать поверх нельзя: там могут быть отметки соседнего окна.
      keep(shown)
      return
    }
    const writing = unsaved.length
    const next = apply(unsaved.reduce((hidden, { app, items }) => withHidden(hidden, app, items), stored))
    keep(next)
    if (next === stored) return
    try {
      await db.settings.set(HIDDEN_ERRORS_KEY, next)
      unsaved = unsaved.slice(writing)
    } catch {
      // Не записалось — скрыто до перезапуска, потом ошибка покажется снова.
    }
  }

  function enqueue(apply: (hidden: HiddenErrors) => HiddenErrors): Promise<void> {
    queue = queue.then(() => change(apply))
    return queue
  }

  return {
    /** Перечитать: соседнее окно могло дописать своё. */
    reload: () => enqueue((hidden) => hidden),
    /** Скрыть — на экране сразу, запись следом. */
    hide(app: string, items: Marked) {
      unsaved.push({ app, items })
      keep(withHidden(shown, app, items))
      return enqueue((hidden) => hidden)
    },
    /** Убрать отметки, которых в файлах этих приложений больше нет. */
    clean: (apps: readonly App[], read: ReadonlyMap<string, { errors?: AppErrors }>) =>
      enqueue((hidden) => cleanHidden(hidden, apps, read, Date.now())),
  }
}

/**
 * Отметки и «Скрыть». `undefined` — ещё не прочитаны. Отметки, которых в
 * прочитанных файлах больше нет, убираются сами. Вернулся в окно — отметки
 * перечитываются.
 */
export function useHiddenErrors(
  apps: readonly App[] | null,
  states: ReadonlyMap<string, AppState>,
): { hiddenErrors: HiddenErrors | undefined; hideErrors: (app: string, items: readonly ErrorItem[]) => void } {
  const [hiddenErrors, setHidden] = useState<HiddenErrors | undefined>(undefined)
  const [marks] = useState(() => hiddenMarks(setHidden))

  useEffect(() => {
    const reload = () => {
      if (document.visibilityState === 'visible') void marks.reload()
    }
    void marks.reload()
    document.addEventListener('visibilitychange', reload)
    // Два окна рядом видны оба: возвращение в одно из них — только `focus`.
    window.addEventListener('focus', reload)
    return () => {
      document.removeEventListener('visibilitychange', reload)
      window.removeEventListener('focus', reload)
    }
  }, [marks])

  // Уборка — один раз на прочитанные файлы: по давно прочитанным ушла бы отметка
  // соседнего окна, которое читало позже.
  const cleaned = useRef(new Map<string, AppErrors>())
  useEffect(() => {
    const fresh = (apps ?? []).filter(({ id }) => {
      const errors = states.get(id)?.errors
      if (!errors || cleaned.current.get(id) === errors) return false
      cleaned.current.set(id, errors)
      return true
    })
    if (fresh.length > 0) void marks.clean(fresh, states)
  }, [apps, states, marks])

  const hideErrors = useCallback((app: string, items: readonly ErrorItem[]) => void marks.hide(app, items), [marks])

  return { hiddenErrors, hideErrors }
}
