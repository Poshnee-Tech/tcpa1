const ALLOWED_IPS = process.env.ALLOWED_IPS
  ? process.env.ALLOWED_IPS.split(',').map((ip) => ip.trim()).filter(Boolean)
  : [];

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  // IP whitelisting — mirrors the PHP access control logic
  if (ALLOWED_IPS.length > 0) {
    const forwarded = req.headers['x-forwarded-for'];
    const clientIp = forwarded
      ? forwarded.split(',')[0].trim()
      : req.socket?.remoteAddress ?? '';

    if (!ALLOWED_IPS.includes(clientIp)) {
      return res.status(403).json({ error: 'Access denied. Your IP is blocked.' });
    }
  }

  const { phone } = req.body ?? {};

  if (!phone) {
    return res.status(400).json({ error: 'Phone number is required.' });
  }

  const cleanPhone = String(phone).replace(/[^0-9]/g, '');

  if (!cleanPhone) {
    return res.status(400).json({ error: 'Invalid phone number.' });
  }

  const blaApiKey = process.env.BLACKLIST_ALLIANCE_API_KEY;
  const tcpaUsername = process.env.TCPA_USERNAME;
  const tcpaPassword = process.env.TCPA_PASSWORD;

  if (!blaApiKey || !tcpaUsername || !tcpaPassword) {
    console.error('Missing required environment variables');
    return res.status(500).json({ error: 'Server configuration error.' });
  }

  try {
    // ── 1. BlacklistAlliance API ──────────────────────────────────────────────
    const blaUrl = `https://api.blacklistalliance.net/standard/api/v3/Lookup/key/${blaApiKey}/phone/${cleanPhone}/response/json`;
    const blaRes = await fetch(blaUrl);

    if (!blaRes.ok) {
      throw new Error(`BlacklistAlliance API error: ${blaRes.status}`);
    }

    const blaData = await blaRes.json();

    const blacklistCodes = ['federal-dnc', 'prelitigation2', 'anti-telemarketing'];
    const codes = blaData.code
      ? blaData.code.toLowerCase().split(',').map((c) => c.trim())
      : [];

    const isBlacklisted =
      blaData.message != null &&
      (
        blaData.message.toLowerCase().includes('dnc') ||
        blaData.message.toLowerCase().includes('blacklist') ||
        codes.some((c) => blacklistCodes.includes(c))
      );

    // ── 2. TCPA Litigator List API ────────────────────────────────────────────
    const credentials = Buffer.from(`${tcpaUsername}:${tcpaPassword}`).toString('base64');

    const formData = new URLSearchParams();
    formData.append('type', JSON.stringify(['tcpa', 'dnc']));
    formData.append('phone_number', cleanPhone);
    formData.append('contact_name', 'Unknown');

    const tcpaRes = await fetch('https://api.tcpalitigatorlist.com/scrub/phone/', {
      method: 'POST',
      headers: {
        Authorization: `Basic ${credentials}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: formData.toString(),
    });

    if (!tcpaRes.ok) {
      throw new Error(`TCPA Litigator API error: ${tcpaRes.status}`);
    }

    const tcpaData = await tcpaRes.json();

    const isTCPABad =
      tcpaData.results != null &&
      tcpaData.results.is_bad_number === true;

    // ── 3. Combine results (exact logic from index.php) ───────────────────────
    let status;
    let statusType;

    if (isBlacklisted || isTCPABad) {
      statusType = 'blacklisted';
      status = '❌ Blacklisted - Do not Transfer';
      if (isTCPABad && tcpaData.results?.status) {
        status += ` (${tcpaData.results.status})`;
      }
    } else {
      statusType = 'clean';
      status = '✅ Clean: Safe to transfer';
    }

    return res.status(200).json({ phone: cleanPhone, status, statusType });
  } catch (err) {
    console.error('Verification error:', err.message);
    return res.status(500).json({ error: 'Verification service error. Please try again.' });
  }
}
