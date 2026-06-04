import './StatusResult.css'

function StatusResult({ result }) {
  const isBlacklisted = result.statusType === 'blacklisted'

  return (
    <div className="status">
      <div className={`box ${isBlacklisted ? 'danger' : 'safe'}`}>
        <span className={isBlacklisted ? 'status-blink' : 'status-clean'}>
          {result.status}
        </span>
      </div>
    </div>
  )
}

export default StatusResult
