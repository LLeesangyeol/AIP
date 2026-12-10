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
  return <section className="home-panel" aria-label="모닝 브리핑">
    <h2>모닝 브리핑</h2><p>{today} 기준</p>
    <button type="button" onClick={() => onNavigate('calendar')}>오늘 일정 {schedules.data ? rows.length + '건' : schedules.isError ? '조회 실패' : '조회 중'}</button>
    <button type="button" onClick={() => onNavigate('esignature-waiting')}>미처리 결재 {pending.data ? pending.data.totalElements + '건' : pending.isError ? '조회 실패' : '조회 중'}</button>
    {rows.filter(row => row.isTodo && !row.isCompleted && row.endDate === today).map(row =>
      <p key={row.id}>오늘 마감 · {row.title}</p>)}
    {(recommendations.data || []).slice(0, 3).map(row => <p key={row.id}>{row.title} · {row.message}</p>)}
    {failed.length > 0 && <button type="button" onClick={() => failed.forEach(query => query.refetch())}>조회 실패 항목 다시 불러오기</button>}
  </section>
}
