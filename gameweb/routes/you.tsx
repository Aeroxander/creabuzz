import { forgetIdentity } from '../src/core/client/identity.ts'
import { clearPasskeySession } from '../src/core/account/passkey-identity.ts'
import { UserRound } from 'lucide-react'
import { Link } from 'one'
import { useState } from 'react'
import { BackHeader } from '../src/app/BackHeader'
import { useAccount } from '../src/lib/account'
import { nameOf, useProfiles } from '../src/lib/profiles'
import { Button } from '../src/ui/button'
import { Card } from '../src/ui/card'

export default function YouRoute() {
  const { pubkey } = useAccount()
  const profiles = useProfiles(pubkey ? [pubkey] : []).data
  const [signedOut, setSignedOut] = useState(false)
  const name = pubkey ? nameOf(profiles, pubkey) : 'Guest'
  return (
    <main className="screen mx-auto flex max-w-lg flex-col gap-5">
      <BackHeader title="You" />
      <Card className="flex flex-col items-center gap-3 p-6 text-center">
        <UserRound aria-hidden size={36} />
        <h1 className="headline text-2xl">{name}</h1>
        {pubkey ? (
          <p className="break-all font-mono text-xs text-muted">{pubkey}</p>
        ) : (
          <p className="text-sm text-muted">Sign in to play with friends, publish games and host matches.</p>
        )}
        {pubkey && !signedOut ? (
          <Button
            onClick={() => {
              clearPasskeySession()
              forgetIdentity()
              setSignedOut(true)
            }}
            variant="secondary"
          >
            Sign out
          </Button>
        ) : (
          <Link className="btn btn-primary btn-sm" href="/welcome?mode=signin">
            Sign in
          </Link>
        )}
      </Card>
    </main>
  )
}
