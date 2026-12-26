// Appleのログイン用サーバーが、機種名で通信を断るかを調べる。使い方: node icloud/check.js
// Apple IDもパスワードも端末の識別情報も送らない。中身のない問い合わせだけを送る。
const https = require('https');

const plist = '<?xml version="1.0" encoding="UTF-8"?>\n'
  + '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n'
  + '<plist version="1.0"><dict>'
  + '<key>Header</key><dict><key>Version</key><string>1.0.1</string></dict>'
  + '<key>Request</key><dict><key>o</key><string>init</string></dict></dict></plist>';

function ask(model) {
  return new Promise(resolve => {
    const request = https.request({
      host: 'gsa.apple.com', path: '/grandslam/GsService2', method: 'POST', agent: false, timeout: 10000,
      rejectUnauthorized: false, // Apple独自のルート証明書をNode.jsが知らないため。秘密は何も送らない
      headers: {
        'User-Agent': 'akd/1.0 CFNetwork/758.5.3 Darwin/15.6.0',
        'X-MMe-Client-Info': `<${model}> <iPhone OS;9.3.6;13G37> <com.apple.AuthKit/1 (com.apple.akd/1.0)>`,
        'Content-Type': 'text/x-xml-plist',
        'Content-Length': Buffer.byteLength(plist),
      },
    }, response => {
      let body = '';
      response.on('data', part => { body += part; });
      response.on('end', () => {
        const code = /<key>ec<\/key>\s*<integer>(-?\d+)/.exec(body);
        resolve(`HTTP ${response.statusCode}${code ? ` (番号 ${code[1]})` : ''}`);
      });
    });
    request.on('timeout', () => request.destroy(new Error('時間切れ')));
    request.on('error', error => resolve(`エラー ${error.message}`));
    request.end(plist);
  });
}

(async () => {
  for (const [name, model] of [['iPhone 4s', 'iPhone4,1'], ['iPhone 5s', 'iPhone6,1']]) {
    const results = await Promise.all(Array.from({ length: 5 }, () => ask(model)));
    console.log(`${name} (${model}): ${results.join(', ')}`);
  }
  console.log('HTTP 503なら断られている。HTTP 200で番号が返れば、窓口が受け付けている。');
})();
