import { getMyDocuments, getDepartmentDocuments } from '../../api/documentApi'
import { reviewDraft, applyDraftEdits } from '../../utils/reviewDraft'
import { searchApprovals } from '../../api/approvalApi'
import { getSchedules } from '../../api/scheduleApi'
import { useState } from 'react'

export default function AdministrativeDraft({ source, busy, onSave }) {
  const [kind, setKind] = useState('전산 점검 안내')
  const [values, setValues] = useState({})
  const [body, setBody] = useState('')
  const [error, setError] = useState('')
  const [keyword, setKeyword] = useState('')
  const [records, setRecords] = useState([])
  const [loadingRecords, setLoadingRecords] = useState(false)
  const [searchMessage, setSearchMessage] = useState('')
  const [references, setReferences] = useState([])
  const searchRecords = async () => {
    const term = keyword.trim()
    if (!term) return
    setLoadingRecords(true)
    setRecords([])
    try {
      const results = await Promise.allSettled([
        searchApprovals({ keyword: term, size: 30 }), getSchedules({}),
        getMyDocuments({ keyword: term, size: 30 }), getDepartmentDocuments({ keyword: term, size: 30 }),
      ])
      const [approval, schedule, personal, department] = results.map(result => result.value?.data?.data)
      const missing = ['전자결재', '일정', '내 문서', '부서 문서'].filter((_, i) => results[i].status === 'rejected')
      const rows = [
        ...[...(personal?.content || []), ...(department?.content || [])]
          .map(row => '문서 #' + row.docId + ' · ' + row.title),
        ...(approval?.content || []).map(row => '결재 · ' + row.title + ' · ' + row.status),
        ...(schedule || []).filter(row => row.title?.includes(term))
          .map(row => '일정 · ' + row.title + ' · ' + row.startDate),
      ]
      setRecords([...new Set(rows)])
      setSearchMessage(missing.length ? '조회 실패 · ' + missing.join(', ') : rows.length ? '' : '일치하는 문서·결재·일정이 없습니다.')
    } catch {
      setSearchMessage('업무 기록을 불러오지 못했습니다.')
    } finally {
      setLoadingRecords(false)
    }
  }
  const fields = kind === '전산 점검 안내'
    ? ['수신', '점검 일시', '점검 대상', '서비스 영향', '문의처']
    : kind === '업무 결과보고' ? ['보고 대상', '업무 기간', '추진 내용', '결과', '후속 조치']
    : kind === '지원 신청서' ? ['신청 부서', '신청 대상', '신청 사유', '요청 기한', '연락처']
    : ['인계자', '인수자', '진행 업무', '미결 사항', '다음 마감', '결정 사유', '관련 문서']
  const issues = body ? reviewDraft(body, fields) : []
  const fixes = issues.filter(issue => issue.edit)
  const reusePrevious = () => {
    const previous = {}
    for (const line of (source?.originalContent || '').split('\n')) {
      const field = fields.find(name => line.startsWith(name + '  '))
      if (field) previous[field] = line.slice(field.length).trim()
    }
    if (!Object.keys(previous).length) {
      setError('같은 양식으로 저장한 지난 회차 문서를 선택하세요.')
      return
    }
    setValues(previous)
    setBody('')
    setError('지난 회차 값을 불러왔습니다. 이번 회차의 일정과 내용을 확인하세요.')
  }
  const build = () => {
    const missing = fields.filter(field => !values[field]?.trim())
    if (missing.length) {
      setError('입력 필요 · ' + missing.join(', '))
      return
    }
    setBody([kind, '영진전문대학교 IT지원센터', ...fields.map(field => field + '  ' + values[field]), ...references, '끝.'].join('\n'))
    setError('')
  }
  const save = async () => {
    try {
      await onSave({ mode: 'reviewed-draft', outputFormat: 'docx', prompt: body, attachedDocIds: [] })
      setError('')
    } catch (err) {
      setError(err.response?.data?.message || 'Word 문서 저장에 실패했습니다.')
    }
  }
  return <details className="administrative-draft"><summary>반복 업무 문서 작성</summary>
    <label>관련 문서·결재·일정 검색<input value={keyword} disabled={loadingRecords} onChange={e => setKeyword(e.target.value)} /></label>
    <button type="button" disabled={loadingRecords || !keyword.trim()} onClick={searchRecords}>업무 기록 찾기</button>
    {searchMessage && <p role="status">{searchMessage}</p>}
    {[...new Set([...references, ...records])].map(record => <label key={record}>
      <span><input type="checkbox" checked={references.includes(record)} onChange={e => {
        setReferences(e.target.checked ? [...references, record] : references.filter(value => value !== record))
        setBody('')
      }} /> {record}</span>
    </label>)}
    <label>문서 종류 <select value={kind} onChange={e => { setKind(e.target.value); setBody(''); setError('') }}>
      <option>전산 점검 안내</option><option>업무 결과보고</option><option>지원 신청서</option><option>업무 인계·인수 초안</option>
    </select></label>
    {source && <details><summary>선택한 참고 문서 · {source.title}</summary><pre>{source.originalContent || '원본 미리보기에서 확인하세요.'}</pre></details>}
    {source && <button type="button" onClick={reusePrevious}>지난 회차 항목 불러오기</button>}
    {fields.map(field => <label key={field}>{field}<input value={values[field] || ''} onChange={e => {
      setValues({ ...values, [field]: e.target.value }); setBody('')
    }} /></label>)}
    <button type="button" onClick={build}>검토 문안 만들기</button>
    {body && <><label>최종 문안<textarea value={body} onChange={e => setBody(e.target.value)} /></label>
      <section aria-label="문안 검토 결과">
        <strong>양식·날짜·원 단위 합계 검토</strong>
        {issues.length === 0 && <p>검토 규칙에 해당하는 오류가 없습니다.</p>}
        {issues.map((issue, i) => <p key={i}>{issue.level} · {issue.line && issue.line + '행 · '}{issue.message}
          {issue.edit && <button type="button" onClick={() => setBody(applyDraftEdits(body, [issue]))}>
            {issue.edit.before} → {issue.edit.after} 적용
          </button>}
        </p>)}
        {fixes.length > 1 && <button type="button" onClick={() => {
          if (window.confirm('표시된 합계 수정 ' + fixes.length + '건을 적용할까요?')) setBody(applyDraftEdits(body, fixes))
        }}>합계 수정 전체 적용</button>}
      </section>
      <button type="button" disabled={busy || !body.trim() || issues.some(issue => issue.level === '필수')} onClick={save}>검토한 문안 Word(.docx)로 저장</button></>}
    {error && <p role="alert">{error}</p>}
  </details>
}
