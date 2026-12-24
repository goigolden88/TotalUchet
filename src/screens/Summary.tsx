import { useMemo } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { askHref, spanLabel } from '../ask/span.ts'
import { CHANGES } from '../changes.ts'
import { formatDateLong, formatPeriod } from '../shared/core/dates.ts'
import { WhatsNew } from '../shared/screens/WhatsNew.tsx'
import { Fold } from '../shared/ui/Fold.tsx'
import { useWhatsNew } from '../shared/screens/useWhatsNew.ts'
import { useToday } from '../shared/ui/useToday.ts'
import { useBase } from '../ui/useBase.ts'
import { useArchiveLabels, useBundles } from '../ui/useBundles.ts'
import { useReadOnOpen } from '../ui/reading.tsx'
import { useTitle } from '../ui/useTitle.ts'
import { calls, callsBrief, noCallsText, STALE_TITLE, staleBrief, type CallItem } from '../view/attention.ts'
import { choiceFrom, CHOICES, screenPeriod } from '../view/periods.ts'
import { latestOf, pictureNow } from '../view/picture.ts'
import { NoApps, PeriodBlocks } from './Blocks.tsx'
import { Head } from './Head.tsx'
import { NoToken } from './NoToken.tsx'

/**
 * «Сводка» — главный экран (Р-04, Р-06). Сверху «Зовут», ниже — отрезок
 * переключателем, связки (Р-19) и приложения: живые — блоками, пустые
 * и спящие — одним свёрнутым блоком на группу (Р-45). Показывает, а не досчитывает
 * (Я-15): строки — в порядке хозяина, значение — одно за раз. У строки серии —
 * полоса под ней, на её месте (Р-35). Всё под переключателем — `PeriodBlocks`,
 * общее с «Экраном периода» (Р-54).
 *
 * «Зовут» и блоки приложений сворачиваются; у свёрнутого — итог рядом
 * с заголовком. Пункты давних срезов — отдельно, в «Давно не проверялось» (Р-42).
 *
 * Чтение — общее с «Семьёй» (Р-13): сразу — последние увиденные срезы
 * из архива; затем каждое приложение читается само по себе, ошибка одного
 * не трогает остальных (Р-05). Читается при открытии, при возвращении
 * в приложение (Р-40) и кнопкой «Обновить», в фоне — нет.
 */
export function Summary() {
  const title = useTitle()
  const day = useToday()
  const base = useBase()
  const whatsNew = useWhatsNew(base, CHANGES)
  const { apps, token, states, reading, refresh } = useReadOnOpen()
  const bundles = useBundles()
  const labels = useArchiveLabels(bundles)

  // Отрезок — в адресе: «Назад» с «Как было» возвращает к тому же (Р-51).
  const [params, setParams] = useSearchParams()
  const choice = choiceFrom(params.get('period'))

  const screen = screenPeriod(choice, day)
  const latest = useMemo(() => latestOf(states), [states])
  const calling = apps ? calls(apps, latest, day) : null

  return (
    <>
      <Head title={title}>
        <p className="muted">{formatDateLong(day)}</p>
      </Head>

      {whatsNew.show.length > 0 && <WhatsNew changes={whatsNew.show} onDone={whatsNew.dismiss} />}

      {token === null && <NoToken />}

      {apps?.length === 0 && <NoApps />}

      {token && apps && apps.length > 0 && (
        <div className="row refresh">
          <button type="button" className="btn" onClick={refresh} disabled={reading > 0}>
            {reading > 0 ? 'Читаю…' : 'Обновить'}
          </button>
        </div>
      )}

      {token && apps && apps.length > 0 && (
        <Fold id="summary:ask" title="Спросить ИИ">
          <p className="muted">Записи приложений за период — одним файлом вместе с вопросом.</p>
          <div className="row row--wrap">
            <Link className="btn" to={askHref('year')}>
              {spanLabel('year', day)}
            </Link>
            <Link className="btn" to={askHref('quarter')}>
              За {spanLabel('quarter', day)}
            </Link>
          </div>
        </Fold>
      )}

      {calling?.anySeen && (
        <Fold id="summary:calls" title="Зовут" summary={callsBrief(calling)}>
          {calling.groups.length === 0 ? (
            <p className="muted">{noCallsText(calling)}</p>
          ) : (
            calling.groups.map((group) => (
              <div key={group.app.id} className="calls__app">
                <h3 className="unit__name">{group.app.name}</h3>
                <CallItems items={group.items} />
              </div>
            ))
          )}
          {calling.stale.length > 0 && (
            <div className="calls__stale">
              <Fold id="summary:calls:stale" title={STALE_TITLE} summary={staleBrief(calling.stale)} sub>
                {calling.stale.map((group) => (
                  <div key={group.app.id} className="calls__app">
                    <h4 className="unit__name">
                      {group.app.name} · посчитано {group.computedOn}
                    </h4>
                    <CallItems items={group.items} />
                  </div>
                ))}
              </Fold>
            </div>
          )}
        </Fold>
      )}

      {apps && apps.length > 0 && (
        <>
          <div className="switch" role="group" aria-label="Отрезок">
            {CHOICES.map((item) => (
              <button
                key={item.id}
                type="button"
                className={item.id === choice ? 'switch__btn switch__btn--on' : 'switch__btn'}
                aria-pressed={item.id === choice}
                onClick={() => setParams({ period: item.id }, { replace: true })}
              >
                {item.label}
              </button>
            ))}
          </div>
          <p className="muted period">{formatPeriod(screen)}</p>

          <PeriodBlocks
            picture={pictureNow(apps, states, screen, { reading, noToken: token === null })}
            screen={screen}
            apps={apps}
            bundles={bundles}
            labels={labels}
          />
        </>
      )}
    </>
  )
}

/** Пункты одного приложения — одним видом у свежего среза и у давнего (Р-42). */
function CallItems({ items }: { items: readonly CallItem[] }) {
  return (
    <ul className="plain">
      {items.map((item) => (
        <li key={item.key} className="call">
          <div className="call__head">
            <span>
              {item.label}
              {item.count && <strong> · {item.count}</strong>}
              <span className="muted"> · {item.day}</span>
            </span>
            <a href={item.href} target="_blank" rel="noopener">
              открыть
            </a>
          </div>
          <div className="basis">{item.basis}</div>
        </li>
      ))}
    </ul>
  )
}
