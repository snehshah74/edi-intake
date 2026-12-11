'use strict';
// Builds docs/ for GitHub Pages: the checks run in the browser, no server needed.
const fs = require('fs'), path = require('path');
const read = f => fs.readFileSync(path.join(__dirname, f), 'utf8');
const bundle = `const __m={};
(function(){const module={exports:{}};${read('lib/x12.js')}
__m.x12=module.exports;})();
(function(){const module={exports:{}};const require=function(n){return __m.x12};${read('lib/delimited.js')}
__m.delimited=module.exports;})();
(function(){const module={exports:{}};const require=function(n){return n==='./delimited'?__m.delimited:__m.x12};${read('lib/checks.js')}
__m.checks=module.exports;})();
const K=__m.checks;`;
let html = read('public/index.html');
const fetchBlock = /const r=await fetch\('\/api\/analyze'[\s\S]*?const j=await r\.json\(\);/;
if (!fetchBlock.test(html)) throw new Error('analyze block not found');
html = html.replace(fetchBlock, "const result=K.analyze(text,{});const j={result,draft:K.draftMessage(result,$('plan').value),polished:null,agent:false};");
html = html.replace("$('mode').textContent=j.agent?'Rules plus Claude rewrite':'Built-in rules'", "$('mode').textContent='Runs in your browser'");
html = html.replace(/>Built-in rules</, '>Runs in your browser<');
html = html.replace("fetch('/samples/'+n)", "fetch('samples/'+n)");
html = html.replace('Your file is checked on this server and is not stored.', 'Your file is checked in your browser and never leaves your computer.');
html = html.replace('<script>\nconst $=', '<script>' + bundle.replace(/<\/script>/g, '<\\/script>') + '\nconst $=');
if (!html.includes('const K=__m.checks')) throw new Error('bundle not inserted');
fs.mkdirSync('docs/samples', { recursive: true });
fs.writeFileSync('docs/index.html', html);
fs.writeFileSync('docs/.nojekyll', '');
for (const f of fs.readdirSync('samples')) if (/\.(x12|csv|psv)$/.test(f)) fs.copyFileSync(path.join('samples', f), path.join('docs/samples', f));
console.log('built docs/ (' + Math.round(html.length / 1024) + ' KB)');
