import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import Button from '../components/common/Button'
import Card from '../components/common/Card'
import Input from '../components/common/Input'
import { createRoom } from '../services/roomService'
import { validateNickname, validateRoomName } from '../utils/validation'

/**
 * CreateRoomPage — leader creates a room with a name and their nickname.
 * Mock flow: after "creating", navigate to the mock room lobby.
 */
function CreateRoomPage() {
  const navigate = useNavigate()
  const [roomName, setRoomName] = useState('')
  const [nickname, setNickname] = useState('')
  const [errors, setErrors] = useState({})
  const [submitting, setSubmitting] = useState(false)

  async function handleSubmit(event) {
    event.preventDefault()
    const nextErrors = {
      roomName: validateRoomName(roomName),
      nickname: validateNickname(nickname),
    }
    setErrors(nextErrors)
    if (nextErrors.roomName || nextErrors.nickname) return

    setSubmitting(true)
    try {
      await createRoom({ roomName, nickname })
      navigate(`/room/MOCK01`)
    } catch (error) {
      setErrors({ form: error.message })
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="mx-auto max-w-md">
      <h1 className="text-2xl font-bold">Create a room</h1>
      <p className="mt-1 text-sm text-ink-secondary">
        You paid the bill? Create a room and invite your friends.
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
          />
          <Input
            label="Your nickname"
            value={nickname}
            onChange={(event) => setNickname(event.target.value)}
            error={errors.nickname}
            placeholder="e.g. Nadia"
            hint="You'll be the room leader."
          />
          {errors.form && <p role="alert" className="text-sm text-error">{errors.form}</p>}
          <Button type="submit" loading={submitting}>Create Room</Button>
        </form>
      </Card>
    </div>
  )
}

export default CreateRoomPage
