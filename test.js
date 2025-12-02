
// test.js - presents one question at a time, uses parsed answers and heuristics
const questionArea = document.getElementById('questionArea');
const submitBtn = document.getElementById('submitBtn');
const nextBtn = document.getElementById('nextBtn');
const endBtn = document.getElementById('endBtn');
const timerEl = document.getElementById('timer');
const result = document.getElementById('result');

let bank = JSON.parse(localStorage.getItem('deca_bank') || '[]');
let test = bank.slice(0, Math.min(20, bank.length)); // default 20
let idx = 0;
let answers = {};
let score = 0;
let timer = null;
let timeLeft = 90*60; // 90 minutes

function formatTime(s){ const hh = String(Math.floor(s/3600)).padStart(2,'0'); const mm = String(Math.floor((s%3600)/60)).padStart(2,'0'); const ss = String(s%60).padStart(2,'0'); return hh+':'+mm+':'+ss; }

function render(i){
  idx = i;
  const q = test[i];
  questionArea.innerHTML = '';
  const div = document.createElement('div'); div.className='q';
  const p = document.createElement('div'); p.className='prompt'; p.textContent = (i+1)+'. '+q.question;
  div.appendChild(p);
  const choices = document.createElement('div'); choices.className='choices';
  if(q.choices && q.choices.length){
    q.choices.forEach((c,ci)=>{
      const id = 'opt_'+ci;
      const label = document.createElement('label');
      const input = document.createElement('input');
      input.type='radio'; input.name='choice'; input.value=c;
      if(answers[i] && answers[i]===c) input.checked=true;
      label.appendChild(input); label.appendChild(document.createTextNode(' '+c));
      choices.appendChild(label);
    });
  } else {
    const input = document.createElement('input'); input.type='text'; input.value = answers[i]||'';
    input.addEventListener('input', e=> answers[i]=e.target.value);
    choices.appendChild(input);
  }
  div.appendChild(choices);
  if(q.answer) {
    const parsed = document.createElement('div'); parsed.style.marginTop='8px'; parsed.style.color='#a7f3d0'; parsed.textContent = 'Parsed answer: '+q.answer; div.appendChild(parsed);
  }
  questionArea.appendChild(div);
  submitBtn.disabled = false;
  nextBtn.disabled = true;
  result.textContent = '';
}

submitBtn.addEventListener('click', ()=>{
  const q = test[idx];
  let selected = null;
  const inputs = document.getElementsByName('choice');
  if(inputs && inputs.length){
    for(const inp of inputs) if(inp.checked){ selected = inp.value; break; }
  } else {
    // text input
    const ti = questionArea.querySelector('input[type=text]');
    if(ti) selected = ti.value;
  }
  answers[idx] = selected;
  // auto-grade if parsed answer exists
  if(q.answer){
    if(selected && selected.toLowerCase().trim() === q.answer.toLowerCase().trim()){
      score++;
      result.textContent = 'Correct (auto-graded).';
      result.style.color = '#9ae6b4';
    } else {
      result.textContent = 'Incorrect (auto-graded). Correct: '+q.answer;
      result.style.color = '#fecaca';
    }
  } else {
    // no parsed answer: try heuristic match using overlap
    if(selected && q.choices && q.choices.length){
      // pick choice with highest word overlap between question and choice; if matches selected, mark as correct
      const qWords = tokenize(q.question);
      let best = null, bestScore=0;
      for(const c of q.choices){
        const sc = overlapScore(qWords, tokenize(c));
        if(sc>bestScore){ bestScore=sc; best=c; }
      }
      if(best && selected===best){
        score++; result.textContent = 'Marked correct by heuristic.'; result.style.color='#9ae6b4';
      } else {
        result.textContent = 'Answer saved (no parsed answer to auto-grade).'; result.style.color='#f3f4f6';
      }
    } else {
      result.textContent = 'Answer saved (no parsed answer to auto-grade).'; result.style.color='#f3f4f6';
    }
  }
  submitBtn.disabled = true;
  nextBtn.disabled = false;
});

nextBtn.addEventListener('click', ()=>{
  if(idx < test.length-1) render(idx+1);
  else { alert('End of test. Your score: '+score+' / '+test.length); }
});

endBtn.addEventListener('click', ()=>{ clearInterval(timer); alert('Test ended. Your score: '+score+' / '+test.length); window.close(); });

// timer
function startTimer(){
  timerEl.textContent = formatTime(timeLeft);
  timer = setInterval(()=>{ timeLeft--; timerEl.textContent = formatTime(timeLeft); if(timeLeft<=0){ clearInterval(timer); lockAll(); alert('Time up! Test locked.'); } },1000);
}

function lockAll(){ submitBtn.disabled = true; nextBtn.disabled = false; const inputs = document.querySelectorAll('input'); inputs.forEach(i=>i.disabled=true); }

// simple helpers for heuristics
function tokenize(s){ return (s||'').toLowerCase().split(/\\W+/).filter(Boolean); }
function overlapScore(a,b){ if(!a.length||!b.length) return 0; const sa=new Set(a), sb=new Set(b); const inter=[...sa].filter(x=>sb.has(x)).length; const uni=new Set([...sa,...sb]).size; return uni?inter/uni:0; }

// init
if(!bank || bank.length===0){ document.getElementById('questionArea').innerHTML = '<p>No test bank found. Go back to main page and build bank.</p>'; submitBtn.disabled=true; nextBtn.disabled=true; } else { startTimer(); render(0); }
