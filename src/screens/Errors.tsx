import { useState } from 'react'
import { copyText } from '../shared/ui/deliver.ts'
import { Fold } from '../shared/ui/Fold.tsx'
import { ERRORS_TITLE, errorsBrief, type ErrorGroup, type ErrorItem } from '../view/errors.ts'

/**
 * «Ошибки приложений» в «Сейчас» (Р-58): что сломалось, где и сколько раз.
 * Показывать нечего — блока нет, и «ошибок нет» не говорится: их могли просто
 * не прислать.
 */
export function Errors({ groups, onHide }: { groups: readonly ErrorGroup[]; onHide: (app: string, items: readonly ErrorItem[]) => void }) {
  if (groups.length === 0) return null
  return (
    <Fold id="summary:errors" title={ERRORS_TITLE} summary={errorsBrief(groups)} folded>
      {groups.map(({ app, items }) => (
        <div key={app.id} className="errors__app">
          <h3 className="unit__name">{app.name}</h3>
          <ul className="plain errors__list">
            {items.map((item) => (
              <ErrorRow key={item.kind} item={item} onHide={() => onHide(app.id, [item])} />
            ))}
          </ul>
          {items.length > 1 && (
            <button type="button" className="btn" onClick={() => onHide(app.id, items)}>
              Скрыть все
            </button>
          )}
        </div>
      ))}
    </Fold>
  )
}

function ErrorRow({ item, onHide }: { item: ErrorItem; onHide: () => void }) {
  const [copied, setCopied] = useState<boolean | null>(null)

  return (
    <li>
      <div>{item.message}</div>
      <div className="basis">{item.facts}</div>
      {item.quiet && <div className="basis">на новой сборке не повторялась</div>}
      <div className="row row--wrap errors__actions">
        <button type="button" className="btn" onClick={() => void copyText(item.copy).then(setCopied)}>
          Скопировать для задачи
        </button>
        <button type="button" className="btn" onClick={onHide}>
          Скрыть
        </button>
      </div>
      <div role="status">
        {copied === true && <p className="muted">Скопировано — перечитай, прежде чем публиковать.</p>}
        {copied === false && <p className="muted">Скопировать не вышло — выдели текст ниже вручную.</p>}
      </div>
      {copied === false && <pre className="prompt">{item.copy}</pre>}
    </li>
  )
}
