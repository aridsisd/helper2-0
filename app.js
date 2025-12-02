
/* app.js - builds bank and applies heuristic AI to detect answers */
const fileInput = document.getElementById('fileInput');
const fileList = document.getElementById('fileList');
const buildBtn = document.getElementById('build');
const takeBtn = document.getElementById('take');
const status = document.getElementById('status');

let files = [];
let bank = [];

fileInput.addEventListener('change', e=>{
  files = Array.from(e.target.files || []);
  fileList.innerHTML = files.map(f=>`<div>${f.name} (${Math.round(f.size/1024)} KB)</div>`).join('');
  status.textContent = files.length + ' files selected';
});

buildBtn.addEventListener('click', async ()=>{
  if(files.length === 0){ alert('Please select files.'); return; }
  bank = [];
  status.textContent = 'Processing...';
  for(const f of files){
    const name = f.name.toLowerCase();
    try{
      if(name.endsWith('.pdf')){
        const arr = await f.arrayBuffer();
        const extracted = await extractFromPDFBuffer(arr);
        // attach source text for heuristic AI
        bank.push(...extracted.map(q=>({...q, sourceText: extracted._fulltext || ''})));
      } else if(name.endsWith('.docx')){
        const arr = await f.arrayBuffer();
        const res = await mammoth.extractRawText({arrayBuffer:arr});
        const questions = extractFromPlainText(res.value);
        questions.forEach(q=> q.sourceText = res.value);
        bank.push(...questions);
      } else if(name.endsWith('.json')){
        const txt = await f.text();
        const doc = JSON.parse(txt);
        const items = Array.isArray(doc) ? doc : (doc.questions || []);
        items.forEach(it=> { it.sourceText = txt; bank.push(it); });
      } else if(name.endsWith('.csv')){
        const txt = await f.text();
        const rows = csvToObjects(txt);
        rows.forEach(r => bank.push({question: r.question || r.Question || r.prompt || '', choices:[r.a,r.b,r.c,r.d].filter(Boolean), answer: r.answer || r.correct || null, sourceText: txt}));
      }
    } catch(e){ console.warn('file parse', e); }
  }
  // improved answer detection: look for answer blocks and inline answers in all files' text
  const mergedBank = normalizeAndMerge(bank);
  // run heuristic AI to guess answers when missing
  for(const q of mergedBank){
    if(!q.answer){
      q.answer = guessAnswer(q, mergedBank);
    }
  }
  bank = mergedBank;
  localStorage.setItem('deca_bank', JSON.stringify(bank));
  status.textContent = 'Bank built: ' + bank.length + ' questions. Ready to take test.';
  takeBtn.disabled = false;
});

takeBtn.addEventListener('click', ()=>{
  // open test page and pass via localStorage (already set)
  window.open('test.html', '_blank');
});

// ------------ helpers (parsing & heuristics) ---------------

function csvToObjects(txt){
  const lines = txt.split(/\r?\n/).filter(Boolean);
  if(lines.length===0) return [];
  const hdr = lines[0].split(',').map(h=>h.trim());
  return lines.slice(1).map(line=>{ const cols = line.split(','); const obj={}; hdr.forEach((h,i)=>obj[h]= (cols[i]||'').trim()); return obj; });
}

// extractFromPDFBuffer: use PDF.js to get text and then parse
async function extractFromPDFBuffer(buf){
  const loadingTask = pdfjsLib.getDocument({data:buf});
  const pdf = await loadingTask.promise;
  let fullText = '';
  const results = [];
  for(let p=1;p<=pdf.numPages;p++){
    const page = await pdf.getPage(p);
    const content = await page.getTextContent();
    fullText += content.items.map(i=>i.str).join(' ') + '\n';
  }
  const qs = extractFromPlainText(fullText);
  // attach fulltext for heuristics
  qs._fulltext = fullText;
  return qs;
}

// plain text extractor (questions + choices + inline answers detection)
function extractFromPlainText(text){
  const results = [];
  if(!text) return results;
  const t = text.replace(/\r/g,'\n');
  // collect possible answer block at end: lines like "1 A" or "1. A" etc.
  const answerMap = parseAnswerBlock(t);
  const chunks = t.split(/(?=^\s*\d{1,3}[\.\)]\s+)/m);
  for(const c of chunks){
    const m = c.match(/^\s*(\d{1,3})[\.\)]\s*([\s\S]+)/);
    let block = c;
    if(m) block = m[2];
    const lines = block.split(/\n/).map(l=>l.trim()).filter(Boolean);
    if(lines.length===0) continue;
    let qline = '';
    const choices = [];
    let parsedAnswer = null;
    for(let i=0;i<lines.length;i++){
      const line = lines[i];
      const cm = line.match(/^([A-Da-d])[\.\)\-:]?\s*(.+)/);
      if(cm){
        choices.push(cm[2].trim());
        // collect continuation lines
        let j=i+1;
        while(j<lines.length && !lines[j].match(/^[A-Da-d][\.\)\-:]?/)){
          choices[choices.length-1] += ' ' + lines[j]; j++;
        }
      } else {
        // detect inline answer like "Answer: B" or "Ans: B"
        const am = line.match(/(?:Answer|Ans|Key|Correct)\s*[:\-]?\s*([A-D])/i);
        if(am && choices.length>0){
          const idx = 'ABCD'.indexOf(am[1].toUpperCase());
          if(idx>=0 && choices[idx]) parsedAnswer = choices[idx];
        }
        if(choices.length===0) qline += (qline? ' ' : '') + line;
      }
    }
    // try answerMap using question number
    if(m && answerMap[m[1]]) parsedAnswer = answerMap[m[1]];
    if(qline && choices.length>=2){
      results.push({question: qline, choices: choices.slice(0,4), answer: parsedAnswer});
    }
  }
  return results;
}

// parse answer blocks (common formats at end like "ANSWERS: 1 A 2 B" or list)
function parseAnswerBlock(text){
  const lines = text.split(/\n/).map(l=>l.trim()).filter(Boolean);
  const map = {};
  // scan for lines that look like "Answers" or "Answer Key" and gather following lines
  for(let i=0;i<lines.length;i++){
    const l = lines[i];
    if(/^(answers|answer key|answer):?/i.test(l)){
      // gather next up to 40 lines or until blank
      for(let j=i+1;j<Math.min(i+40, lines.length); j++){
        const item = lines[j];
        // patterns: "1 A", "1. A", "1) A", "1 - A", "1 A."
        const mm = item.match(/^(\d{1,3})[\.\)\-\s]*([A-D])/);
        if(mm){ map[mm[1]] = mm[2].toUpperCase(); continue; }
        // also patterns: "1. A. Choice text" -> capture digit and letter at start
        const mm2 = item.match(/^(\d{1,3})\.\s*([A-D])\b/);
        if(mm2) { map[mm2[1]] = mm2[2]; continue; }
        // inline like "1 A 2 B 3 C"
        const tokens = item.split(/[\s,;]+/);
        for(let k=0;k<tokens.length-1;k+=2){
          const a = tokens[k], b = tokens[k+1];
          if(/^\d+$/.test(a) && /^[A-D]$/i.test(b)){ map[a] = b.toUpperCase(); }
        }
      }
    }
    // also check single-line compressed "Answers: 1 A, 2 B, 3 C"
    const inline = l.match(/^(answers|answer key)[:\s]*([\s\S]+)/i);
    if(inline){
      const rest = inline[2];
      const toks = rest.split(/[,;]/);
      toks.forEach(t=>{
        const m = t.match(/(\d{1,3})\s*([A-Da-d])/);
        if(m) map[m[1]] = m[2].toUpperCase();
      });
    }
  }
  // convert letters to actual choice text later when question numbers correspond
  return map;
}

// attempt to guess answer using heuristics: look for identical text matches elsewhere, keyword overlap with choices, and answerMap in sourceText
function guessAnswer(q, fullBank){
  // 1) if sourceText provided, search for answer blocks inside it and map to this question by proximity
  const st = q.sourceText || '';
  if(st){
    // try find exact question string in source and look following lines for "A." etc
    const idx = st.indexOf(q.question.slice(0,50));
    if(idx>=0){
      const near = st.slice(Math.max(0, idx-200), idx+500);
      // look for "Answer: A" nearby
      const am = near.match(/(?:Answer|Ans|Key|Correct)\s*[:\-]?\s*([A-D])/i);
      if(am){ const letter = am[1].toUpperCase(); const choice = letterToChoice(letter,q.choices); if(choice) return choice; }
      // look for (A) or A. followed by choice text fragments
      for(let i=0;i<q.choices.length;i++){
        const c = q.choices[i];
        if(c && near.includes(c.slice(0,20))) return c;
      }
    }
    // fallback: parse global answer blocks
    const amap = parseAnswerBlock(st);
    if(Object.keys(amap).length>0){
      // need to find question number: attempt to find number prefix in source near question
      const numMatch = st.substring(0, st.length).match(new RegExp("(\\d{1,3})[\\.\\)]\\s*"+escapeRegExp(q.question.slice(0,30))));
      if(numMatch && amap[numMatch[1]]){ const ch = letterToChoice(amap[numMatch[1]], q.choices); if(ch) return ch; }
      // as last resort, if only one answer map entry equals this question text by similarity, skip
    }
  }
  // 2) choice-content heuristic: compute overlap between question words and choice words; pick highest overlap
  const qWords = tokenize(q.question);
  let best = null, bestScore = 0;
  for(const c of q.choices || []){
    const score = overlapScore(qWords, tokenize(c));
    if(score > bestScore){ bestScore = score; best = c; }
  }
  if(bestScore > 0.2) return best; // threshold
  // 3) fallback null
  return null;
}

function letterToChoice(letter, choices){
  if(!letter || !choices) return null;
  const idx = 'ABCD'.indexOf(letter.toUpperCase());
  if(idx>=0 && choices[idx]) return choices[idx];
  return null;
}

function tokenize(s){
  return (s||'').toLowerCase().split(/\\W+/).filter(Boolean);
}

function overlapScore(a,b){
  if(!a.length || !b.length) return 0;
  const sa = new Set(a); const sb = new Set(b);
  const inter = [...sa].filter(x=>sb.has(x)).length;
  const uni = new Set([...sa,...sb]).size;
  return uni ? inter/uni : 0;
}

// normalize and dedupe by simple normalized text equality and Jaccard similarity
function normalizeAndMerge(arr){
  const cleaned = arr.map(q=>({question:(q.question||'').replace(/\\s+/g,' ').trim(), choices:q.choices||[], answer:q.answer||null, sourceText:q.sourceText||''})).filter(q=>q.question);
  const merged = [];
  for(const q of cleaned){
    const found = merged.find(m=> jaccardSim(m.question,q.question) > 0.6 );
    if(found){
      if(!found.answer && q.answer) found.answer = q.answer;
      if((q.choices||[]).length > (found.choices||[]).length) found.choices = q.choices;
      if(!found.sourceText && q.sourceText) found.sourceText = q.sourceText;
    } else merged.push(q);
  }
  return merged;
}

function jaccardSim(a,b){
  const sa=new Set((a||'').toLowerCase().split(/\\W+/).filter(Boolean));
  const sb=new Set((b||'').toLowerCase().split(/\\W+/).filter(Boolean));
  const inter = [...sa].filter(x=>sb.has(x)).length;
  const uni = new Set([...sa,...sb]).size;
  return uni?inter/uni:0;
}

function escapeRegExp(s){ return s.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\\\$&'); }
