import { useLayoutEffect, useMemo } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useToday } from '../shared/ui/useToday.ts'
import { useReading } from '../ui/reading.tsx'
import { useSeen } from '../ui/useSeen.ts'
import { GRAINS, grainFrom, pastView, type PastRow } from '../view/past.ts'
import { FAMILY_TAB, SUMMARY_TAB } from './tabs.ts'

/**
 * «Как было» (Р-51): строка «Сводки» по неделям или месяцам — числами,
 * которые тогда отдало само приложение. Читается только архив устройства:
 * ни сети, ни токена экран не просит. Приложение, зерно и ключ — в адресе.
 */
export function Past() {
  const day = useToday()
  const { apps } = useReading()
  const [params, setParams] = useSearchParams()
  const id = params.get('app') ?? ''
  const key = params.get('key') ?? ''
  const grain = grainFrom(params.get('grain'))
  const seen = useSeen(id)
  const view = useMemo(() => (seen ? pastView(seen, key, grain, day) : null), [seen, key, grain, day])

  // На «Сводке» строку нажимают где угодно, а ряд читают с начала. Скобки нужны:
  // новый Chrome возвращает из `scrollTo` обещание, а React счёл бы его уборкой.
  useLayoutEffect(() => {
    window.scrollTo(0, 0)
  }, [])

  if (!apps || !seen) return null
  const app = apps.find((each) => each.id === id)

  if (!app || !view) {
    return (
      <div className="past">
        <header className="screen-head">
          <h1>Как было</h1>
        </header>
        <p className="stub">
          Строка не нашлась: ссылка старая, приложение убрано во вкладке «{FAMILY_TAB.name}» или его срезов на этом
          устройстве ещё нет. Вернись на вкладку <Link to={SUMMARY_TAB.to}>«{SUMMARY_TAB.name}»</Link> и нажми на строку
          там.
        </p>
      </div>
    )
  }

  return (
    <div className="past">
      <header className="screen-head">
        <h1>{view.label}</h1>
        <p className="muted">{app.name} — как было</p>
      </header>

      <div className="switch" role="group" aria-label="Отрезки">
        {GRAINS.map((item) => (
          <button
            key={item.id}
            type="button"
            className={item.id === grain ? 'switch__btn switch__btn--on' : 'switch__btn'}
            aria-pressed={item.id === grain}
            onClick={() => setParams({ app: id, grain: item.id, key }, { replace: true })}
          >
            {item.label}
          </button>
        ))}
      </div>
      <p className="muted">Числа — как их посчитало приложение тогда. Правки задним числом сюда не попадают.</p>

      <ul className="plain metrics">
        {view.rows.map((row) => (
          <PastItem key={row.from} row={row} />
        ))}
      </ul>
    </div>
  )
}

/** Отрезок ряда — тем же видом, что строка «Сводки»; вместо подписи — даты. */
function PastItem({ row }: { row: PastRow }) {
  return (
    <li className="metric">
      <div className="metric__row">
        <span>{row.dates}</span>
        <span className={row.value.muted ? 'metric__value muted' : 'metric__value'}>{row.value.text}</span>
      </div>
      {row.note && <div className="metric__past">{row.note}</div>}
      {row.bar !== null && (
        <div className="bar" aria-hidden="true">
          <div className="bar__fill" style={{ width: `${row.bar * 100}%` }} />
        </div>
      )}
      {row.basis && <div className="basis">{row.basis}</div>}
    </li>
  )
}
