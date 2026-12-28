import { useParams } from 'one'
import { BackHeader } from '../../src/app/BackHeader'
import { nameOf, useProfiles } from '../../src/lib/profiles'
import { useProjectsBy } from '../../src/features/profile/use-own-projects'
import { GameCard } from '../../src/features/games/GameCard'
import { Card } from '../../src/ui/card'

export default function PersonRoute() {
  const { pubkey: rawPubkey } = useParams<{ pubkey: string }>()
  const pubkey = rawPubkey ?? ""
  const profiles = useProfiles([pubkey]).data
  const games = useProjectsBy(pubkey).data ?? []
  return (
    <main className="screen mx-auto flex max-w-lg flex-col gap-4">
      <BackHeader title="Maker" />
      <h1 className="headline text-2xl">{nameOf(profiles, pubkey)}</h1>
      <div className="grid grid-cols-2 gap-3">
        {games.filter((project) => project.game).map((project) => (
          <GameCard key={project.coordinate} project={project} profiles={profiles} />
        ))}
      </div>
      {games.length === 0 ? <Card className="p-4 text-sm text-muted">No games from this maker yet.</Card> : null}
    </main>
  )
}
