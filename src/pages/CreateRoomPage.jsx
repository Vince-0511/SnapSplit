import { useState } from 'react'
import { useNavigate, Link } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import Button from '../components/common/Button'
import Card from '../components/common/Card'
import Input from '../components/common/Input'
import { createRoom } from '../services/roomService'
import { validateNickname, validateRoomName } from '../utils/validation'
import { USE_MOCK_DATA } from '../utils/constants'
import { useAuth } from '../hooks/useAuth'

/**
 * CreateRoomPage — leader creates a room (real create_room RPC in live
 * mode). Ensures an anonymous session exists first, then navigates to the
 * new room lobby with the server-generated invitation code.
 */
function CreateRoomPage() {
  const navigate = useNavigate()
  const { ensureSession } = useAuth()
  const [roomName, setRoomName] = useState('')
  const [nickname, setNickname] = useState('')
  const [errors, setErrors] = useState({})
  const [submitting, setSubmitting] = useState(false)

  async function handleSubmit(event) {
    event.preventDefault()
    if (submitting) return // no duplicate submissions
    const nextErrors = {
      roomName: validateRoomName(roomName),
      nickname: validateNickname(nickname),
    }
    setErrors(nextErrors)
    if (nextErrors.roomName || nextErrors.nickname) return

    setSubmitting(true)
    try {
      // The RPC requires an authenticated identity — create the anonymous
      // session lazily, exactly once (shared promise in AuthContext).
      await ensureSession()
      const { room } = await createRoom({ roomName: roomName.trim(), nickname: nickname.trim() })
      navigate(`/room/${room.code}`)
    } catch (error) {
      setErrors({ form: error.message })
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="mx-auto max-w-md">
      <Link to="/" className="inline-flex min-h-8 items-center gap-1 text-sm font-medium text-primary hover:underline">
        <ArrowLeft aria-hidden="true" className="size-4" /> Back
      </Link>
      <h1 className="mt-2 text-2xl font-bold">Create a room</h1>
      <p className="mt-1 text-sm text-ink-secondary">
        You paid the bill? Create a room and invite your friends.
      </p>
      <p className="mt-2 text-sm text-ink-secondary">
        Someone else paid?{' '}
        <Link to="/join" className="font-medium text-primary hover:underline">Join their room instead</Link>
      </p>
      <Card className="mt-4">
        <form onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
          <Input
            label="Room name"
            value={roomName}
            onChange={(event) => setRoomName(event.target.value)}
            error={errors.roomName}
            placeholder="e.g. Friday Dinner @ Nasi Kukus Corner"
            hint="Only people in the room can see this."
            maxLength={40}
          />
          <Input
            label="Your nickname"
            value={nickname}
            onChange={(event) => setNickname(event.target.value)}
            error={errors.nickname}
            placeholder="e.g. Nadia"
            hint="You'll be the room leader."
            maxLength={20}
          />
          {errors.form && <p role="alert" className="text-sm text-error">{errors.form}</p>}
          <Button type="submit" loading={submitting}>Create Room</Button>
        </form>
      </Card>
      {USE_MOCK_DATA && (
        <p className="mt-3 text-center text-xs text-ink-secondary">
          Mock mode — rooms are sample data, not saved to a server.
        </p>
      )}
    </div>
  )
}

export default CreateRoomPage
