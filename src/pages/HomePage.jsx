import { useNavigate } from 'react-router-dom'
import { Camera, Users, Wallet, ReceiptText } from 'lucide-react'
import Button from '../components/common/Button'
import Card from '../components/common/Card'

/**
 * HomePage — the landing page.
 * Explains the problem SnapSplit solves and gets visitors straight
 * into the two primary actions: Create Room or Join Room.
 */

const HOW_IT_WORKS = [
  {
    icon: Camera,
    title: '1. Snap the receipt',
    description: 'The person who paid uploads a photo of the bill. AI reads the items instantly — no typing.',
  },
  {
    icon: Users,
    title: '2. Claim your items',
    description: 'Everyone opens the room link and taps what they ate. Shared dishes are split fairly.',
  },
  {
    icon: Wallet,
    title: '3. Settle via DuitNow',
    description: 'See exactly what you owe, scan the payer\u2019s DuitNow QR, and upload proof. Done.',
  },
]

function HomePage() {
  const navigate = useNavigate()
  return (
    <div className="flex flex-col gap-10">
      {/* Hero — compact on mobile so the explainer is near the fold */}
      <section className="pt-4 pb-2 text-center sm:py-10">
        <ReceiptText aria-hidden="true" className="mx-auto size-12 text-primary" />
        <h1 className="mt-3 text-3xl font-bold tracking-tight sm:text-4xl">SnapSplit</h1>
        <p className="mt-2 text-lg font-medium text-primary">Snap it. Split it. Settle it.</p>
        <p className="mx-auto mt-4 max-w-md text-ink-secondary">
          Dining out with friends shouldn&apos;t end with a calculator and endless
          &quot;who owes what?&quot; messages. SnapSplit turns one receipt into a
          checklist everyone can claim from — and settles up with DuitNow QR.
        </p>
        <div className="mx-auto mt-5 flex w-full max-w-sm flex-col gap-3 sm:flex-row sm:justify-center">
          <Button size="lg" className="sm:w-auto" onClick={() => navigate('/create')}>
            Create Room
          </Button>
          <Button size="lg" variant="secondary" className="sm:w-auto" onClick={() => navigate('/join')}>
            Join Room
          </Button>
        </div>
      </section>

      {/* How it works */}
      <section aria-labelledby="how-it-works">
        <h2 id="how-it-works" className="text-center text-xl font-semibold">
          How SnapSplit works
        </h2>
        <div className="mt-4 grid gap-3 sm:grid-cols-3 sm:gap-4">
          {HOW_IT_WORKS.map(({ icon: Icon, title, description }) => (
            <Card key={title}>
              <Icon aria-hidden="true" className="size-7 text-primary" />
              <h3 className="mt-2 font-semibold">{title}</h3>
              <p className="mt-1 text-sm text-ink-secondary">{description}</p>
            </Card>
          ))}
        </div>
      </section>
    </div>
  )
}

export default HomePage
