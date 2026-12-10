import { useCallback, useMemo, useRef, useState } from 'react'
import api from '../api/axios'
import { AiGenerationContext } from './AiGenerationState'

const notifyMascot = (message, animation = 'idle') => {
  window.dispatchEvent(new CustomEvent('ang:mascot-alert', {
    detail: { message, animation },
  }))
}

export function AiGenerationProvider({ children }) {
  const [isGenerating, setIsGenerating] = useState(false)
  const [currentTask, setCurrentTask] = useState(null)
  const [lastResult, setLastResult] = useState(null)
  const [lastError, setLastError] = useState(null)
  const activeTaskRef = useRef(null)

  const startGeneration = useCallback(async (payload) => {
    if (activeTaskRef.current) {
      throw new Error('이미 AI 문서를 생성하고 있어요. 조금만 기다려 주세요.')
    }

    const task = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      startedAt: new Date().toISOString(),
      outputFormat: payload?.outputFormat || 'docx',
    }

    activeTaskRef.current = task
    setCurrentTask(task)
    setLastError(null)
    setIsGenerating(true)

    notifyMascot('문서 초안을 열심히 쓰는 중이에요. 다른 일을 보고 오셔도 계속 만들고 있을게요.', 'thinking')

    try {
      const response = await api.post('/documents/ai-generate', payload, { timeout: 250000 })
      const resData = response.data

      if (!resData?.success) {
        throw new Error(resData?.message || 'AI 문서 생성에 실패했습니다.')
      }

      const generatedDocument = resData.data
      setLastResult(generatedDocument)

      window.dispatchEvent(new CustomEvent('ang:ai-document-generated', {
        detail: { document: generatedDocument, task },
      }))

      notifyMascot('문서가 완성되었습니다! 내용을 확인해 보세요.', 'celebrate')
      return generatedDocument
    } catch (error) {
      console.error('AI generation process error:', error)
      const apiError = error.response?.data?.message || error.message
      setLastError(error)
      notifyMascot(apiError || '문서 생성이 잠깐 막혔어요. 연결 상태를 확인하고 다시 시도해 주세요.', 'error')
      throw error
    } finally {
      setIsGenerating(false)
      setCurrentTask(null)
      activeTaskRef.current = null
    }
  }, [])

  const value = useMemo(() => ({
    isGenerating,
    currentTask,
    lastResult,
    lastError,
    startGeneration,
  }), [currentTask, isGenerating, lastError, lastResult, startGeneration])

  return (
    <AiGenerationContext.Provider value={value}>
      {children}
    </AiGenerationContext.Provider>
  )
}
