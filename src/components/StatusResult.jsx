import './StatusResult.css'

// statusType (from /api/verify-phone) -> box style.
const BOX_CLASS = {
  blacklisted: 'danger',
  clean: 'safe',
  unverified: 'warning',
  invalid: 'warning',
}

const TEXT_CLASS = {
  blacklisted: 'status-blink',
  clean: 'status-clean',
}

function StatusResult({ result }) {
  const boxClass = BOX_CLASS[result.statusType] || 'warning'

  return (
    <div className="status">
      <div className={`box ${boxClass}`}>
        {result.phone && <div className="checked-phone">{result.phone}</div>}
        <span className={TEXT_CLASS[result.statusType]}>{result.status}</span>
        {result.detail && <div className="detail">{result.detail}</div>}
      </div>
    </div>
  )
}

export default StatusResult
