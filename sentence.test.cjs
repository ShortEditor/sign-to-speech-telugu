// Tests for the sentence half of the page: the offline gloss join, and the guard on
// whatever the model answers.
//
// Both live in index.html between marked comments, and are pulled out of the page and
// run here, so what is tested is the code that ships, not a copy of it.
//
// Run:  node sentence.test.cjs

const fs = require('fs');
const path = require('path');

const here = __dirname;
const html = fs.readFileSync(path.join(here, 'index.html'), 'utf8');

function block(open, close) {
  const a = html.indexOf(open);
  const b = html.indexOf(close);
  if (a < 0 || b < 0) {
    console.error(`markers ${open} / ${close} missing from index.html`);
    process.exit(1);
  }
  return html.slice(a + open.length, b);
}

const source =
  block('/*<<CLASSIFIER*/', '/*CLASSIFIER>>*/') +
  '\n' +
  block('/*<<SENTENCE*/', '/*SENTENCE>>*/');

const factory = new Function(source + '\nreturn { SIGNS, joinGlosses, checkModelSentence };');
const { SIGNS, joinGlosses, checkModelSentence } = factory();

let pass = 0;
const failures = [];

function ok(name, cond, detail) {
  if (cond) { pass++; console.log(`PASS  ${name}`); }
  else { failures.push(name + (detail ? ` (${detail})` : '')); console.log(`FAIL  ${name}  ${detail || ''}`); }
}

function eq(name, got, want) {
  ok(name, got === want, `got ${JSON.stringify(got)} want ${JSON.stringify(want)}`);
}

console.log('\nlocal line (offline, no model)\n');

eq('one sign', joinGlosses(['WAIT'], 'en'), 'Please wait.');
eq('two signs', joinGlosses(['WAIT', 'HELP'], 'en'), 'Please wait and I need help.');
eq('three signs', joinGlosses(['THANKS', 'NO', 'WATER'], 'en'), 'Thank you, no and I want water.');
eq('a question sign ends the line as a question', joinGlosses(['MINUTE', 'HOSPITAL'], 'en'),
  'Just a minute and where is the hospital?');
eq('repeated sign is kept twice', joinGlosses(['NO', 'NO'], 'en'), 'No and no.');
eq('telugu line', joinGlosses(['WATER', 'THANKS'], 'te'), 'నీళ్ళు కావాలి, ధన్యవాదాలు.');
eq('no glosses, no line', joinGlosses([], 'en'), '');
eq('unknown id is ignored, not spoken', joinGlosses(['HELLO'], 'en'), '');

console.log('\nguard on the model answer\n');

const good = { sentence: 'Please wait, I need help.', covered: ['WAIT', 'HELP'] };
ok('a line that matches the signs is accepted', checkModelSentence(['WAIT', 'HELP'], good).ok);

const invented = { sentence: 'Please wait, I need water.', covered: ['WAIT', 'HELP'] };
eq('a sign that was not made is refused', checkModelSentence(['WAIT', 'HELP'], invented).why, 'invented WATER');

const dropped = { sentence: 'Please wait.', covered: ['WAIT'] };
eq('a dropped sign is refused', checkModelSentence(['WAIT', 'HELP'], dropped).why, 'gloss count changed');

const reordered = { sentence: 'I need help, please wait.', covered: ['HELP', 'WAIT'] };
eq('reordered glosses are refused', checkModelSentence(['WAIT', 'HELP'], reordered).why, 'glosses do not match');

const extra = { sentence: 'Please wait, I need help and thank you.', covered: ['WAIT', 'HELP', 'THANKS'] };
eq('an added sign is refused', checkModelSentence(['WAIT', 'HELP'], extra).why, 'gloss count changed');

const rambling = {
  sentence: 'Please wait while I look into this for you and then I will check the details of your case with the officer and come back to you with an answer',
  covered: ['WAIT']
};
eq('a line that is too long is refused', checkModelSentence(['WAIT'], rambling).why, 'sentence too long');

eq('an empty answer is refused', checkModelSentence(['WAIT'], { sentence: '   ', covered: ['WAIT'] }).why, 'empty sentence');
eq('a missing answer is refused', checkModelSentence(['WAIT'], null).why, 'no answer');

const teluguInvented = { sentence: 'నాకు నీళ్లు కావాలి.', covered: ['WAIT'] };
eq('a Telugu line that names an unsiged sign is refused',
  checkModelSentence(['WAIT'], teluguInvented).why, 'invented WATER');

const teluguGood = { sentence: 'కొంచెం ఆగండి.', covered: ['WAIT'] };
ok('a Telugu line that only says the signed sign is accepted', checkModelSentence(['WAIT'], teluguGood).ok);

console.log('\nthe proxy and the page agree\n');

// The sentence proxy only answers for glosses it knows, so its list has to match the
// page's sign table exactly. A sign added to the page and not to the proxy would fail
// at the counter, in Gemini mode, at the worst moment.
const proxy = fs.readFileSync(path.join(here, 'proxy', 'sentence.js'), 'utf8');
const glossBlock = proxy.slice(proxy.indexOf('const GLOSSES = {'), proxy.indexOf('};', proxy.indexOf('const GLOSSES = {')));
const proxyIds = [...glossBlock.matchAll(/^\s{2}([A-Z]+):/gm)].map((m) => m[1]).sort();
const pageIds = SIGNS.map((s) => s.id).sort();
ok('proxy gloss list matches the sign table',
  JSON.stringify(proxyIds) === JSON.stringify(pageIds),
  `proxy ${proxyIds.join(',')} / page ${pageIds.join(',')}`);

console.log('\nhard rules\n');

// No key anywhere in what ships. A Gemini key looks like AIza + 35 characters.
const files = ['index.html', 'README.md', 'NOTES.md', 'proxy/decide.js', 'proxy/sentence.js',
  'classifier.test.cjs', 'sentence.test.cjs', 'fixtures/real-hands.json'];
let keyish = [];
for (const f of files) {
  const text = fs.readFileSync(path.join(here, f), 'utf8');
  if (/AIza[0-9A-Za-z_-]{35}/.test(text)) keyish.push(f);
}
ok('no API key in the page, the repo or the proxy source', keyish.length === 0, keyish.join(','));

// The page must never describe itself as translating sign language. It recognises a
// few shapes and says a line; that is a different claim.
ok('the page does not claim to translate sign language',
  !/translat(e|es|ed|ing|ion)[^.]{0,40}(sign language|ISL)/i.test(html));

// Local mode has to work with the network off, so the local line must not be a fetch.
ok('the local line is built without any request',
  !/joinGlosses[\s\S]{0,400}fetch\(/.test(html));

console.log(`\n${pass} pass, ${failures.length} fail`);
if (failures.length) {
  console.log('failures: ' + failures.join(' | '));
  process.exit(1);
}
