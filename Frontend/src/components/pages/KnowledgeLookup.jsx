import { useEffect, useState } from 'react'
import api from '../../api/axios'

export default function KnowledgeLookup({ attachedDocs, onAttach }) {
  const [enabled, setEnabled] = useState(false)
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState([])
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    api.get('/documents/knowledge/enabled', { signal: controller.signal })
      .then(response => setEnabled(response.data === true))
      .catch(() => {})
    return () => controller.abort()
  }, [])

  async function submit(event) {
    event.preventDefault()
    if (!query.trim() || busy) return
    setBusy(true)
    setHits([])
    setMessage('')
    try {
      const { data } = await api.post('/documents/knowledge/search', { text: query.trim() }, { timeout: 60000 })
      setHits(data)
      if (!data.length) setMessage('열람 가능한 색인 문서에서 결과를 찾지 못했습니다.')
    } catch {
      setMessage('자료 검색 서버에 연결할 수 없습니다. 잠시 후 다시 시도하세요.')
    } finally {
      setBusy(false)
    }
  }

  if (!enabled) return null
  return (
    <details>
      <summary>과거 업무자료 검색</summary>
      <form onSubmit={submit}>
        <input aria-label="찾으려는 업무 내용" placeholder="예: 작년 전산실 정기점검 결과"
          maxLength={500} value={query} disabled={busy} onChange={event => setQuery(event.target.value)} />
        <button type="submit" disabled={busy || !query.trim()}>{busy ? '검색 중…' : '검색'}</button>
      </form>
      <p role="status">{message}</p>
      {hits.map(hit => {
        const attached = attachedDocs.some(doc => doc.docId === hit.docId)
        return <article key={hit.docId}>
          <strong>{hit.title}</strong>
          <p>{hit.excerpt}</p>
          <button type="button" disabled={attached} onClick={() => onAttach(hit)}>
            {attached ? '참조 문서에 추가됨' : '참조 문서로 추가'}
          </button>
        </article>
      })}
    </details>
  )
}
