import { useState } from 'react'
import StatusResult from './StatusResult'
import './PhoneForm.css'

const PHONE_MIN_DIGITS = 7
const PHONE_MAX_DIGITS = 15

function PhoneForm() {
  const [phone, setPhone] = useState('')
  const [result, setResult] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  async function handleSubmit(e) {
    e.preventDefault()
    setResult(null)
    setError('')

    // Strip non-digits, same as index.php's preg_replace('/[^0-9]/', '', ...).
    const cleaned = phone.replace(/[^0-9]/g, '')
    setPhone(cleaned)

    if (cleaned.length < PHONE_MIN_DIGITS || cleaned.length > PHONE_MAX_DIGITS) {
      setResult({ phone: cleaned, statusType: 'invalid', status: '⚠️ Invalid Phone Number', detail: '' })
      return
    }

    setLoading(true)
    try {
      const res = await fetch('/api/verify-phone', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: cleaned }),
      })

      let data = null
      try {
        data = await res.json()
      } catch {
        // Non-JSON reply (e.g. a platform timeout page).
      }

      if (data && data.statusType) {
        setResult(data)
      } else {
        setError(
          (data && data.error) ||
            `⚠️ Unable to Verify - Do Not Transfer (request failed: ${res.status})`
        )
      }
    } catch (err) {
      setError(`⚠️ Unable to Verify - Do Not Transfer (${err.message})`)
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
          disabled={loading}
          onChange={(e) => {
            // A result always belongs to the number that was checked —
            // clear it as soon as the number is edited.
            setPhone(e.target.value)
            setResult(null)
            setError('')
          }}
          required
          placeholder="e.g. 1234567890"
        />
        <button type="submit" disabled={loading}>
          {loading ? 'Checking…' : 'Verify'}
        </button>
      </form>

      {error && (
        <div className="status">
          <div className="box warning">{error}</div>
        </div>
      )}

      {result && !error && <StatusResult result={result} />}
    </>
  )
}

export default PhoneForm
