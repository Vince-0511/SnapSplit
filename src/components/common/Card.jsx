/**
 * Card — white rounded container with a subtle shadow.
 * The building block of every SnapSplit screen.
 *
 * Usage:
 *   <Card>
 *     <h2>Receipt</h2>
 *     ...content...
 *   </Card>
 */

function Card({ className = '', children }) {
  return (
    <div className={`rounded-2xl bg-surface p-4 shadow-sm sm:p-5 ${className}`}>
      {children}
    </div>
  )
}

export default Card
