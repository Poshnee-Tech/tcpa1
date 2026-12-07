// api/verify-phone.js
// -----------------------------------------------------------------------------
// Vercel Serverless Function — TCPA / Blacklist phone-number verification.
//
// Mirrors the verification logic of index.php:
//   - Both APIs must positively confirm "clean" for a Clean result.
//   - Either API reporting bad  -> Blacklisted - Do Not Transfer.
//   - Anything else (API error, timeout, unrecognised reply, TCPA "unknown")
//     -> Unable to Verify - Do Not Transfer.  (Never fail open.)
//
// ALL secrets are read from process.env and are NEVER sent to the browser.
// -----------------------------------------------------------------------------

// BlacklistAlliance codes treated as a blacklist hit.
const BLACKLIST_CODES = ['federal-dnc', 'prelitigation2', 'anti-telemarketing'];

// TCPA status text that marks a number as bad (matches index.php's regex).
const TCPA_BAD_STATUS = /dnc|blacklist|litigator|complainer|prelitigation/;

// Values index.php accepts as "true" for is_bad_number / clean.
const TRUTHY = [true, 1, '1', 'true'];

// Per-call timeout. The two calls run in parallel, so the function stays well
// inside its maxDuration (set in vercel.json).
const API_TIMEOUT_MS = 20000;

const PHONE_MIN_DIGITS = 7;
const PHONE_MAX_DIGITS = 15;

const MESSAGES = {
  blacklisted: '❌ Blacklisted - Do Not Transfer',
  clean: '✅ Clean: Safe to Transfer',
  unverified: '⚠️ Unable to Verify - Do Not Transfer',
  invalid: '⚠️ Invalid Phone Number',
};

// -----------------------------------------------------------------------------
// IP allowlist
// -----------------------------------------------------------------------------

// On Vercel, x-real-ip / x-vercel-forwarded-for are set by Vercel's edge and
// cannot be supplied by the client. x-forwarded-for is the local-dev fallback.
function getClientIp(req) {
  const h = req.headers || {};
  const ip =
    h['x-real-ip'] ||
    h['x-vercel-forwarded-for'] ||
    String(h['x-forwarded-for'] || '').split(',')[0] ||
    (req.socket && req.socket.remoteAddress) ||
    '';
  // Normalize IPv6-mapped IPv4 addresses, e.g. "::ffff:1.2.3.4" -> "1.2.3.4".
  return String(ip).trim().replace(/^::ffff:/, '');
}

// Configure via ALLOWED_IPS (comma-separated). If it is empty:
//   - Vercel production / preview -> deny everyone (fail closed, so the paid
//     APIs are never open to the internet)
//   - local dev -> allow everyone
function isIpAllowed(req) {
  const allowed = (process.env.ALLOWED_IPS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  if (allowed.length === 0) {
    const env = process.env.VERCEL_ENV;
    if (env === 'production' || env === 'preview') {
      console.error(`ALLOWED_IPS is not set in ${env}; denying all requests.`);
      return false;
    }
    return true;
  }

  return allowed.includes(getClientIp(req));
}

// -----------------------------------------------------------------------------
// Common HTTP request (same failure rules as index.php's apiRequest)
// -----------------------------------------------------------------------------

async function apiRequest(url, { username, password, postData } = {}) {
  const headers = {};
  // redirect: 'error' — index.php's cURL never follows redirects; a moved
  // endpoint must be an error, not a 200 from some other page.
  const init = {
    headers,
    redirect: 'error',
    signal: AbortSignal.timeout(API_TIMEOUT_MS),
  };

  if (username !== undefined) {
    const auth = Buffer.from(`${username}:${password}`).toString('base64');
    headers.Authorization = `Basic ${auth}`;
  }

  if (postData !== undefined) {
    init.method = 'POST';
    init.body = JSON.stringify(postData);
    headers['Content-Type'] = 'application/json';
    headers.Accept = 'application/json';
  }

  let resp;
  try {
    resp = await fetch(url, init);
  } catch (err) {
    const reason = err && err.name === 'TimeoutError' ? 'timed out' : err.message;
    throw new Error('Connection failed: ' + reason);
  }

  if (resp.status < 200 || resp.status >= 300) {
    throw new Error('API HTTP Error: ' + resp.status);
  }

  const text = await resp.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('Invalid API JSON response.');
  }

  if (data === null || typeof data !== 'object') {
    throw new Error('Invalid API JSON response.');
  }

  return data;
}

// -----------------------------------------------------------------------------
// 1) BlacklistAlliance  -> 'bad' | 'clean'  (throws on error)
// -----------------------------------------------------------------------------

async function checkBlacklist(phone, apiKey) {
  if (!apiKey) {
    throw new Error('Blacklist API key missing.');
  }

  const url =
    'https://api.blacklistalliance.net/standard/api/v3/Lookup/key/' +
    encodeURIComponent(apiKey) +
    '/phone/' +
    encodeURIComponent(phone) +
    '/response/json';

  const data = await apiRequest(url);

  const message = String(data.message ?? '').toLowerCase();
  const codes = String(data.code ?? '')
    .toLowerCase()
    .split(',')
    .map((c) => c.trim());

  const isBad =
    message.includes('dnc') ||
    message.includes('blacklist') ||
    BLACKLIST_CODES.some((code) => codes.includes(code));

  if (isBad) {
    return { result: 'bad', detail: '' };
  }

  if (data.message == null && data.code == null) {
    throw new Error('Unrecognized Blacklist API response.');
  }

  // Every genuine reply (clean or not) carries status "success". Anything else
  // (invalid key, out of credits, rate limit sent with HTTP 200) must not be
  // read as clean.
  if (String(data.status ?? '').toLowerCase() !== 'success') {
    throw new Error(
      'Blacklist API did not report success: ' + String(data.message ?? data.status ?? '')
    );
  }

  return { result: 'clean', detail: '' };
}

// -----------------------------------------------------------------------------
// 2) TCPA Litigator List  -> 'bad' | 'clean' | 'unknown'  (throws on error)
// -----------------------------------------------------------------------------

function statusToText(value) {
  if (value == null) return '';
  if (Array.isArray(value)) return value.join(' ');
  if (typeof value === 'object') return Object.values(value).join(' ');
  return String(value);
}

async function checkTCPA(phone, username, password) {
  if (!username) {
    throw new Error('TCPA username missing.');
  }
  if (!password) {
    throw new Error('TCPA password missing.');
  }

  const data = await apiRequest('https://api.tcpalitigatorlist.com/scrub/phone/', {
    username,
    password,
    postData: {
      phone_number: phone,
      contact_name: 'Unknown',
      type: 'all',
    },
  });

  const results = data.results;
  if (results === null || typeof results !== 'object') {
    throw new Error('Unexpected TCPA response.');
  }

  const isBad = TRUTHY.includes(results.is_bad_number ?? false);
  const isClean = TRUTHY.includes(results.clean ?? false);

  const statusText = statusToText(results.status_array);
  const apiStatus = statusToText(results.status);
  const hasBadStatus = TCPA_BAD_STATUS.test(
    `${statusText} ${apiStatus}`.toLowerCase()
  );

  if (isBad || hasBadStatus) {
    return { result: 'bad', detail: (apiStatus || statusText).trim() };
  }

  if (isClean) {
    return { result: 'clean', detail: '' };
  }

  return { result: 'unknown', detail: '' };
}

// Run a check, turning any thrown error into an 'error' result (like the
// try/catch around each API in index.php) — and log it so failures are
// visible in the Vercel function logs instead of silently disappearing.
async function runCheck(name, fn) {
  try {
    return await fn();
  } catch (err) {
    console.error(`[${name}] check failed: ${err.message}`);
    return { result: 'error', detail: '' };
  }
}

// -----------------------------------------------------------------------------
// Handler
// -----------------------------------------------------------------------------

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  if (!isIpAllowed(req)) {
    return res.status(403).json({ error: 'Access denied. Your IP is blocked.' });
  }

  // Body may arrive already parsed (Vercel) or as a raw string — handle both.
  let body = req.body;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch {
      body = {};
    }
  }

  const phone = String((body && body.phone) || '').replace(/[^0-9]/g, '');

  if (phone.length < PHONE_MIN_DIGITS || phone.length > PHONE_MAX_DIGITS) {
    return res.status(400).json({
      phone,
      statusType: 'invalid',
      status: MESSAGES.invalid,
      detail: '',
    });
  }

  const [blacklist, tcpa] = await Promise.all([
    runCheck('blacklist', () =>
      checkBlacklist(phone, process.env.BLACKLIST_ALLIANCE_API_KEY)
    ),
    runCheck('tcpa', () =>
      checkTCPA(phone, process.env.TCPA_USERNAME, process.env.TCPA_PASSWORD)
    ),
  ]);

  let statusType;
  let detail = '';

  if (blacklist.result === 'bad' || tcpa.result === 'bad') {
    // Either API reports blacklist / DNC.
    statusType = 'blacklisted';
    detail = tcpa.detail;
  } else if (blacklist.result === 'clean' && tcpa.result === 'clean') {
    // Both APIs confirm clean.
    statusType = 'clean';
  } else {
    // Any API failed or could not verify.
    statusType = 'unverified';
    const failed = [];
    if (blacklist.result !== 'clean') failed.push('Blacklist');
    if (tcpa.result !== 'clean') failed.push('TCPA');
    detail = `${failed.join(' & ')} check could not be completed`;
  }

  return res.status(200).json({
    phone,
    statusType,
    status: MESSAGES[statusType],
    detail,
    checks: { blacklist: blacklist.result, tcpa: tcpa.result },
  });
}
