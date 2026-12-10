const datePattern = /(?<!\d)(\d{4})[-./]\s*(\d{1,2})[-./]\s*(\d{1,2})(?!\d)/g
const money = '(?:\\d{1,3}(?:,\\d{3})+|\\d+)\\s*원'
const equation = new RegExp('(' + money + '(?:\\s*\\+\\s*' + money + ')+)\\s*=\\s*(' + money + ')(?!\\s*\\+)', 'g')

export function reviewDraft(body, fields) {
  const lines = body.split('\n')
  const issues = []
  for (const field of fields) {
    if (!lines.some(line => line.startsWith(field + '  ') && line.slice(field.length).trim())) {
      issues.push({ level: '필수', message: field + ' 항목을 입력하세요.' })
    }
  }
  lines.forEach((line, index) => {
    const report = (message, edit) => issues.push({ level: '확인', line: index + 1, message, edit })
    let previous
    for (const match of line.matchAll(datePattern)) {
      const [year, month, day] = match.slice(1).map(Number)
      const date = new Date(Date.UTC(year, month - 1, day))
      const valid = date.getUTCFullYear() === year && date.getUTCMonth() + 1 === month && date.getUTCDate() === day
      if (!valid) report(match[0] + '은 달력에 없는 날짜입니다.')
      if (valid && previous && /^\s*(?:~|～|–|부터)\s*$/.test(line.slice(previous.end, match.index)) && date < previous.date) {
        report('종료일이 시작일보다 빠릅니다.')
      }
      previous = valid ? { date, end: match.index + match[0].length } : null
    }
    for (const match of line.matchAll(equation)) {
      if (/[\d,.-]$/.test(line.slice(0, match.index))) continue
      const amount = text => BigInt(text.replace(/[^0-9]/g, ''))
      const sum = match[1].split('+').reduce((total, item) => total + amount(item), 0n)
      if (sum !== amount(match[2])) {
        const start = match.index + match[0].length - match[2].length
        report('원 단위 덧셈의 합계를 확인하세요.', { start, before: match[2], after: sum.toLocaleString('ko-KR') + '원' })
      }
    }
  })
  return issues
}

export function applyDraftEdits(body, issues) {
  const lines = body.split('\n')
  for (const { line, edit } of issues.filter(issue => issue.edit).sort((a,b) => b.edit.start - a.edit.start)) {
    const text = lines[line - 1]
    if (text?.slice(edit.start, edit.start + edit.before.length) === edit.before) {
      lines[line - 1] = text.slice(0, edit.start) + edit.after + text.slice(edit.start + edit.before.length)
    }
  }
  return lines.join('\n')
}
