import { useParams } from 'one'
import { GamePage } from '../../src/features/games/GamePage'

export default function GameRoute() {
  const { ref } = useParams<{ ref: string }>()
  return <GamePage gameRef={ref ?? ""} key={ref ?? ""} />
}
