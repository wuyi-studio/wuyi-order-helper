/**
 * Sync confirmed order to existing Google Apps Script (Sheets + Drive)
 */

async function postGasWithRetry(url, payload, timeoutMs = 45000, maxRetries = 2) {
  let lastErr = null;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(payload),
        signal: controller.signal
      });
      clearTimeout(timer);
      if (res.status >= 500 || res.status === 429) {
        throw new Error(`GAS HTTP ${res.status}`);
      }
      const text = await res.text();
      try {
        return JSON.parse(text);
      } catch {
        return { status: 'success', raw: text };
      }
    } catch (err) {
      clearTimeout(timer);
      lastErr = err;
      if (attempt < maxRetries) {
        await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
      }
    }
  }
  throw lastErr || new Error('GAS sync failed');
}

export function format12HourTime(rawTime) {
  if (!rawTime || typeof rawTime !== 'string') return '';
  const s = rawTime.trim();
  const mColon = s.match(/(?:(?:上午|下午|早上|中午|晚上)\s*)?(\d{1,2})[:：](\d{2})/);
  if (mColon) {
    let hh = parseInt(mColon[1], 10);
    const mm = mColon[2];
    if (hh > 12) hh -= 12;
    if (hh === 0) hh = 12;
    if (mm === '00') return `${hh}點`;
    if (mm === '30') return `${hh}點半`;
    return `${hh}點${mm}`;
  }
  return s;
}

export function buildCardFilename(dateTag, rawTime, lineName) {
  const time12 = format12HourTime(rawTime);
  const cleanDate = (dateTag || '').trim().replace(/[\/\\:*?"<>|]/g, '-');
  const cleanTime = (time12 || '').trim().replace(/[\/\\:*?"<>|]/g, '');
  const cleanName = (lineName || '客戶').trim().replace(/[\/\\:*?"<>|]/g, '_');
  return [cleanDate, cleanTime, cleanName].filter(Boolean).join(' ') + '.png';
}

export async function syncOrderToGoogle(env, draft, cardBase64DataUrl) {
  const gasUrl = env.GAS_WEBHOOK_URL;
  if (!gasUrl) throw new Error('GAS_WEBHOOK_URL not configured');

  const st = draft.parsed || {};
  const pickup = st.pickup || {};
  const customer = st.customer || {};
  const cake = st.cake || {};
  const flower = st.flower || {};
  const dateTag = pickup.dateTag || '';
  const lineName = (customer.lineName || customer.name || '客戶').trim().replace(/[\/\\:*?"<>|]/g, '_');
  const filename = buildCardFilename(dateTag, pickup.time || '', lineName);

  const sheetsPayload = {
    pickupDate: pickup.date || dateTag,
    dateTag,
    pickupTime: pickup.time || '',
    location: pickup.location || '台南市中西區友愛街93號',
    customerName: customer.name || lineName,
    customerPhone: customer.phone || '',
    lineName,
    orderType: st.orderType || 'cake',
    cakeSize: cake.size || '',
    cakeFlavor: cake.flavor || '',
    cakeInscription: cake.inscription || '',
    addon: cake.addon || '',
    flowerBudget: flower.budget || '',
    flowerColor: flower.color || '',
    flowerPaper: flower.paper || '',
    totalPrice: Number(draft.totalPrice) || 0,
    cakeText: draft.cakeText && draft.cakeText !== '無' ? draft.cakeText : '',
    flowerText: draft.flowerText && draft.flowerText !== '無' ? draft.flowerText : '',
    pricingText: draft.pricingText || '',
    filename,
    reviewStatus: '⏳ 待複查',
    nikkiChecked: false,
    rawText: draft.rawText || draft.cleanText || ''
  };

  const drivePayload = {
    action: 'uploadCardToDrive',
    folderId: env.DRIVE_FOLDER_ID || '1aFAvK33ML41x0JgHlCF6WcA6006Emq4J',
    filename,
    pickupDate: pickup.date || dateTag,
    dateTag,
    lineName,
    preserveExistingIfNoPhoto: !(draft.imageKeys && draft.imageKeys.length > 0),
    base64Image: cardBase64DataUrl
  };

  const [sheetsRes, driveRes] = await Promise.all([
    postGasWithRetry(gasUrl, sheetsPayload),
    postGasWithRetry(gasUrl, drivePayload)
  ]);

  return { filename, sheetsRes, driveRes };
}
