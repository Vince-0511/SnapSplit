import { Link } from 'react-router-dom'

/** NotFoundPage — fallback for invalid routes. */
function NotFoundPage() {
  return (
    <div className="py-16 text-center">
      <h1 className="text-2xl font-bold">Page not found</h1>
      <p className="mt-2 text-ink-secondary">
        The page you are looking for does not exist.
      </p>
      <Link to="/" className="mt-4 inline-block font-medium text-primary">
        Back to home
      </Link>
    </div>
  )
}

export default NotFoundPage
