import { useState } from 'react'
import { FiArrowUp, FiFileText, FiZap } from 'react-icons/fi'
import api from '../../api/axios'
import '../../style/ax-workspace.css'

export default function KnowledgeLookup({ busy, onSave }) {
  const [query, setQuery] = useState('')
  const [result, setResult] = useState(null)
  const [answer, setAnswer] = useState('')
  const [working, setWorking] = useState(false)
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState('')

  async function submit(event) {
    event.preventDefault()
    if (working || !query.trim()) return
    setWorking(true)
    setResult(null)
    setAnswer('')
    setNotice('')
    try {
      const { data } = await api.post('/documents/knowledge/assist', { text: query.trim() }, { timeout: 220000 })
      setResult(data)
      setAnswer(data.answer)
    } catch (error) {
      setResult(error.response?.data ?? null)
      setNotice('AI 요청을 완료하지 못했습니다. 잠시 후 다시 시도하세요.')
    } finally {
      setWorking(false)
    }
  }

  async function save() {
    setSaving(true)
    setNotice('')
    try {
      await onSave({ mode: 'reviewed-draft', outputFormat: 'docx', prompt: answer, attachedDocIds: [] })
      setNotice('문서함에 Word 문서를 저장했습니다.')
    } catch {
      setNotice('Word 문서를 저장하지 못했습니다. 문안은 그대로 편집할 수 있습니다.')
    } finally {
      setSaving(false)
    }
  }

  return <section className="ax-workspace" aria-label="AIP 문서 도우미">
    <header className="ax-heading"><FiZap aria-hidden="true" /><h2>AIP 문서 도우미</h2></header>
    <form className="ax-command" onSubmit={submit}>
      <textarea aria-label="AI에게 요청할 업무" maxLength={500} rows={2} value={query} disabled={working || saving}
        placeholder="지난 전산실 점검 결과를 찾아서 이번 회차 공지 초안을 작성해 줘"
        onChange={event => setQuery(event.target.value)} />
      <button type="submit" disabled={working || saving || !query.trim()} aria-label="AI 요청 보내기">
        <FiArrowUp aria-hidden="true" />
      </button>
    </form>
    {working && <p role="status">업무 자료를 확인하고 답변을 작성 중입니다…</p>}
    {notice && <p role="status">{notice}</p>}
    {result && <div className="ax-results">
      <div>
        <h3>답변 및 문안</h3>
        {result.answer && <>
          <textarea aria-label="검토할 AI 답변" rows={9} maxLength={32000} value={answer}
            onChange={event => setAnswer(event.target.value)} />
          <button type="button" className="ax-save" disabled={busy || saving || !answer.trim() || answer.length > 32000} onClick={save}>
            {saving ? '저장 중…' : 'Word 문서로 저장'}
          </button>
        </>}
      </div>
      <aside>
        <h3>참고 자료</h3>
        {result.sourceStatus === 'disabled' && <p>의미 검색이 꺼져 있어 제목·본문 검색으로 확인했습니다.</p>}
        {result.sourceStatus === 'unavailable' && <p>의미 검색에 연결하지 못해 제목·본문 검색으로 확인했습니다.</p>}
        {result.sources && !result.sources.length && <p>검색된 자료가 없습니다.</p>}
        {result.sources?.map(source => <details key={source.docId}>
          <summary><FiFileText aria-hidden="true" /> {source.title} · #{source.docId}</summary>
          <p>{source.excerpt || '제목이 일치합니다. 검색 가능한 본문이 없습니다.'}</p>
        </details>)}
      </aside>
    </div>}
  </section>
}
