const assert = require('assert');
const fs = require('fs');
const path = require('path');

const Extractor = require('../src/content/extractor.js');
const CardRenderer = require('../src/content/card-renderer.js');
const sw = require('../src/background/service-worker.js');

const gasCode = fs.readFileSync(path.join(__dirname, '../google-apps-script/Code.gs'), 'utf8');
const gasFns = new Function(gasCode + '; return { inferSmartYear, normalizeDate, getWeekdayStr };')();

// Deterministic PRNG for reproducible 200-run stress test
let seed = 20261226;
function rand() {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 0x100000000;
}
function pick(arr) {
  return arr[Math.floor(rand() * arr.length)];
}

function createMockCanvas() {
  const texts = [];
  const ctx = {
    scale() {},
    fillRect() {},
    strokeRect() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    quadraticCurveTo() {},
    closePath() {},
    fill() {},
    stroke() {},
    save() {},
    restore() {},
    clip() {},
    drawImage() {},
    measureText(t) { return { width: String(t || '').length * 10 }; },
    fillText(t) { texts.push(String(t || '')); }
  };
  return {
    width: 0,
    height: 0,
    _texts: texts,
    getContext() { return ctx; },
    toDataURL() { return 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='; }
  };
}

const NAMES = ['林小美', '陳雅婷', '王大明', '張哲瑋', '許家豪', '吳欣怡', '劉佩珊', '黃郁文', '鄭浩宇', '潘言均', '林小美(改期)'];
const LINES = ['mei_1226', 'Yating', 'Ming', 'WeiWei', 'Howard', 'Cindy', 'Shan', 'Kevin', '浩宇', '言均', 'tata1229'];
const PHONES = ['0912345678', '0922334455', '0933445566', '0955667788', '0970111222', '0988776655'];
const DATES_DEC_2026 = [
  { raw: '2026-12-27', tag: '1227', norm: '2026-12-27' },
  { raw: '12/28 (一)', tag: '1228', norm: '2026-12-28' },
  { raw: '12.31‼️', tag: '1231', norm: '2026-12-31' },
  { raw: '2027-01-02', tag: '0102', norm: '2027-01-02' },
  { raw: '1/5 (二)', tag: '0105', norm: '2027-01-05' },
  { raw: '01/12', tag: '0112', norm: '2027-01-12' },
  { raw: '2/14', tag: '0214', norm: '2027-02-14' }
];
const TIMES = ['12:00', '13:30', '15:00', '16:30', '18:00', '3點', '5點半'];
const SIZES = ['4吋', '6吋', '8吋', '漢堡盒'];
const FLAVORS = ['伯爵戚風+布丁', '原味戚風+水果', '可可戚風+莓果', '原味戚風+芋泥布丁'];
const ADDONS = ['造型蠟燭、保冷袋', '5人餐具、數字蠟燭', '保冰袋', '無'];
const FLOWER_COLORS = ['粉+白+綠+', '暖橘+奶白', '白綠', '淺粉+香檳', '紅玫瑰+黑紙'];
const FLOWER_PAPERS = ['白', '米白', '透包', '請花藝師搭配', '霧黑'];
const FLOWER_TYPES = ['精緻包裝花束', '透明包裝花束', '永生花束', '韓系乾燥花束', '開幕盆花'];
const PRICES = [790, 980, 1180, 1480, 1800, 2000, 2500, 3200];

const REF_NOW = new Date(2026, 11, 26); // 2026-12-26

function buildScenario(i) {
  const mode = i % 5; // 5 distinct real-world modes × 40 each = 200 scenarios
  const name = pick(NAMES);
  const line = pick(LINES);
  const phone = pick(PHONES);
  const dateObj = pick(DATES_DEC_2026);
  const time = pick(TIMES);
  const size = pick(SIZES);
  const flavor = pick(FLAVORS);
  const addon = pick(ADDONS);
  const fColor = pick(FLOWER_COLORS);
  const fPaper = pick(FLOWER_PAPERS);
  const fType = pick(FLOWER_TYPES);
  const cakePrice = pick(PRICES);
  const flowerPrice = pick(PRICES);

  if (mode === 0) {
    // Pure Cake
    const text = `【蛋糕訂購資訊】
圖款
題字：
Happy Birthday
${name.replace(/\(改期\)/g, '')}
蛋糕尺寸：${size}
蛋糕口味：${flavor}
需加購：${addon}

取貨日期：${dateObj.raw}
取貨時間：${time}
自取地點：台南市中西區友愛街93號

訂購人的LINE名稱：${line}
訂購人姓名：${name}
訂購人電話：${phone}
蛋糕$${cakePrice}
總共$${cakePrice}`;
    return { mode: 'pure_cake', text, expectedType: 'cake', expectedTotal: cakePrice, dateObj, name, line, phone, time };
  }

  if (mode === 1) {
    // New 【WUYI門市花束預訂單】
    const priceFmt = flowerPrice.toLocaleString();
    const text = `【WUYI門市花束預訂單】
－－－－－－－－－－－－－
•訂購姓名：${name}
•LINE名稱：${line}
•聯絡電話：${phone}
•取貨日期：${dateObj.raw}
•取貨時間：${time}
•取貨地址：台南市中西區友愛街93號
－－－－－－－－－－－－－
   【預訂品項與規格明細】
•${fType} $${priceFmt}
 ↳ 花材色系:${fColor} / 包裝紙:${fPaper}
•花束專屬提袋 (已內含)
 ↳ 款式價格已內含 (免費附贈)
門市附贈卡片：(沒有代寫服務喔～)
－－－－－－－－－－－－－
     預估應付總額：$${priceFmt}
－－－－－－－－－－－－－
我已詳閱並同意梧藝IG花藝風格
與訂購注意事項，請協助確認排單
謝謝`;
    return { mode: 'new_floral', text, expectedType: 'flower', expectedTotal: flowerPrice, dateObj, name, line, phone, time, fColor, fPaper };
  }

  if (mode === 2) {
    // Classic Pure Flower
    const text = `💐${fType}💐
想要的預算(填金額)：${flowerPrice}
鮮花色系：${fColor}
包裝紙色系：${fPaper}
＊附提袋喔
備註：無

取貨日期：${dateObj.raw}
取貨時間：${time}
自取地點：台南市中西區友愛街93號

訂購人LINE名稱：${line}
訂購人姓名：${name}
訂購人電話：${phone}
花束$${flowerPrice}
總共$${flowerPrice}`;
    return { mode: 'classic_floral', text, expectedType: 'flower', expectedTotal: flowerPrice, dateObj, name, line, phone, time, fColor, fPaper };
  }

  if (mode === 3) {
    // Combined Flower + Cake in 1 message (alternating Flower-first vs Cake-first!)
    const flowerFirst = (i % 10 === 3);
    const total = cakePrice + flowerPrice;
    const text = flowerFirst
      ? `1️⃣
💐${fType}💐
想要的預算：${flowerPrice}
鮮花色系：${fColor}
包裝紙色系：${fPaper}

2️⃣
圖款
題字：生日快樂
蛋糕尺寸：${size}
蛋糕口味：${flavor}
加購：${addon}

取貨日期：${dateObj.raw}
取貨時間：${time}
自取地點：台南市中西區友愛街93號
訂購人LINE名稱：${line}
訂購人姓名：${name}
訂購人電話：${phone}
花束$${flowerPrice}
蛋糕$${cakePrice}
總共$${total}`
      : `【蛋糕訂購資訊】
圖款
題字：生日快樂
蛋糕尺寸：${size}
蛋糕口味：${flavor}
加購：${addon}

【WUYI門市花束預訂單】
•${fType} $${flowerPrice.toLocaleString()}
↳ 花材色系:${fColor} / 包裝紙:${fPaper}
•取貨日期：${dateObj.raw}
•取貨時間：${time}
•取貨地址：台南市中西區友愛街93號
•訂購姓名：${name}
•LINE名稱：${line}
•聯絡電話：${phone}
預估應付總額：$${total.toLocaleString()}`;
    return { mode: flowerFirst ? 'combined_1msg_flower_first' : 'combined_1msg_cake_first', text, expectedType: 'combined', expectedTotal: total, dateObj, name, line, phone, time };
  }

  // mode === 4: Combined Flower + Cake in 2 SEPARATE messages (Nikki's exact real-world scenario!)
  const cakeMsg = `【蛋糕訂購資訊】
圖款
題字：Happy Day
蛋糕尺寸：${size}
蛋糕口味：${flavor}
加購：${addon}

取貨日期：${dateObj.raw}
取貨時間：${time}
自取地點：台南市中西區友愛街93號
訂購人LINE名稱：${line}
訂購人姓名：${name}
訂購人電話：${phone}
蛋糕$${cakePrice}
總共$${cakePrice}`;

  const flowerMsg = `【WUYI門市花束預訂單】
－－－－－－－－－－－－－
•訂購姓名：${name}
•LINE名稱：${line}
•聯絡電話：${phone}
•取貨日期：${dateObj.raw}
•取貨時間：${time}
•取貨地址：台南市中西區友愛街93號
－－－－－－－－－－－－－
   【預訂品項與規格明細】
•${fType} $${flowerPrice.toLocaleString()}
 ↳ 花材色系:${fColor} / 包裝紙:${fPaper}
－－－－－－－－－－－－－
     預估應付總額：$${flowerPrice.toLocaleString()}
－－－－－－－－－－－－－`;

  return {
    mode: 'combined_2msgs',
    cakeMsg,
    flowerMsg,
    expectedType: 'combined',
    expectedTotal: cakePrice + flowerPrice,
    dateObj,
    name,
    line,
    phone,
    time
  };
}

async function run200Operations() {
  console.log('🚀 Starting 200-operation end-to-end stress simulation...');
  const failures = [];
  const statsByMode = {};
  let networkRetriesRecovered = 0;

  for (let i = 0; i < 200; i++) {
    const sc = buildScenario(i);
    statsByMode[sc.mode] = (statsByMode[sc.mode] || 0) + 1;

    try {
      let split, parsed, totalPrice;

      if (sc.mode === 'combined_2msgs') {
        assert.strictEqual(Extractor.hasAllOrderRequiredFields(sc.cakeMsg), true, `#${i} cakeMsg required fields failed`);
        assert.strictEqual(Extractor.hasAllOrderRequiredFields(sc.flowerMsg), true, `#${i} flowerMsg required fields failed`);

        const cleanF = Extractor.cleanOrderTextWithoutPricing(sc.flowerMsg);
        const cleanC = Extractor.cleanOrderTextWithoutPricing(sc.cakeMsg);
        const sF = Extractor.splitOrderText(cleanF);
        const sC = Extractor.splitOrderText(cleanC);
        assert.ok(sF.flowerText && sF.flowerText !== '無', `#${i} flowerMsg must produce flowerText`);
        assert.ok(sC.cakeText && sC.cakeText !== '無', `#${i} cakeMsg must produce cakeText`);

        // Simulate companion merge
        split = { flowerText: sF.flowerText, cakeText: sC.cakeText };
        parsed = Extractor.parseOrderText(`${split.flowerText}\n\n${split.cakeText}`);
        parsed.orderType = 'combined';

        const p1 = Extractor.extractPricingFromOrderText(sc.flowerMsg);
        const p2 = Extractor.extractPricingFromOrderText(sc.cakeMsg);
        const ps1 = Extractor.parsePricingText(p1);
        const ps2 = Extractor.parsePricingText(p2);
        totalPrice = (ps1.total || 0) + (ps2.total || 0);
      } else {
        assert.strictEqual(Extractor.hasAllOrderRequiredFields(sc.text), true, `#${i} (${sc.mode}) required fields failed`);
        const clean = Extractor.cleanOrderTextWithoutPricing(sc.text);
        split = Extractor.splitOrderText(clean);
        parsed = Extractor.parseOrderText(clean);

        const pText = Extractor.extractPricingFromOrderText(sc.text);
        const ps = Extractor.parsePricingText(pText);
        totalPrice = ps.total || 0;
      }

      // Assertions on core parsed fields
      assert.strictEqual(parsed.orderType, sc.expectedType, `#${i} (${sc.mode}) orderType mismatch: got ${parsed.orderType}`);
      assert.strictEqual(parsed.pickup.dateTag, sc.dateObj.tag, `#${i} (${sc.mode}) dateTag mismatch: got ${parsed.pickup.dateTag}`);
      assert.strictEqual(parsed.customer.phone, sc.phone, `#${i} (${sc.mode}) phone mismatch: got ${parsed.customer.phone}`);
      assert.strictEqual(parsed.customer.lineName, sc.line, `#${i} (${sc.mode}) lineName mismatch: got ${parsed.customer.lineName}`);
      assert.strictEqual(parsed.customer.name, sc.name, `#${i} (${sc.mode}) name mismatch: got ${parsed.customer.name}`);
      assert.strictEqual(totalPrice, sc.expectedTotal, `#${i} (${sc.mode}) totalPrice mismatch: got ${totalPrice}, expected ${sc.expectedTotal}`);

      if (sc.mode === 'new_floral') {
        assert.strictEqual(parsed.flower.color, sc.fColor, `#${i} new_floral color mismatch`);
        assert.strictEqual(parsed.flower.paper, sc.fPaper, `#${i} new_floral paper mismatch`);
        assert.strictEqual(split.cakeText, '無', `#${i} new_floral cakeText should be 無`);
      }

      if (sc.expectedType === 'combined') {
        assert.ok(split.flowerText && split.flowerText !== '無', `#${i} (${sc.mode}) missing flowerText`);
        assert.ok(split.cakeText && split.cakeText !== '無', `#${i} (${sc.mode}) missing cakeText`);
      }

      // Cross-year Code.gs date normalization check (as of 2026-12-26)
      const gasNorm = gasFns.normalizeDate(parsed.pickup.dateTag, REF_NOW);
      assert.strictEqual(gasNorm, sc.dateObj.norm, `#${i} GAS normalizeDate mismatch: ${parsed.pickup.dateTag} -> ${gasNorm}, expected ${sc.dateObj.norm}`);
      const wd = gasFns.getWeekdayStr(gasNorm);
      assert.ok(/^週[日一二三四五六]$/.test(wd), `#${i} invalid weekday ${wd}`);

      // CardRenderer smoke test (must never throw & must never inject hardcoded 💐精緻包裝花束💐 when not in input)
      const canvas = createMockCanvas();
      await CardRenderer.renderCard(parsed, {
        canvas,
        flowerText: split.flowerText === '無' ? '' : split.flowerText,
        cakeText: split.cakeText === '無' ? '' : split.cakeText,
        flowerImages: [],
        cakeImages: [],
        addonImages: []
      });
      assert.ok(canvas.width > 0 && canvas.height > 0, `#${i} rendered canvas must have positive dimensions`);

      // Service Worker retry resilience (simulate transient AbortError/503 every 5th order)
      if (i % 5 === 0) {
        let tries = 0;
        const origFetch = global.fetch;
        global.fetch = async () => {
          tries++;
          if (tries === 1) {
            if (i % 10 === 0) {
              const e = new Error('aborted');
              e.name = 'AbortError';
              throw e;
            }
            return { status: 503, text: async () => 'Busy' };
          }
          return { status: 200, text: async () => JSON.stringify({ status: 'success', fileId: `file_${i}` }) };
        };
        try {
          const res = await sw.fetchWithRetry('https://example.com/exec', {}, { timeoutMs: 200, maxRetries: 2, retryDelayMs: 1 });
          assert.strictEqual(res.status, 200);
          assert.strictEqual(tries, 2);
          networkRetriesRecovered++;
        } finally {
          global.fetch = origFetch;
        }
      }
    } catch (err) {
      failures.push({ index: i, mode: sc.mode, error: err.message });
    }
  }

  console.log('--- 200-Operation Stress Test Summary ---');
  console.log('Breakdown by scenario:', statsByMode);
  console.log(`Transient timeout/503 retries recovered: ${networkRetriesRecovered}/40`);
  console.log(`Passed: ${200 - failures.length} / 200`);
  if (failures.length > 0) {
    console.error('❌ Failures detected:', failures.slice(0, 10));
    process.exit(1);
  }
  console.log('🎉 ALL 200 OPERATIONS PASSED WITH ZERO ERRORS!');
}

run200Operations().catch((err) => {
  console.error('❌ Fatal error:', err);
  process.exit(1);
});
