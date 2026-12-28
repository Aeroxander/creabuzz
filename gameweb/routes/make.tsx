import { useSearchParams } from 'one'
import { MakeGamePage } from '../src/features/games/MakeGamePage'

export default function MakeRoute() {
  const search = useSearchParams()
  return <MakeGamePage editRef={search.get('ref') ?? undefined} />
}
