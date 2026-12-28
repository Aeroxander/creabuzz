import { useParams, useSearchParams } from 'one'
import { RoomPage } from '../../src/features/rooms/RoomPage'

export default function RoomRoute() {
  const { id } = useParams<{ id: string }>()
  const search = useSearchParams()
  return (
    <RoomPage
      gameRef={search.get('g') ?? undefined}
      hostId={search.get('host') ?? undefined}
      key={id}
      roomId={id ?? ""}
    />
  )
}
