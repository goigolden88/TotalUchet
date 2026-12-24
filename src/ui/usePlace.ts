/**
 * Прокрутка «Линии» и экранов, которые открывают нажатием (Р-51, Р-54, Р-55): вошли — с начала,
 * вернулись «Назад» — на то же место. Сам браузер места не вернёт: содержимое
 * приходит из базы уже после перехода, и прокручивать ему ещё нечего.
 *
 * Место помнится на запись истории, пока открыто приложение.
 */

import { useLayoutEffect, useRef } from 'react'
import { useLocation, useNavigationType } from 'react-router-dom'

const places = new Map<string, number>()

/** `ready` — содержимое экрана уже на месте. */
export function usePlace(ready: boolean): void {
  const { key } = useLocation()
  const type = useNavigationType()
  const target = useRef(type === 'POP' ? (places.get(key) ?? 0) : 0)
  const isSet = useRef(false)

  // Скобки нужны: новый Chrome возвращает из `scrollTo` обещание, а React счёл бы его уборкой.
  useLayoutEffect(() => {
    if (isSet.current) return
    window.scrollTo(0, target.current)
    isSet.current = ready
  }, [ready])

  // Не `useEffect`: его уборка бывает позже, чем новый экран прокрутит окно
  // к началу, и место прежнего экрана затиралось бы нулём.
  useLayoutEffect(() => {
    if (!ready) return
    const save = () => {
      places.set(key, window.scrollY)
    }
    window.addEventListener('scroll', save, { passive: true })
    return () => window.removeEventListener('scroll', save)
  }, [key, ready])
}
