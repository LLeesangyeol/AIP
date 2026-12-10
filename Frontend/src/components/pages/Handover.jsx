import { useState } from 'react'
import { FiClipboard, FiDownload } from 'react-icons/fi'
import JSZip from 'jszip'
import api from '../../api/axios'
import { getMyFiles, getDepartmentFiles } from '../../api/fileApi'
import {
  getPendingInbox, getProgressOutbox, getCompletedOutbox, getRejectedOutbox, getDraftOutbox,
  getApprovalAttachments, getApprovalAttachmentById, downloadApprovalPdf,
} from '../../api/approvalApi'
import { getSchedules } from '../../api/scheduleApi'
import '../../style/ax-workspace.css'

const unclassified = '분류 확인 필요'
const wordName = '업무 인수인계서.docx'
const maxArchiveBytes = 150 * 1024 * 1024
const todayInKorea = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(new Date())
const dateOf = date => date?.slice(0, 10) || ''
const safeName = (name, fallback) => (name || '').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
  .trim().replace(/^\.+|[. ]+$/g, '').slice(0, 140) || fallback

async function allPages(load, params = {}) {
  const rows = []
  for (let page = 0; ; page++) {
    const { data } = await load({ ...params, page, size: 50 })
    const result = data.data
    rows.push(...result.content)
    if (result.content.length === 0 || page + 1 >= result.totalPages) return rows
  }
}

function saveFile(blob, name) {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = name
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function recordsText(rows) {
  return rows.map(row => '[' + row.group + '] ' + row.date + (row.endDate && row.endDate !== row.date ? ' ~ ' + row.endDate : '') + ' · ' + row.kind + ' · ' + row.title + ' (' + row.key + ')').join('\n')
}

async function classify(rows) {
  const groups = new Map()
  for (let start = 0; start < rows.length; start += 45) {
    const batch = rows.slice(start, start + 45)
    const context = JSON.stringify(batch.map(({ key, kind, title, date, status }) =>
      ({ key, kind, title: title.slice(0, 140), date, status })))
    const { data } = await api.post('/documents/knowledge/handover-summary', { context }, { timeout: 190000 })
    for (const row of batch) {
      const group = data.groups?.[row.key]
      if (typeof group === 'string' && group.trim()) groups.set(row.key, group.trim().slice(0, 60))
    }
  }
  return rows.map(row => ({ ...row, group: groups.get(row.key) || unclassified }))
}

async function buildDraft(rows, period, warnings) {
  const context = JSON.stringify({
    기간: period, 자료수: rows.length, 조회상태: warnings,
    자료: rows.slice().sort((a, b) => Number(b.status === 'IN_PROGRESS' || b.kind === '일정') -
      Number(a.status === 'IN_PROGRESS' || a.kind === '일정')).slice(0, 35)
      .map(({ key, kind, title, date, endDate, status, group }) => ({ key, kind, title: title.slice(0, 100), date, endDate, status, group })),
  })
  const { data } = await api.post('/documents/knowledge/handover-summary', { context }, { timeout: 190000 })
  return data.answer.trim()
}

export default function Handover() {
  const today = todayInKorea()
  const [from, setFrom] = useState(today.slice(0, 4) + '-01-01')
  const [to, setTo] = useState(today.slice(0, 4) + '-12-31')
  const [department, setDepartment] = useState(false)
  const [rows, setRows] = useState([])
  const [draft, setDraft] = useState('')
  const [period, setPeriod] = useState('')
  const [phase, setPhase] = useState('')
  const [notice, setNotice] = useState('')
  const selected = rows.filter(row => row.selected)

  async function collect(event) {
    event.preventDefault()
    if (phase || !from || !to || from > to) return
    setRows([])
    setDraft('')
    setNotice('')
    const range = from + ' ~ ' + to
    setPeriod(range)
    setPhase('내 파일·결재·일정 수집 중')
    try {
      const sources = [
        ['내 파일', () => allPages(getMyFiles)],
        ['내 결재 대기함', () => allPages(getPendingInbox)],
        ['진행 결재', () => allPages(getProgressOutbox)],
        ['완료 결재', () => allPages(getCompletedOutbox)],
        ['반려 결재', () => allPages(getRejectedOutbox)],
        ['임시저장 결재', () => allPages(getDraftOutbox)],
        ['일정', async () => (await getSchedules({ startDate: from, endDate: to })).data.data],
      ]
      if (department) sources.push(['부서 파일', () => allPages(getDepartmentFiles)])
      const results = await Promise.allSettled(sources.map(([, load]) => load()))
      const warnings = results.flatMap((result, i) => result.status === 'rejected' ? [sources[i][0] + ' 조회 실패'] : [])
      const list = new Map()
      for (let i = 0; i < sources.length; i++) {
        const kind = sources[i][0]
        for (const item of results[i].value || []) {
          const type = kind.includes('파일') ? 'file' : kind === '일정' ? 'schedule' : 'approval'
          const id = type === 'file' ? item.fileId : item.id
          const date = dateOf(type === 'schedule' ? item.startDate : item.createdAt)
          if (id == null || (type !== 'schedule' && (!date || date < from || date > to))) continue
          const key = type + ':' + id
          if (list.has(key)) continue
          list.set(key, { key, id, type, kind, date, endDate: item.endDate, status: item.status, selected: true,
            title: item.title || item.originalFileName || key, fileName: item.originalFileName,
            group: unclassified })
        }
      }
      let found = [...list.values()]
      setRows(found)
      const heading = '업무 인수인계서\n조회 기간 ' + range + '\n\n'
      if (!found.length) {
        setNotice([...warnings, '해당 기간에 수집된 자료가 없습니다.'].join(' · '))
        return
      }
      setDraft(heading + '주요 업무 및 우선 처리 사항\n[확인 필요]')
      setPhase('AI가 업무별 폴더로 분류 중')
      try {
        found = await classify(found)
        setRows(found)
        setPhase('AI가 인수인계서 작성 중')
        setDraft(heading + await buildDraft(found, range, warnings))
      } catch {
        warnings.push('AI 처리를 완료하지 못했습니다. 분류와 초안을 직접 검토할 수 있습니다.')
      }
      if (warnings.length) setNotice(warnings.join(' · '))
    } catch {
      setNotice('업무 자료를 수집하지 못했습니다.')
    } finally {
      setPhase('')
    }
  }

  async function download(asZip) {
    if (phase || !draft.trim()) return
    setPhase(asZip ? 'ZIP 준비 중' : 'Word 파일 준비 중')
    setNotice('')
    try {
      const reference = recordsText(selected)
      const remaining = Math.max(0, 31900 - draft.trim().length)
      const excerpt = reference.length > remaining
        ? reference.slice(0, remaining) + '\n[목록 일부 표시]'
        : reference
      const text = [draft.trim(), excerpt ? '선택한 참고 자료\n' + excerpt : ''].filter(Boolean).join('\n\n')
      if (text.length > 32000) {
        setNotice('Word 최대 길이를 초과했습니다. 문안을 줄이거나 일부 자료 선택을 해제하세요.')
        return
      }
      const word = await api.post('/documents/knowledge/handover-docx', { text }, { responseType: 'blob' })
      if (!asZip) {
        saveFile(word.data, wordName)
        return
      }
      const zip = new JSZip()
      zip.file(wordName, word.data)
      zip.file('자료 목록.txt', '조회 기간 ' + period + '\n\n' + reference)
      const failures = []
      let bytes = word.data.size
      function add(path, data) {
        bytes += data.size ?? data.byteLength
        if (bytes > maxArchiveBytes) throw new RangeError('Package size exceeded')
        zip.file(path, data)
      }
      for (const [i, row] of selected.entries()) {
        setPhase('ZIP 자료 내려받는 중 ' + (i + 1) + '/' + selected.length)
        const folder = safeName(row.group, unclassified)
        if (row.type === 'schedule') continue
        if (row.type === 'file') {
          try {
            const response = await api.get('/files/handover-download/' + row.id, { responseType: 'blob' })
            add(folder + '/파일/' + row.id + '-' + safeName(row.fileName || row.title, '파일'), response.data)
          } catch (error) {
            if (error instanceof RangeError) throw error
            failures.push(row.key + ' · ' + row.title + ' · 원본 다운로드 실패')
          }
          continue
        }
        const approvalFolder = folder + '/결재/' + row.id + '-' + safeName(row.title, '결재') + '/'
        try {
          const { data } = await getApprovalAttachments(row.id)
          zip.file(approvalFolder + '결재 정보.txt', recordsText([row]))
          for (const file of data.data || []) {
            try {
              const response = await getApprovalAttachmentById(row.id, file.id)
              add(approvalFolder + file.id + '-' + safeName(file.fileName, '첨부파일'), response.data)
            } catch (error) {
              if (error instanceof RangeError) throw error
              failures.push(row.key + ' · 첨부 ' + file.id + ' 다운로드 실패')
            }
          }
        } catch (error) {
          if (error instanceof RangeError) throw error
          failures.push(row.key + ' · 첨부 목록 조회 실패')
        }
        if (row.status === 'APPROVED') {
          try {
            const response = await downloadApprovalPdf(row.id)
            add(approvalFolder + '최종 결재.pdf', response.data)
          } catch (error) {
            if (error instanceof RangeError) throw error
            failures.push(row.key + ' · 최종 결재 PDF 다운로드 실패')
          }
        }
      }
      if (failures.length) zip.file('다운로드 확인 필요.txt', failures.join('\n'))
      setPhase('ZIP 파일 만드는 중')
      saveFile(await zip.generateAsync({ type: 'blob' }), '업무 인수인계.zip')
      setNotice(failures.length ? '일부 자료를 받지 못했습니다. ZIP의 다운로드 확인 필요.txt를 확인하세요.' : '인수인계 패키지를 내려받았습니다.')
    } catch (error) {
      setNotice(error instanceof RangeError ? 'ZIP이 150MB를 초과합니다. 자료 선택을 줄여 다시 시도하세요.' : '다운로드에 실패했습니다. 선택한 자료와 초안은 유지됩니다.')
    } finally {
      setPhase('')
    }
  }

  function update(key, changes) {
    setRows(current => current.map(row => row.key === key ? { ...row, ...changes } : row))
    if (changes.selected === false) {
      setDraft('업무 인수인계서\n조회 기간 ' + period + '\n\n주요 업무 및 우선 처리 사항\n[확인 필요]')
      setNotice('제외한 자료의 내용이 남지 않도록 초안을 초기화했습니다. 선택 자료로 요약을 다시 만들 수 있습니다.')
    }
  }

  async function summarizeSelection() {
    if (phase || !selected.length) return
    setPhase('선택한 자료로 AI 인수인계서 작성 중')
    setNotice('')
    try {
      setDraft('업무 인수인계서\n조회 기간 ' + period + '\n\n' + await buildDraft(selected, period, []))
    } catch {
      setNotice('AI 요약에 실패했습니다. 현재 초안을 계속 편집할 수 있습니다.')
    } finally {
      setPhase('')
    }
  }

  return <main className="ax-page">
    <section className="ax-workspace ax-handover" aria-labelledby="handover-heading">
      <header className="ax-heading"><FiClipboard aria-hidden="true" /><h2 id="handover-heading">업무 인수인계 패키지</h2></header>
      <form className="ax-handover-form" onSubmit={collect}>
        <label>시작일<input required type="date" value={from} max={to} disabled={Boolean(phase)} onChange={e => setFrom(e.target.value)} /></label>
        <label>종료일<input required type="date" value={to} min={from} disabled={Boolean(phase)} onChange={e => setTo(e.target.value)} /></label>
        <label className="handover-checkbox"><input type="checkbox" checked={department} disabled={Boolean(phase)} onChange={e => setDepartment(e.target.checked)} />부서 공유 파일 포함</label>
        <button className="ax-save" disabled={Boolean(phase)}>자료 수집 및 AI 분류</button>
      </form>
      {(phase || notice) && <p role="status">{phase || notice}</p>}
      {rows.length > 0 && <>
        <h3>자료 검토 · {selected.length}/{rows.length}건 선택</h3>
        <div className="handover-table"><table>
          <thead><tr><th>포함</th><th>자료</th><th>업무 폴더</th></tr></thead>
          <tbody>{rows.map(row => <tr key={row.key}>
            <td><input aria-label={row.title + ' 포함'} type="checkbox" checked={row.selected} disabled={Boolean(phase)} onChange={e => update(row.key, { selected: e.target.checked })} /></td>
            <td><small>{row.kind} · {row.date}</small><br />{row.title}</td>
            <td><input aria-label={row.title + ' 업무 폴더'} maxLength={60} value={row.group} disabled={Boolean(phase)} onChange={e => update(row.key, { group: e.target.value })} /></td>
          </tr>)}</tbody>
        </table></div>
      </>}
      {draft && <div className="ax-handover-draft">
        <label>인수인계서 초안<textarea rows={14} maxLength={32000} value={draft} disabled={Boolean(phase)} onChange={e => setDraft(e.target.value)} /></label>
        <div className="handover-actions">
          <button type="button" className="ax-save" disabled={Boolean(phase) || !selected.length} onClick={summarizeSelection}>선택 자료로 요약</button>
          <button type="button" className="ax-save" disabled={Boolean(phase) || !draft.trim() || !selected.length} onClick={() => download(true)}><FiDownload /> 전체 패키지 ZIP</button>
          <button type="button" className="ax-save" disabled={Boolean(phase) || !draft.trim()} onClick={() => download(false)}><FiDownload /> 인수인계서 Word</button>
        </div>
      </div>}
    </section>
  </main>
}
