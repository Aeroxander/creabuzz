import { useSearchParams } from 'one'
import { SignUpPage } from '../src/features/account/SignUpPage'

export default function WelcomeRoute() {
  const search = useSearchParams()
  return (
    <SignUpPage
      mode={search.get('mode') === 'signin' ? 'signin' : undefined}
      next={search.get('next') ?? undefined}
    />
  )
}
