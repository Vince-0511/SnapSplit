import { Route, Routes } from 'react-router-dom'
import { AuthProvider } from './contexts/AuthContext'
import MainLayout from './layouts/MainLayout'
import RoomLayout from './layouts/RoomLayout'
import { RoomProvider } from './contexts/RoomContext'
import HomePage from './pages/HomePage'
import CreateRoomPage from './pages/CreateRoomPage'
import JoinRoomPage from './pages/JoinRoomPage'
import RoomPage from './pages/RoomPage'
import ReceiptPage from './pages/ReceiptPage'
import SplitPage from './pages/SplitPage'
import PaymentPage from './pages/PaymentPage'
import SummaryPage from './pages/SummaryPage'
import NotFoundPage from './pages/NotFoundPage'

/**
 * App routes for Prototype v0.1.
 * Public pages use MainLayout; room pages share RoomLayout, which
 * loads room data through RoomProvider and provides it to all room pages.
 */
function App() {
  return (
    <AuthProvider>
      <Routes>
        <Route element={<MainLayout />}>
          <Route path="/" element={<HomePage />} />
          <Route path="/create" element={<CreateRoomPage />} />
          <Route path="/join" element={<JoinRoomPage />} />
          <Route path="*" element={<NotFoundPage />} />
        </Route>

        {/* Room pages: RoomProvider is inside RoomLayout's route so useParams works. */}
        <Route
          path="/room/:code"
          element={
            <RoomProvider>
              <RoomLayout />
            </RoomProvider>
          }
        >
          <Route index element={<RoomPage />} />
          <Route path="receipt" element={<ReceiptPage />} />
          <Route path="split" element={<SplitPage />} />
          <Route path="payment" element={<PaymentPage />} />
          <Route path="summary" element={<SummaryPage />} />
        </Route>
      </Routes>
    </AuthProvider>
  )
}

export default App
