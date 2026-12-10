import { FiCalendar, FiCheckSquare, FiChevronRight, FiClipboard } from 'react-icons/fi'
import '../../style/ax-workspace.css'
import { useQuery } from '@tanstack/react-query'
import { getPendingInbox } from '../../api/approvalApi'
import { getSchedules, getAiScheduleRecommendations } from '../../api/scheduleApi'

export default function MorningBriefing({ onNavigate }) {
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(new Date())
  const range = { startDate: today, endDate: today }
  const user = JSON.parse(sessionStorage.getItem('user') || 'null')
  const options = { staleTime: 300000, enabled: Boolean(user?.empNo || user?.userId), retry: 1 }
  const key = ['morning-briefing', user?.empNo || user?.userId, today]
  const schedules = useQuery({ ...options, queryKey: [...key, 'schedules'],
    queryFn: async () => (await getSchedules(range)).data.data })
  const pending = useQuery({ ...options, queryKey: [...key, 'pending'],
    queryFn: async () => (await getPendingInbox({ page: 0, size: 1 })).data.data })
  const recommendations = useQuery({ ...options, queryKey: [...key, 'recommendations'],
    queryFn: async () => (await getAiScheduleRecommendations(range)).data.data })
  const failed = [schedules, pending, recommendations].filter(query => query.isError)
  const rows = schedules.data || []
  const due = rows.filter(row => row.isTodo && !row.isCompleted && row.endDate === today)
  const cards = [
    { label: '오늘 일정', icon: FiCalendar, query: schedules, count: rows.filter(row => !row.isTodo).length, page: 'calendar' },
    { label: '오늘 마감', icon: FiCheckSquare, query: schedules, count: due.length, page: 'calendar' },
    { label: '미처리 결재', icon: FiClipboard, query: pending, count: pending.data?.totalElements, page: 'esignature-waiting' },
  ]
  return <section className="home-panel ax-briefing" aria-labelledby="ax-briefing-title">
    <header className="ax-briefing-header">
      <h2 id="ax-briefing-title">오늘의 업무 브리핑</h2>
      <time dateTime={today}>{today}</time>
    </header>
    <div className="ax-briefing-list">
      {cards.map(({ label, icon: Icon, query, count, page }) => <button key={label} type="button"
        onClick={() => query.isError ? query.refetch() : onNavigate?.(page)}>
        <span className="ax-briefing-icon"><Icon aria-hidden="true" /></span>
        <span>{label}</span>
        <strong>{query.isError ? '다시 조회' : count == null || !query.data ? '조회 중…' : count + '건'}</strong>
        <FiChevronRight aria-hidden="true" />
      </button>)}
    </div>
    {(due.length > 0 || recommendations.data?.length > 0) && <div className="ax-briefing-focus">
      <h3>먼저 확인할 일</h3>
      <ul>
        {due.slice(0, 3).map(row => <li key={row.id}>{row.title}</li>)}
        {(recommendations.data || []).slice(0, Math.max(0, 3 - due.length))
          .map(row => <li key={row.id}>{row.title} · {row.message}</li>)}
      </ul>
    </div>}
    {failed.length > 0 && <button type="button" className="ax-retry"
      onClick={() => failed.forEach(query => query.refetch())}>실패한 항목 다시 조회</button>}
  </section>
}
