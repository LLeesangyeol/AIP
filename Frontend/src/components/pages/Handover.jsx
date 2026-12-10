import { useState } from 'react'
import { FiCalendar, FiCheckSquare, FiClipboard, FiFileText } from 'react-icons/fi'
import api from '../../api/axios'
import { getDepartmentDocuments, getMyDocuments } from '../../api/documentApi'
import { getPendingInbox, searchApprovals } from '../../api/approvalApi'
import { getSchedules } from '../../api/scheduleApi'
import { useAiGeneration } from '../../contexts/useAiGeneration'
import '../../style/ax-workspace.css'

const todayInKorea = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(new Date())
const dateOf = value => value?.slice(0, 10) || ''
const normalize = text => (text || '').toLowerCase().replace(/\s+/g, '')
const unique = (rows, key) => [...new Map(rows.map(row => [row[key], row])).values()]

function dateShift(today, days) {
  const date = new Date(today + 'T00:00:00Z')
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

async function listPages(load, params) {
  const size = 50
  const maxPages = 5
  const rows = []
  for (let page = 0; page < maxPages; page++) {
    const response = await load({ ...params, page, size })
    const result = response.data.data
    rows.push(...result.content)
    if (page + 1 >= result.totalPages || result.content.length < size) return { rows, partial: false }
  }
  return { rows, partial: true }
}

export default function Handover({ onSubPageChange }) {
  const today = todayInKorea()
  const [keyword, setKeyword] = useState('')
  const [from, setFrom] = useState(() => dateShift(today, -90))
  const [to, setTo] = useState(() => dateShift(today, 30))
  const [result, setResult] = useState(null)
  const [draft, setDraft] = useState('')
  const [notice, setNotice] = useState('')
  const [phase, setPhase] = useState('')
  const { isGenerating, startGeneration } = useAiGeneration()

  async function create(event) {
    event.preventDefault()
    if (phase || !keyword.trim() || !from || !to || from > to) return
    const term = keyword.trim()
    setDraft('')
    setResult(null)
    setNotice('')
    setPhase('자료 조회 중')
    try {
      const results = await Promise.allSettled([
        listPages(getMyDocuments, { keyword: term }),
        listPages(getDepartmentDocuments, { keyword: term }),
        listPages(searchApprovals, { keyword: term, status: 'IN_PROGRESS' }),
        listPages(getPendingInbox, {}),
        getSchedules({ startDate: from, endDate: to }),
      ])
      const labels = ['내 문서', '부서 문서', '진행 결재', '내 결재 대기함', '일정']
      const warnings = results.flatMap((entry, i) => entry.status === 'rejected'
        ? [labels[i] + ' 조회 실패'] : entry.value.partial ? [labels[i] + ' 처음 250건까지 조회'] : [])
      const pages = index => results[index].value?.rows || []
      const inRange = date => date && date >= from && date <= to
      const matches = text => normalize(text).includes(normalize(term))
      const documents = unique([...pages(0), ...pages(1)], 'docId').filter(row => inRange(dateOf(row.createdAt)))
      const progress = pages(2).filter(row => inRange(dateOf(row.createdAt)))
      const pending = pages(3).filter(row => matches(row.title) && inRange(dateOf(row.createdAt)))
      const upcoming = (results[4].value?.data?.data || []).filter(row =>
        row.endDate >= today && !row.isCompleted && matches(row.title + ' ' + (row.description || '')))
      const sections = [
        { label: '관련 업무 문서', Icon: FiFileText, failed: results.slice(0, 2).every(row => row.status === 'rejected'),
          entries: documents.map(row => '#' + row.docId + ' · ' + dateOf(row.createdAt) + ' · ' + row.title) },
        { label: '진행 중인 결재', Icon: FiClipboard, failed: results[2].status === 'rejected', page: 'esignature',
          entries: progress.map(row => '#' + row.id + ' · ' + dateOf(row.createdAt) + ' · ' + row.title) },
        { label: '예정된 일정', Icon: FiCalendar, failed: results[4].status === 'rejected', page: 'calendar',
          entries: upcoming.map(row => '#' + row.id + ' · ' + row.startDate + (row.endDate !== row.startDate ? ' ~ ' + row.endDate : '') + ' · ' + row.title) },
        { label: '내 미처리 결재', Icon: FiCheckSquare, failed: results[3].status === 'rejected', page: 'esignature-waiting',
          entries: pending.map(row => '#' + row.id + ' · ' + dateOf(row.createdAt) + ' · ' + row.title) },
      ]
      setResult({ term, from, to, warnings, sections })
      if (!sections.some(section => section.entries.length)) {
        setNotice('요약할 업무 기록을 확인하지 못했습니다. 업무명과 조회 기간을 확인하세요.')
        return
      }

      const heading = '업무 인수인계서 · ' + term + '\n조회 기간 ' + from + ' ~ ' + to + '\n\n'
      const records = sections.map(section => section.label + '\n' +
        (section.entries.slice(0, 12).join('\n') || (section.failed ? '[조회 실패 · 확인 필요]' : '조회 결과 없음')))
      setDraft(heading + records.join('\n\n') + (warnings.length ? '\n\n조회 상태 · ' + warnings.join(' · ') : ''))
      setPhase('AI 인수인계서 작성 중')
      const context = JSON.stringify({
        업무: term, 기간: [from, to], 조회상태: warnings,
        문서근거: documents.slice(0, 6).map(row => ({
          문서: row.docId, 발췌: (row.aiSummary || row.originalContent || '').trim().slice(0, 350),
        })),
        자료: sections.map(section => ({
          구분: section.label, 조회건수: section.entries.length,
          기록: section.entries.slice(0, 12).map(entry => entry.slice(0, 240)),
        })),
      })
      const { data } = await api.post('/documents/knowledge/handover-summary', { context }, { timeout: 190000 })
      setDraft(heading + data.answer.trim() + '\n\n조회한 자료\n' + records.join('\n\n') +
        (warnings.length ? '\n\n조회 상태 · ' + warnings.join(' · ') : ''))
    } catch {
      setNotice('AI 요약을 작성하지 못했습니다. 조회된 기록으로 만든 초안을 검토할 수 있습니다.')
    } finally {
      setPhase('')
    }
  }

  async function save() {
    if (phase || isGenerating || !draft.trim() || draft.length > 32000) return
    setPhase('Word 저장 중')
    setNotice('')
    try {
      await startGeneration({ mode: 'reviewed-draft', outputFormat: 'docx', prompt: draft, attachedDocIds: [] })
      setNotice('인수인계서를 문서함에 저장했습니다.')
    } catch {
      setNotice('저장에 실패했습니다. 문안은 계속 편집할 수 있습니다.')
    } finally {
      setPhase('')
    }
  }

  return <main className="ax-page">
    <section className="ax-workspace ax-handover" aria-labelledby="handover-heading">
      <header className="ax-heading"><FiClipboard aria-hidden="true" /><h2 id="handover-heading">업무 인수인계</h2></header>
      <form className="ax-handover-form" onSubmit={create}>
        <label>업무명<input required maxLength={100} value={keyword} placeholder="예: 전산실 정기점검"
          disabled={Boolean(phase)} onChange={event => setKeyword(event.target.value)} /></label>
        <label>시작일<input required type="date" value={from} max={to} disabled={Boolean(phase)}
          onChange={event => setFrom(event.target.value)} /></label>
        <label>종료일<input required type="date" value={to} min={from} disabled={Boolean(phase)}
          onChange={event => setTo(event.target.value)} /></label>
        <button className="ax-save" disabled={Boolean(phase) || !keyword.trim()}>인수인계서 만들기</button>
      </form>
      {(phase || notice) && <p role="status">{phase || notice}</p>}
      {result && <>
        <h3>{result.term} · {result.from} ~ {result.to}</h3>
        {result.warnings.length > 0 && <p role="status">{result.warnings.join(' · ')}</p>}
        <div className="ax-handover-grid">
          {result.sections.map(({ label, Icon, entries, failed, page }) => <section key={label}>
            <header><Icon aria-hidden="true" /> {label}</header>
            <strong>{failed ? '조회 실패' : entries.length + '건'}</strong>
            {entries.length > 0 && <details><summary>기록 보기</summary>
              <ul>{entries.map((entry, i) => <li key={entry + i}>{entry}</li>)}</ul></details>}
            {page && <button type="button" className="ax-retry" onClick={() => onSubPageChange?.(page)}>업무 화면 열기</button>}
          </section>)}
        </div>
      </>}
      {draft && <div className="ax-handover-draft">
        <label>인수인계서 초안<textarea rows={16} maxLength={32000} value={draft}
          disabled={Boolean(phase)} onChange={event => setDraft(event.target.value)} /></label>
        <button type="button" className="ax-save" disabled={Boolean(phase) || isGenerating || !draft.trim() || draft.length > 32000}
          onClick={save}>Word 인수인계서 저장</button>
      </div>}
    </section>
  </main>
}
