import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import Button from '../components/common/Button'
import Card from '../components/common/Card'
import Input from '../components/common/Input'
import { joinRoom } from '../services/roomService'
import { validateNickname, validateRoomCode } from '../utils/validation'

/**
 * JoinRoomPage — members join with a 6-character room code + nickname.
 * The code can be pre-filled from an invitation link (/join?code=ABC123).
 */
function JoinRoomPage() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const [roomCode, setRoomCode] = useState((searchParams.get('code') ?? '').toUpperCase())
  const [nickname, setNickname] = useState('')
  const [errors, setErrors] = useState({})
  const [submitting, setSubmitting] = useState(false)

  async function handleSubmit(event) {
    event.preventDefault()
    const nextErrors = {
      roomCode: validateRoomCode(roomCode),
      nickname: validateNickname(nickname),
    }
    setErrors(nextErrors)
    if (nextErrors.roomCode || nextErrors.nickname) return

    setSubmitting(true)
    try {
      await joinRoom({ roomCode, nickname })
      navigate(`/room/${roomCode.toUpperCase()}`)
    } catch (error) {
      setErrors({ form: error.message })
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="mx-auto max-w-md">
      <h1 className="text-2xl font-bold">Join a room</h1>
      <p className="mt-1 text-sm text-ink-secondary">
        Enter the 6-character code your friend shared. No account needed.
      </p>
      <Card className="mt-4">
        <form onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
          <Input
            label="Room code"
            value={roomCode}
            onChange={(event) => setRoomCode(event.target.value.toUpperCase())}
            error={errors.roomCode}
            placeholder="ABC123"
            autoCapitalize="characters"
            maxLength={6}
            className="font-mono tracking-widest"
          />
          <Input
            label="Your nickname"
            value={nickname}
            onChange={(event) => setNickname(event.target.value)}
            error={errors.nickname}
            placeholder="e.g. Wei Jian"
            hint="So friends know who claimed what."
          />
          {errors.form && <p role="alert" className="text-sm text-error">{errors.form}</p>}
          <Button type="submit" loading={submitting}>Join Room</Button>
        </form>
      </Card>
    </div>
  )
}

export default JoinRoomPage
