import assert from 'node:assert';
import crypto from 'node:crypto';
import Extractor from '../src/extractor.js';
import { verifyLineSignature, buildAdminConfirmFlex, buildCustomerConfirmText, buildPendingListFlex } from '../src/line.js';
import { renderCardHtml, renderMobileEditPage, renderAdminDashboardPage } from '../src/card-html.js';
import { buildCardFilename } from '../src/gas.js';

async function runTests() {
  console.log('--- Running Cloudflare Auto-Order Worker Unit Tests ---');

  // 1. LINE HMAC-SHA256 signature verification
  {
    const secret = 'test_channel_secret_123';
    const body = JSON.stringify({ events: [] });
    const sig = crypto.createHmac('sha256', secret).update(body).digest('base64');
    assert.strictEqual(await verifyLineSignature(body, sig, secret), true, 'Valid signature must pass');
    assert.strictEqual(await verifyLineSignature(body, 'invalid_sig', secret), false, 'Invalid signature must fail');
    console.log('✅ Test 1 passed: LINE HMAC-SHA256 signature verification');
  }

  // 2. Standard WUYI Floral Pre-Order parsing + Admin Flex Message + Card HTML
  {
    const sample = `【WUYI門市花束預訂單】
－－－－－－－－－－－－－
•訂購姓名：林小美
•LINE名稱：mei_0102
•聯絡電話：0912345678
•取貨日期：2027-01-05
•取貨時間：15:00
•取貨地址：台南市中西區友愛街93號
－－－－－－－－－－－－－
   【預訂品項與規格明細】
•精緻包裝花束 $2,000
 ↳ 花材色系:粉+白+綠+ / 包裝紙:白
－－－－－－－－－－－－－
     預估應付總額：$2,000`;

    assert.strictEqual(Extractor.hasAllOrderRequiredFields(sample), true);
    const clean = Extractor.cleanOrderTextWithoutPricing(sample);
    const split = Extractor.splitOrderText(clean);
    const parsed = Extractor.parseOrderText(clean);
    const pricing = Extractor.parsePricingText(Extractor.extractPricingFromOrderText(sample));

    const draft = {
      id: 'draft_001',
      userId: 'U12345',
      cleanText: clean,
      flowerText: split.flowerText,
      cakeText: split.cakeText,
      totalPrice: pricing.total,
      parsed,
      imageKeys: ['ref_img1'],
      status: 'pending'
    };

    const flex = buildAdminConfirmFlex(draft, 'https://wuyi-auto-order.a0952015080.workers.dev');
    assert.strictEqual(flex.type, 'flex');
    assert.ok(flex.altText.includes('0105'), 'Flex altText must include dateTag 0105');
    assert.ok(flex.altText.includes('$2,000'), 'Flex altText must include total price');

    const cardHtml = renderCardHtml(draft, ['data:image/png;base64,AAA']);
    assert.ok(cardHtml.includes('精緻包裝花束'), 'Card HTML must contain order content');
    assert.ok(cardHtml.includes('data:image/png;base64,AAA'), 'Card HTML must embed reference photo');
    assert.ok(!cardHtml.includes('💐精緻包裝花束💐'), 'Card HTML must NOT inject duplicate floral header');

    const editHtml = renderMobileEditPage(draft, 'https://wuyi-auto-order.a0952015080.workers.dev');
    assert.ok(editHtml.includes('/api/draft/draft_001/send'), 'Mobile edit page must post to draft send endpoint');

    assert.strictEqual(buildCardFilename('0105', '15:00', 'mei_0102'), '0105 3點 mei_0102.png');
    console.log('✅ Test 2 passed: Order parsing, Flex card, Browser Rendering HTML & mobile edit page');
  }

  // 3. Regression: Combined Flower + Cake order where "預估應付總額" appears between 1️⃣ and 2️⃣
  {
    const combinedSample = `1️⃣ 
💐透包花束 $390
↳ 花材色系:白+藍+黃
↳ 加購提袋
－－－－－－－－－－－－－
    預估應付總額：$430
 
2️⃣  

圖款，
星星糖珠、銀色糖珠點綴
題字：happy birthday
 
蛋糕尺寸：愛心🍔
蛋糕口味：焙茶戚風＋當季水果＋原味奶油
 
加購：2人餐具、銀色扭曲蠟燭
 

取貨日期：2027-01-02
取貨時間：18:00
自取地點：台南市中西區友愛街９３號
 
訂購人 LINE 名稱：彭語涵✔️
訂購人姓名：彭語涵
訂購人電話：0926719238`;

    assert.strictEqual(Extractor.hasAllOrderRequiredFields(combinedSample), true);
    const clean = Extractor.cleanOrderTextWithoutPricing(combinedSample);
    assert.ok(clean.includes('2️⃣'), 'cleanText must keep 2️⃣ cake section');
    assert.ok(clean.includes('2027-01-02'), 'cleanText must keep pickup date');
    assert.ok(clean.includes('0926719238'), 'cleanText must keep phone');
    assert.ok(!clean.includes('預估應付總額'), 'cleanText must strip inline subtotal line');

    const split = Extractor.splitOrderText(clean);
    assert.ok(split.flowerText.includes('透包花束'), 'flowerText must contain flower part');
    assert.ok(split.cakeText.includes('焙茶戚風'), 'cakeText must contain cake part');

    const parsed = Extractor.parseOrderText(clean);
    assert.strictEqual(parsed.orderType, 'combined');
    assert.strictEqual(parsed.pickup.dateTag, '0102');
    assert.strictEqual(parsed.pickup.time, '18:00');
    assert.strictEqual(parsed.customer.name, '彭語涵');
    assert.strictEqual(parsed.customer.lineName, '彭語涵✔️');
    assert.strictEqual(parsed.customer.phone, '0926719238');

    const flex = buildAdminConfirmFlex({
      id: 'draft_002',
      cleanText: clean,
      totalPrice: 430,
      parsed,
      imageKeys: []
    }, 'https://wuyi-auto-order.a0952015080.workers.dev');
    assert.ok(flex.altText.includes('0102 18:00 彭語涵✔️'), `Unexpected altText: ${flex.altText}`);

    // Combined card places photo under 2️⃣ cake by default
    const combinedCard = renderCardHtml({
      flowerText: split.flowerText,
      cakeText: split.cakeText,
      cleanText: clean,
      imagePlacement: 'cake'
    }, ['data:image/png;base64,CAKEIMG']);
    const idx2 = combinedCard.indexOf('2️⃣');
    const idxImg = combinedCard.indexOf('data:image/png;base64,CAKEIMG');
    assert.ok(idx2 > 0 && idxImg > idx2, 'Combined card must place reference image under 2️⃣ cake by default');

    // Customer confirmation text merges Image 1 (auto-filled date/time & amount) + original notice
    const confirmMsg = buildCustomerConfirmText({ parsed, totalPrice: 1230 });
    assert.ok(confirmMsg.includes('收到囉～謝謝您'), 'Must include Image 1 greeting');
    assert.ok(confirmMsg.includes('❶取貨日期：2027-01-02 18:00'), 'Must auto-fill pickup date + time');
    assert.ok(confirmMsg.includes('❷匯款金額收到：$1,230'), 'Must auto-fill payment amount');
    assert.ok(confirmMsg.includes('當天完成後「無法重做」'), 'Must include original non-modifiable notice');

    // Pending list Flex & Admin Dashboard HTML
    const listFlex = buildPendingListFlex([{ id: 'draft_002', dateTag: '0102', lineName: '彭語涵✔️', totalPrice: 430, paymentReported: true }], 'https://wuyi-auto-order.a0952015080.workers.dev');
    assert.strictEqual(listFlex.type, 'flex');
    const adminHtml = renderAdminDashboardPage();
    assert.ok(adminHtml.includes('/api/admin/drafts'), 'Admin dashboard must fetch /api/admin/drafts');

    console.log('✅ Test 3 passed: Combined flower+cake order, Image 1+notice text, 2️⃣ photo placement & /admin dashboard');
  }

  console.log('🎉 All Cloudflare Auto-Order Worker tests passed!');
}

runTests().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
