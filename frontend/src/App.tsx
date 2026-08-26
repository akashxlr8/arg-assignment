import { CaseDetailScreen } from './screens/CaseDetailScreen'
import { CaseListScreen } from './screens/CaseListScreen'
import { caseIdFromPath, casePath, useRoute } from './lib/router'

/**
 * Routes between the two screens the reviewer has: the case queue at "/", and
 * one case's review screen at "/cases/{caseId}".
 */
function App() {
  const { path, navigate } = useRoute()
  const caseId = caseIdFromPath(path)

  // Keyed on the case id so switching cases remounts the screen: every piece of
  // per-case reviewer state — queries raised, sort, filter — resets with it,
  // without an effect that has to remember to clear each one.
  if (caseId) {
    return (
      <CaseDetailScreen
        key={caseId}
        caseId={caseId}
        onBack={() => navigate('/')}
      />
    )
  }

  return <CaseListScreen onOpenCase={(id) => navigate(casePath(id))} />
}

export default App
