// iPhone 4s (iOS 9) で動く古いJavaScriptだけで書かれているかを調べる。
// 使い方: node --expose-internals common/es5check.js ファイル...
// ブロックの中の function 宣言は、新しいブラウザでは動くが、iOS 9では文法エラーになる。
const acorn = require('internal/deps/acorn/acorn/dist/acorn'), fs = require('fs');
let bad = 0;
for (const f of process.argv.slice(2)) {
  let src = fs.readFileSync(f, 'utf8');
  if (f.endsWith('.html')) src = [...src.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]).join('\n');
  const name = f.split(/[\\/]/).slice(-3).join('/');
  try {
    const tree = acorn.parse(src, { ecmaVersion: 5, locations: true });
    (function walk(n, parent, grand) {
      if (!n || typeof n !== 'object') return;
      if (Array.isArray(n)) return n.forEach(c => walk(c, parent, grand));
      if (n.type === 'FunctionDeclaration' && parent && parent.type !== 'Program' && !(parent.type === 'BlockStatement' && grand && /^Function/.test(grand.type))) { bad++; console.log('BLOCK FUNCTION', name, 'line', n.loc.start.line, n.id.name); }
      for (const k in n) if (k !== 'loc' && n[k] && typeof n[k] === 'object') walk(n[k], n.type ? n : parent, n.type ? parent : grand);
    })(tree, null, null);
    console.log('parsed as ES5:', name);
  } catch (e) { bad++; console.log('SYNTAX', name, e.message); }
}
process.exit(bad ? 1 : 0);
