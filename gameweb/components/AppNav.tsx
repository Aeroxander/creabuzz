import { Gamepad2, House, Plus, Radio, UserRound, Wrench } from 'lucide-react'
import { Link, usePathname } from 'one'
import { cn } from '../src/ui/cn'

const TABS = [
  { to: '/', label: 'Home', icon: House, owns: (p: string) => p === '/' || p.startsWith('/post/') || p.startsWith('/u/') },
  { to: '/play', label: 'Play', icon: Gamepad2, owns: (p: string) => p === '/play' || p.startsWith('/g/') || p.startsWith('/room/') },
  { to: '/hosting', label: 'Hosting', icon: Radio, owns: (p: string) => p.startsWith('/hosting') },
  { to: '/studio', label: 'Studio', icon: Wrench, owns: (p: string) => p.startsWith('/studio') },
  { to: '/make', label: 'Make', icon: Plus, owns: (p: string) => p.startsWith('/make') },
  { to: '/you', label: 'You', icon: UserRound, owns: (p: string) => p.startsWith('/you') || p.startsWith('/welcome') },
]

/** The gameweb bottom navigation: Play, Hosting, Studio, Make, You. */
export function AppNav() {
  const path = usePathname()
  // Full-screen game studies own the whole viewport; a second bottom nav would cover their HUD.
  if (
    path === '/lab/world' ||
    path.startsWith('/lab/world/') ||
    path === '/lab/vale' ||
    path.startsWith('/lab/vale/') ||
    path === '/lab/blender' ||
    path.startsWith('/lab/blender/') ||
    path === '/lab/town' ||
    path.startsWith('/lab/town/')
  ) {
    return null
  }
  return (
    <nav aria-label="Main" className="tabbar fixed inset-x-0 bottom-0 z-30" data-testid="tab-bar">
      <ul className="mx-auto grid h-16 max-w-lg grid-cols-6">
        {TABS.map((tab) => {
          const active = tab.owns(path)
          const Icon = tab.icon
          return (
            <li key={tab.to}>
              <Link
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'relative flex h-full flex-col items-center justify-center gap-0.5 text-2xs font-semibold transition-colors',
                  active ? 'text-mint-ink' : 'text-muted hover:text-ink',
                )}
                href={tab.to as never}
              >
                <Icon aria-hidden size={22} />
                <span>{tab.label}</span>
              </Link>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}
