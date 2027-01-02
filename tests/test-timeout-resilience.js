const assert = require('assert');
const fs = require('fs');
const path = require('path');

const sw = require('../src/background/service-worker.js');

async function runTests() {
  console.log('--- Running Timeout Resilience & Cloud Sync Tests ---');

  // 1. fetchWithRetry retries on AbortError and succeeds
  {
    let attempts = 0;
    const origFetch = global.fetch;
    global.fetch = async () => {
      attempts++;
      if (attempts === 1) {
        const err = new Error('The operation was aborted');
        err.name = 'AbortError';
        throw err;
      }
      return { status: 200, text: async () => '{"status":"success"}' };
    };
    try {
      const res = await sw.fetchWithRetry('https://example.com/exec', {}, { timeoutMs: 200, maxRetries: 2, retryDelayMs: 10 });
      assert.strictEqual(attempts, 2, 'Should retry once after AbortError');
      assert.strictEqual(res.status, 200);
      console.log('✅ Test 1 passed: fetchWithRetry recovers after AbortError timeout');
    } finally {
      global.fetch = origFetch;
    }
  }

  // 2. fetchWithRetry retries on HTTP 503 and succeeds
  {
    let attempts = 0;
    const origFetch = global.fetch;
    global.fetch = async () => {
      attempts++;
      if (attempts < 3) {
        return { status: 503, text: async () => 'Service Unavailable' };
      }
      return { status: 200, text: async () => '{"status":"success"}' };
    };
    try {
      const res = await sw.fetchWithRetry('https://example.com/exec', {}, { timeoutMs: 200, maxRetries: 2, retryDelayMs: 10 });
      assert.strictEqual(attempts, 3, 'Should retry twice on HTTP 503');
      assert.strictEqual(res.status, 200);
      console.log('✅ Test 2 passed: fetchWithRetry recovers after HTTP 503');
    } finally {
      global.fetch = origFetch;
    }
  }

  // 3. syncToGoogleSheets surfaces Code.gs status:"error" as success:false
  {
    const origFetch = global.fetch;
    global.fetch = async () => ({
      status: 200,
      text: async () => JSON.stringify({ status: 'error', message: 'Spreadsheet locked' })
    });
    try {
      const resp = await new Promise((resolve) => {
        sw.handleMessage(
          { action: 'syncToGoogleSheets', url: 'https://example.com/exec', payload: { dateTag: '1204' } },
          {},
          resolve
        );
      });
      assert.strictEqual(resp.success, false, 'status:"error" must return success:false');
      assert.strictEqual(resp.error, 'Spreadsheet locked');
      console.log('✅ Test 3 passed: syncToGoogleSheets surfaces Code.gs error cleanly');
    } finally {
      global.fetch = origFetch;
    }
  }

  // 4. Static checks on content.js & popup.js for runtimeErr + sheetErr handling
  for (const relPath of ['src/content/content.js', 'src/popup/popup.js']) {
    const src = fs.readFileSync(path.join(__dirname, '..', relPath), 'utf8');
    assert.ok(src.includes('chrome.runtime.lastError'), `${relPath} must check chrome.runtime.lastError`);
    assert.ok(src.includes('const sheetErr = (syncRes && syncRes.error)'), `${relPath} must check syncRes.error before claiming sheet synced`);
    assert.ok(src.includes('雲端連線異常（試算表：'), `${relPath} must report dual failure accurately`);
  }
  console.log('✅ Test 4 passed: content.js & popup.js handle lastError and dual-failure reporting');

  // 5. Static checks on Code.gs for LockService, CacheService throttling, and Drive search cap
  {
    const gas = fs.readFileSync(path.join(__dirname, '..', 'google-apps-script/Code.gs'), 'utf8');
    assert.ok(gas.includes('function doGet(e)'), 'Code.gs must include doGet(e) for health check and calendar events');
    assert.ok(gas.includes('LockService.getScriptLock()'), 'Code.gs must use ScriptLock');
    assert.ok(gas.includes('CacheService.getScriptCache()'), 'Code.gs must throttle dashboard rebuilds');
    assert.ok(gas.includes('matchedOrders.length === 0 && !data.skipDriveSearch'), 'Code.gs must skip full Drive scan when sheet match exists');
    assert.ok(gas.includes('driveChecked < 5'), 'Code.gs must cap Drive scan count');
    console.log('✅ Test 5 passed: Code.gs concurrency lock & performance optimizations verified');
  }

  // 6. Static checks on tools/index.html
  {
    const html = fs.readFileSync(path.join(__dirname, '..', 'tools/index.html'), 'utf8');
    assert.ok(!html.includes("'2026-11-21'"), 'tools/index.html must not hardcode 2026-11-21');
    assert.ok(html.includes('timeoutMs = 50000, maxRetries = 2'), 'tools/index.html postToGas must have 50s timeout and retries');
    assert.ok(html.includes('inferSmartYearWeb'), 'tools/index.html must use cross-year smart year inference');
    console.log('✅ Test 6 passed: tools/index.html timeout, retry, and cross-year date fallback verified');
  }

  // 7. Cross-year 2026 -> 2027 date normalization logic in Code.gs
  {
    const gas = fs.readFileSync(path.join(__dirname, '..', 'google-apps-script/Code.gs'), 'utf8');
    assert.ok(gas.includes('function inferSmartYear('), 'Code.gs must define inferSmartYear');
    assert.ok(!gas.includes('sName.indexOf(monthNum + "月") >= 0'), 'Code.gs must not use substring indexOf that matches 11月 for 1月');
    const fn = new Function(gas + '; return { inferSmartYear, normalizeDate };');
    const { inferSmartYear, normalizeDate } = fn();
    const dec2026 = new Date(2026, 11, 14); // 2026-12-14
    assert.strictEqual(inferSmartYear(1, dec2026), 2027, 'Jan order placed in Dec 2026 must resolve to 2027');
    assert.strictEqual(inferSmartYear(12, dec2026), 2026, 'Dec order placed in Dec 2026 must resolve to 2026');
    assert.strictEqual(normalizeDate('0105', dec2026), '2027-01-05', '0105 in Dec 2026 must normalize to 2027-01-05');
    assert.strictEqual(normalizeDate('1/8', dec2026), '2027-01-08', '1/8 in Dec 2026 must normalize to 2027-01-08');
    assert.strictEqual(normalizeDate('12/25', dec2026), '2026-12-25', '12/25 in Dec 2026 must normalize to 2026-12-25');
    const jan2027 = new Date(2027, 0, 5); // 2027-01-05
    assert.strictEqual(inferSmartYear(12, jan2027), 2026, 'Dec lookup in Jan 2027 must resolve to 2026');
    assert.ok(!gas.includes('今日取件即時清單'), 'Code.gs dashboard must remove 今日取件即時清單');
    assert.ok(gas.includes('月度營運分析') && gas.includes('週度營運分析') && gas.includes('每日營業額'), 'Code.gs dashboard must include monthly, weekly, and right-side daily revenue analytics');
    console.log('✅ Test 7 passed: Cross-year 2026->2027 date inference & monthly/weekly/daily dashboard verified');
  }

  // 8. Feature #1 (failed-sync retry queue), #2 (pre-flight validation), no hardcoded 💐精緻包裝花束💐, and flower+cake companion merge
  for (const relPath of ['src/content/content.js', 'src/popup/popup.js']) {
    const src = fs.readFileSync(path.join(__dirname, '..', relPath), 'utf8');
    assert.ok(src.includes('wuyi_failed_sync_queue'), `${relPath} must implement failed-sync queue`);
    assert.ok(src.includes('btnRetryFailedSync'), `${relPath} must wire retry-only cloud button`);
    assert.ok(src.includes('function validateOrderBeforeSend('), `${relPath} must implement pre-flight validation`);
    assert.ok(!src.includes('💐精緻包裝花束💐\\n'), `${relPath} must NOT forcibly prepend 💐精緻包裝花束💐 to flower notes`);
    assert.ok(src.includes('已自動合併同日「花束＋蛋糕」'), `${relPath} must auto-merge same-day companion flower+cake orders`);
  }
  console.log('✅ Test 8 passed: Feature #1, #2, clean floral header, and flower+cake auto-merge verified');

  // 9. HD LINE image URL upgrade, blank template rejection, and order revision mode / same-fileId Drive update
  {
    const hdList = sw.getHdLineImageCandidates('https://chat.line.biz/api/v1/bots/123/messages/456/content/preview');
    assert.strictEqual(hdList[0], 'https://chat.line.biz/api/v1/bots/123/messages/456/content', 'Must upgrade /content/preview to /content first');
    assert.strictEqual(hdList[1], 'https://chat.line.biz/api/v1/bots/123/messages/456/content/preview', 'Must keep original URL as fallback');

    const Extractor = require('../src/content/extractor.js');
    const blankTemplate = `取貨日期：\n取貨時間：\n自取地點：台南市中西區友愛街93號\n訂購人LINE名稱：\n訂購人姓名：\n訂購人電話：`;
    assert.strictEqual(Extractor.hasAllOrderRequiredFields(blankTemplate), false, 'Blank shop template must NOT be grabbed as an order');

    const gas = fs.readFileSync(path.join(__dirname, '..', 'google-apps-script/Code.gs'), 'utf8');
    assert.ok(gas.includes('upload/drive/v3/files/'), 'Code.gs must support same-fileId in-place Drive update');
    assert.ok(gas.includes('🔄 已修改待複查'), 'Code.gs must mark modified orders as 🔄 已修改待複查');

    for (const relPath of ['src/content/content.js', 'src/popup/popup.js']) {
      const src = fs.readFileSync(path.join(__dirname, '..', relPath), 'utf8');
      assert.ok(src.includes('chkOrderRevision'), `${relPath} must wire revision mode checkbox`);
      assert.ok(src.includes('chkKeepImagesOnScrape'), `${relPath} must wire keep-images-on-scrape checkbox`);
      assert.ok(src.includes('forceOverwrite: isOrderRevision'), `${relPath} must pass forceOverwrite on revision`);
    }
    console.log('✅ Test 9 passed: HD LINE image upgrade, blank template filter, revision mode & same-fileId update verified');
  }

  console.log('🎉 All timeout resilience & cloud sync tests passed!');
}

runTests().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
