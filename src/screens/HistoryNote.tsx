/** Дочитываются ли прежние недели и почему не вышло — одними словами на «Линии» и в «Как было» (Р-52, Р-56). */
export function HistoryNote({ reading, failed }: { reading: boolean; failed: { text: string; isOffline: boolean } | null }) {
  return (
    <>
      {reading && (
        <p className="muted" role="status">
          Дочитываю прежние недели…
        </p>
      )}
      {failed && (
        <p className={failed.isOffline ? 'history__failed muted' : 'history__failed error'}>Прежние недели не дочитаны: {failed.text}</p>
      )}
    </>
  )
}
