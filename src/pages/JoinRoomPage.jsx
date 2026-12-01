import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import Button from '../components/common/Button'
import Card from '../components/common/Card'
import Input from '../components/common/Input'
import { joinRoom } from '../services/roomService'
import { validateNickname } from '../utils/validation'
import { USE_MOCK_DATA } from '../utils/constants'
import { useAuth } from '../hooks/useAuth'

/**
 * JoinRoomPage — members join with a 6-character room code + nickname
 * (real join_room RPC in live mode). Re-joining recovers the existing seat.
 * The code can be pre-filled from an invitation link (/join?code=ABC234).
 */

/** Exact database alphabet: 32 unambiguous characters (no 0/O/1/I). */
const CODE_ALPHABET = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/

function JoinRoomPage() {
  const navigate = useNavigate()
  const { ensureSession } = useAuth()
  const [searchParams] = useSearchParams()
  const [roomCode, setRoomCode] = useState((searchParams.get('code') ?? '').toUpperCase())
  const [nickname, setNickname] = useState('')
  const [errors, setErrors] = useState({})
  const [submitting, setSubmitting] = useState(false)

  function handleCodeChange(event) {
    // Normalize: uppercase, strip characters outside the database alphabet.
    // Strip characters outside the exact database alphabet (no 0/O/1/I).
    setRoomCode(event.target.value.toUpperCase().replace(/[^ABCDEFGHJKLMNPQRSTUVWXYZ23456789]/g, '').slice(0, 6))
  }

  async function handleSubmit(event) {
    event.preventDefault()
    if (submitting) return // no duplicate submissions
    const codeError = !CODE_ALPHABET.test(roomCode)
      ? 'Room codes are 6 letters or digits.'
      : null
    const nextErrors = {
      roomCode: codeError ?? null,
      nickname: validateNickname(nickname),
    }
    setErrors(nextErrors)
    if (nextErrors.roomCode || nextErrors.nickname) return

    setSubmitting(true)
    try {
      await ensureSession()
      await joinRoom({ roomCode, nickname: nickname.trim() })
      navigate(`/room/${roomCode}`)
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
            onChange={handleCodeChange}
            error={errors.roomCode}
            placeholder="ABC234"
            autoCapitalize="characters"
            maxLength={6}
            className="font-mono tracking-widest"
            inputMode="text"
            autoComplete="off"
          />
          <Input
            label="Your nickname"
            value={nickname}
            onChange={(event) => setNickname(event.target.value)}
            error={errors.nickname}
            placeholder="e.g. Wei Jian"
            hint="So friends know who claimed what."
            maxLength={20}
          />
          {errors.form && <p role="alert" className="text-sm text-error">{errors.form}</p>}
          <Button type="submit" loading={submitting}>Join Room</Button>
        </form>
      </Card>
      {USE_MOCK_DATA && (
        <p className="mt-3 text-center text-xs text-ink-secondary">
          Mock mode — use code ABC234; rooms are sample data.
        </p>
      )}
    </div>
  )
}

export default JoinRoomPage
