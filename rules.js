// Offline rule-based checker. Returns issues: {start,end,original,replacement,category,title,message}
// categories: correctness | clarity | engagement | delivery

const fs = require('fs');
const path = require('path');
const nspell = require('nspell');
const dictDir = path.join(__dirname, 'node_modules', 'dictionary-en');
const speller = nspell(fs.readFileSync(path.join(dictDir, 'index.aff')), fs.readFileSync(path.join(dictDir, 'index.dic')));

const MISSPELLINGS = {
  teh: 'the', definatly: 'definitely', thsi: 'this', recieve: 'receive', definately: 'definitely', seperate: 'separate',
  occured: 'occurred', untill: 'until', wich: 'which', alot: 'a lot', thier: 'their',
  adress: 'address', accomodate: 'accommodate', becuase: 'because', goverment: 'government',
  enviroment: 'environment', tommorow: 'tomorrow', wierd: 'weird', beleive: 'believe',
  freind: 'friend', noticable: 'noticeable', publically: 'publicly', refering: 'referring',
  succesful: 'successful', neccessary: 'necessary', occurence: 'occurrence', existance: 'existence',
  writting: 'writing', realy: 'really', experiance: 'experience', diffrent: 'different',
  sentance: 'sentence', grammer: 'grammar', langauge: 'language', calender: 'calendar',
};

const CONTRACTIONS = {
  dont: "don't", cant: "can't", wont: "won't", isnt: "isn't", doesnt: "doesn't",
  didnt: "didn't", wasnt: "wasn't", couldnt: "couldn't", shouldnt: "shouldn't",
  wouldnt: "wouldn't", arent: "aren't", havent: "haven't", hasnt: "hasn't",
  im: "I'm", ive: "I've", thats: "that's", youre: "you're", theyre: "they're",
};

const WORDY = [
  [/\bin order to\b/gi, 'to'],
  [/\bdue to the fact that\b/gi, 'because'],
  [/\bat this point in time\b/gi, 'now'],
  [/\bin the event that\b/gi, 'if'],
  [/\bfor the purpose of\b/gi, 'for'],
  [/\bis able to\b/gi, 'can'],
  [/\bhas the ability to\b/gi, 'can'],
  [/\beach and every\b/gi, 'every'],
  [/\ba lot of\b/gi, 'many'],
  [/\bin spite of the fact that\b/gi, 'although'],
  [/\bwith regard to\b/gi, 'about'],
];

const AN_EXCEPT = /^(user|use|used|useful|usual|one|once|unit|union|unique|university|uniform|european|euro)/i;
const A_EXCEPT = /^(hour|honest|honor|honour|heir)/i;
const ABBREV = /\b(e\.g|i\.e|etc|vs|mr|mrs|ms|dr|prof|inc|st|no)\.$/i;

// Damerau-Levenshtein distance (a swap of adjacent letters costs 1)
function dist(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
  }
  return d[a.length][b.length];
}
const isSubseq = (a, b) => { let i = 0; for (const c of b) if (c === a[i]) i++; return i === a.length; };
function bestSuggestion(w) {
  const list = speller.suggest(w).filter((x) => /^[a-z']+$/.test(x));
  const score = (x) => dist(w, x) * 10 + (x[0] === w[0] ? 0 : 5) + (/ /.test(x) ? 3 : 0) - (isSubseq(w, x) ? 2 : 0) + Math.abs(x.length - w.length);
  return list.map((x, i) => [x, score(x) + i * 0.1]).sort((a, b) => a[1] - b[1])[0]?.[0];
}

function matchCase(orig, rep) {
  if (orig.length > 1 && orig === orig.toUpperCase()) return rep.toUpperCase();
  if (orig[0] !== orig[0].toLowerCase()) return rep[0].toUpperCase() + rep.slice(1);
  return rep;
}

function check(text) {
  const out = [];
  const add = (start, end, replacement, category, title, message) =>
    out.push({ start, end, original: text.slice(start, end), replacement, category, title, message });
  let m;

  // Misspellings
  const spell = new RegExp('\\b(' + Object.keys(MISSPELLINGS).join('|') + ')\\b', 'gi');
  while ((m = spell.exec(text))) {
    const rep = matchCase(m[0], MISSPELLINGS[m[0].toLowerCase()]);
    add(m.index, m.index + m[0].length, rep, 'correctness', 'Misspelled word', `"${m[0]}" is misspelled.`);
  }

  // Dictionary spell check (skips names, acronyms, URLs, emails, numbers)
  const words = /[A-Za-z]+(?:'[A-Za-z]+)*/g;
  let lookups = 0;
  while ((m = words.exec(text))) {
    const w = m[0], at = m.index;
    if (text.slice(at + w.length, at + w.length + 3) === '://') continue;
    if (w.length < 3 || /[A-Z]/.test(w.slice(1)) || speller.correct(w)) continue;
    if (/[@/.\\\\#_\-0-9]/.test(text[at - 1] || '') || /[@/_0-9]/.test(text[at + w.length] || '')) continue;
    const startsSentence = at === 0 || /[.!?]\s+$/.test(text.slice(Math.max(0, at - 4), at)) || /\n\s*$/.test(text.slice(Math.max(0, at - 4), at));
    if (/^[A-Z]/.test(w) && !startsSentence) continue; // likely a proper noun
    if (speller.correct(w.toLowerCase())) continue;
    const sug = lookups++ < 40 ? bestSuggestion(w.toLowerCase()) : undefined;
    add(at, at + w.length, sug ? matchCase(w, sug) : null, 'correctness', 'Possible misspelling', sug ? `"${w}" may be misspelled.` : `"${w}" isn't in the dictionary.`);
  }

  // Missing apostrophes
  const contr = new RegExp("\\b(" + Object.keys(CONTRACTIONS).join('|') + ")\\b(?!')", 'gi');
  while ((m = contr.exec(text))) {
    const rep = matchCase(m[0], CONTRACTIONS[m[0].toLowerCase()]);
    add(m.index, m.index + m[0].length, rep, 'correctness', 'Missing apostrophe', `Use an apostrophe: "${rep}".`);
  }

  // Repeated words
  const rep = /\b([A-Za-z']+)(\s+)\1\b/gi;
  while ((m = rep.exec(text))) {
    if (/^(had|that)$/i.test(m[1])) continue;
    add(m.index, m.index + m[0].length, m[1], 'correctness', 'Repeated word', `"${m[1]}" appears twice in a row.`);
  }

  // Double spaces
  const dbl = /(?<=\S)[ ]{2,}(?=\S)/g;
  while ((m = dbl.exec(text))) add(m.index, m.index + m[0].length, ' ', 'correctness', 'Extra space', 'Use a single space.');

  // Space before punctuation / missing space after comma
  const sp = /(?<=\S)[ ]+([,.;:!?])/g;
  while ((m = sp.exec(text))) add(m.index, m.index + m[0].length, m[1], 'correctness', 'Space before punctuation', 'Remove the space before the punctuation mark.');
  const comma = /,(?=[A-Za-z])/g;
  while ((m = comma.exec(text))) add(m.index, m.index + 1, ', ', 'correctness', 'Missing space', 'Add a space after the comma.');

  // a / an
  const aan = /\b(a|an)\s+([A-Za-z]\w*)/gi;
  while ((m = aan.exec(text))) {
    const art = m[1], next = m[2];
    const needsAn = A_EXCEPT.test(next) || (/^[aeiou]/i.test(next) && !AN_EXCEPT.test(next));
    const want = needsAn ? 'an' : 'a';
    if (art.toLowerCase() !== want) {
      add(m.index, m.index + art.length, matchCase(art, want), 'correctness', 'Wrong article', `Use "${want}" before "${next}".`);
    }
  }

  // Standalone lowercase i
  const ii = /(?<![\w'.])i(?![\w'.])/g;
  while ((m = ii.exec(text))) add(m.index, m.index + 1, 'I', 'correctness', 'Capitalize "I"', 'The pronoun "I" is always capitalized.');

  // Sentence capitalization
  const cap = /(^|[.!?]\s+)([a-z])/g;
  while ((m = cap.exec(text))) {
    if (m[1] && ABBREV.test(text.slice(0, m.index + 1))) continue;
    const pos = m.index + m[1].length;
    add(pos, pos + 1, m[2].toUpperCase(), 'correctness', 'Capitalize sentence start', 'Sentences start with a capital letter.');
  }

  // Confusables
  const confus = [
    [/\bits\s+(a|an|been|not|going|very|just|true|time)\b/gi, (g) => "it's", 'its', "Use \"it's\" (it is / it has) here.", 4],
    [/\byour\s+(welcome)\b/gi, () => "you're", 'your', 'Use "you\'re" (you are).', 4],
    [/\btheir\s+(is|are)\b/gi, () => 'there', 'their', 'Use "there" here.', 5],
    [/\b(could|would|should)\s+(of)\b/gi, () => 'have', 'of', `Use "have", not "of".`, null],
  ];
  for (const [re, fix, , msg] of confus) {
    while ((m = re.exec(text))) {
      if (m[2] === 'of' || m[2] === 'Of' || /^(could|would|should)$/i.test(m[1])) {
        const s = m.index + m[0].length - m[2].length;
        add(s, s + 2, 'have', 'correctness', 'Confused word', msg);
      } else {
        const len = m[0].length - m[1].length - (m[0].match(/\s+/)[0].length);
        add(m.index, m.index + len, matchCase(m[0], fix()), 'correctness', 'Confused word', msg);
      }
    }
  }

  // Clarity: wordy phrases
  for (const [re, r] of WORDY) {
    while ((m = re.exec(text))) {
      add(m.index, m.index + m[0].length, matchCase(m[0], r), 'clarity', 'Wordy phrase', `Shorten to "${r}".`);
    }
  }

  // Clarity: passive voice (advice only)
  const pass = /\b(was|were|is|are|been|being|be)\s+(\w+(?:ed|en))(?=\s+by\b)/gi;
  while ((m = pass.exec(text))) add(m.index, m.index + m[0].length, null, 'clarity', 'Passive voice', 'Consider rewriting in the active voice for a more direct sentence.');

  // Clarity: long sentences
  const sent = /[^.!?\n]+[.!?]*/g;
  while ((m = sent.exec(text))) {
    const words = (m[0].match(/\b[\w']+\b/g) || []).length;
    if (words > 35) {
      const lead = m[0].length - m[0].trimStart().length;
      add(m.index + lead, m.index + m[0].trimEnd().length, null, 'clarity', 'Long sentence', `This sentence has ${words} words. Consider splitting it.`);
    }
  }

  // Engagement: weak intensifiers
  const weak = /\b(very|really|extremely|quite)\s+/gi;
  while ((m = weak.exec(text))) {
    add(m.index, m.index + m[0].length, '', 'engagement', 'Weak intensifier', `"${m[1]}" adds little. Pick a stronger word instead.`);
  }

  // Delivery: repeated punctuation
  const ex = /([!?])\1+/g;
  while ((m = ex.exec(text))) add(m.index, m.index + m[0].length, m[1], 'delivery', 'Excess punctuation', 'Repeated punctuation can read as shouting.');

  // Resolve overlaps: earliest wins, then longer
  out.sort((a, b) => a.start - b.start || b.end - a.end);
  const kept = [];
  let lastEnd = -1;
  for (const i of out) {
    if (i.start >= lastEnd) { kept.push(i); lastEnd = i.end; }
  }
  return kept;
}

module.exports = { check };
