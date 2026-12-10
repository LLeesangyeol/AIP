import KnowledgeLookup from './KnowledgeLookup'
import { useAiGeneration } from '../../contexts/useAiGeneration'

export default function DocumentAssistant() {
  const { isGenerating, startGeneration } = useAiGeneration()
  return <div className="ax-page">
    <KnowledgeLookup busy={isGenerating} onSave={startGeneration} />
  </div>
}
