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
    console.log('✅ Test 6 passed: tools/index.html timeout, retry, and dynamic date fallback verified');
  }

  console.log('🎉 All timeout resilience & cloud sync tests passed!');
}

runTests().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
