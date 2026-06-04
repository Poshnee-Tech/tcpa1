import { useState } from 'react'
import StatusResult from './StatusResult'
import './PhoneForm.css'

function PhoneForm() {
  const [phone, setPhone] = useState('')
  const [result, setResult] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  async function handleSubmit(e) {
    e.preventDefault()
    setLoading(true)
    setResult(null)
    setError('')

    try {
      const res = await fetch('/api/verify-phone', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone }),
      })

      const data = await res.json()

      if (!res.ok) {
        setError(data.error || 'Verification failed.')
      } else {
        setResult(data)
      }
    } catch {
      setError('Network error. Please try again.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <>
      <form onSubmit={handleSubmit}>
        <label htmlFor="phone">Phone Number:</label>
        <input
          id="phone"
          type="text"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          required
          placeholder="e.g. 1234567890"
        />
        <button type="submit" disabled={loading}>
          {loading ? 'Checking…' : 'Verify'}
        </button>
      </form>

      {error && (
        <div className="status">
          <div className="box danger">{error}</div>
        </div>
      )}

      {result && <StatusResult result={result} />}
    </>
  )
}

export default PhoneForm
