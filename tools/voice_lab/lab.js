const $ = id => document.getElementById(id);
let state, texts, doc, noticeTimer, choice, cards = [], blind = false;
const george = 'JBFqnCBsd6RMkjVDRZzb';
function notify(message) {
  clearTimeout(noticeTimer);
  $('notice').textContent = message;
  $('notice').hidden = false;
  noticeTimer = setTimeout(() => $('notice').hidden = true, 6000);
}
async function api(route, data = {}) {
  const res = await fetch('/' + route, {method:'POST', headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
  if (!res.headers.get('Content-Type')?.includes('application/json')) throw Error('Restart the local lab and refresh.');
  const result = await res.json();
  if (!res.ok) throw Error(result.error || 'Request failed.');
  return result;
}
window.onunhandledrejection = e => notify(e.reason.message);
const button = (text, click) => {
  const b = document.createElement('button');
  b.textContent = text;
  b.onclick = click;
  return b;
};
document.addEventListener('play', event => {
  for (const player of document.querySelectorAll('audio')) if (player !== event.target) player.pause();
}, true);
function connected(value) {
  state.connected = value;
  $('connect').textContent = value ? 'ElevenLabs · Key loaded' : 'ElevenLabs · Set up key';
  $('keyStatus').textContent = value ? 'Server key detected. Credentials are verified on render.' : 'No server key detected. Free voice previews are available.';
}
$('connect').onclick = () => $('auth').showModal();
$('refresh').onclick = async () => {
  connected((await api('state')).connected);
  if (state.connected) $('auth').close();
};
function selectText(id) {
  doc = {id, citation:$(id).textContent};
  for (const button of $('texts').children) {
    button.classList.toggle('active',button.id===id);
    button.setAttribute('aria-pressed',button.id===id);
  }
  $('passage').value = texts[id];
  $('passage').scrollTop = 0;
  update();
}
function update() {
  const text = $('passage').value.trim();
  $('count').textContent = [...text].length.toLocaleString() + ' characters';
  $('length').textContent = '≈ ' + Math.round((text.match(/\S+/g)||[]).length*60/135) + ' sec at 135 wpm';
  cards.forEach(c=>c.update());
}
function spoken(c) { return [c.direction.trim(),c.text.trim()].join('\n').trim(); }
function same(a,b) {return a.voice===b.voice && a.stability===b.stability && a.seed===b.seed && spoken(a)===spoken(b);}
function name(id) {return state.voices.find(v=>v.id===id).name;}
let page = 0, selectedCard, demoTicket = 0;
const pageSize = 30;
const pretty = s => (s||'').replaceAll('_',' ').replace(/^./,ch=>ch.toUpperCase());
const searchable = text => text.toLowerCase().normalize('NFD').replace(/\p{M}/gu,'');
const voiceById = id => state.voices.find(v=>v.id===id);
const starred = id => state.stars.includes(id);
function fillFilters() {
  for (const field of ['use','age']) {
    const select=$(field);
    for (const label of [...new Set(state.voices.map(v=>v[field]).filter(Boolean))].sort()) {
      if (![...select.options].some(o=>o.value===label)) select.add(new Option(pretty(label),label));
    }
  }
}
function starLabel(btn,v) {
  btn.textContent=starred(v.id)?'★':'☆';
  btn.title=(starred(v.id)?'Remove from shortlist · ':'Shortlist · ')+v.name;
  btn.setAttribute('aria-label',btn.title);
  btn.setAttribute('aria-pressed',starred(v.id));
  btn.onclick=async()=>{
    btn.disabled=true;
    const saved=!starred(v.id);
    try {
      await api('star',{voice:v.id,saved});
      state.stars=state.stars.filter(id=>id!==v.id);
      if(saved) state.stars.push(v.id);
      for(const card of cards) starLabel(card.get('star'),voiceById(card.voice.value));
      if ($('catalog').open) drawVoices();
    } finally {btn.disabled=false;}
  };
}
function browseVoices(card=null){
  selectedCard=card;
  fillFilters();
  $('catalog').showModal();
  $('findVoice').focus();
  drawVoices();
  if(state.voices.length===2 && state.connected) $('sync').click();
}
function resetSample(){
  demoTicket++;
  $('demo').pause();
  $('demo').hidden=true;
  $('now').textContent='Select a preview to listen';
  $('now').className='';
}
async function sample(v) {
  resetSample();
  const ticket=demoTicket;
  $('now').textContent='Loading '+v.name+'…';
  try {
    const {audio}=await api('preview',{voice:v.id});
    if(ticket!==demoTicket)return;
    $('now').textContent=v.name;
    $('demo').src='data:audio/mpeg;base64,'+audio;
    $('demo').hidden=false;
    await $('demo').play();
  } catch(e) {
    if(ticket===demoTicket) {
      $('now').textContent=e.message;
      $('now').className='error';
    }
  }
}
function drawVoices(reset=false){
  if(reset) page=0;
  const terms=searchable($('findVoice').value).split(/\s+/).filter(Boolean);
  const use=$('use').value, age=$('age').value;
  const shortlist=$('stars').getAttribute('aria-pressed')==='true';
  $('stars').textContent='★ Shortlist ('+state.stars.length+')';
  const matches=state.voices.filter(v=>{
    if(v.retired || (shortlist&&!starred(v.id)) || (use&&use!==v.use) || (age&&age!==v.age)) return false;
    const text=searchable([v.name,v.tone,v.description,pretty(v.use),v.age].join(' '));
    return terms.every(t=>text.includes(t));
  });
  const pages=Math.max(1,Math.ceil(matches.length/pageSize));
  page=Math.min(page,pages-1);
  $('found').textContent=matches.length.toLocaleString()+(matches.length===1?' voice':' voices');
  $('page').textContent=(page+1)+' / '+pages;
  $('prevPage').disabled=!page;
  $('nextPage').disabled=page+1===pages;
  const list=$('matches'), top=reset?0:list.scrollTop;
  list.replaceChildren();
  if(!matches.length) list.textContent=shortlist?'Star a voice to keep it here, or clear the filters.':'No matching voices.';
  for(const v of matches.slice(page*pageSize,(page+1)*pageSize)){
    const row=document.createElement('article'), info=document.createElement('div'), actions=document.createElement('div');
    row.className='person';
    actions.className='actions';
    const line=(tag,text,cls='')=>{const node=document.createElement(tag);node.textContent=text;node.className=cls;info.append(node);};
    line('h3',v.name+(v.tone?' · '+v.tone:''));
    line('div',[v.use==='narrative_story'?'Narration':pretty(v.use),pretty(v.age),v.owner?'Shared':'Stock',v.paid?'Paid plan':'',v.rate>1?v.rate+'× rate':''].filter(Boolean).join(' · '),'small');
    if(v.description) line('p',v.description);
    if(v.owner){
      const link=document.createElement('a');
      link.href='https://elevenlabs.io/app/voice-library/share/'+encodeURIComponent(v.owner)+'/'+encodeURIComponent(v.id);
      link.textContent='View in ElevenLabs ↗';
      link.target='_blank';link.rel='noopener noreferrer';info.append(link);
    }
    const star=button('');star.className='text star';starLabel(star,v);
    const play=button('▷ Preview',()=>sample(v));play.disabled=v.preview===false;
    actions.append(star,play);
    for(const c of selectedCard?[selectedCard]:cards){
      const useVoice=button('Use '+c.letter,()=>{
        c.voice.value=v.id;c.update();$('catalog').close();
      });
      if(c.voice.value===v.id) useVoice.className='chosen';
      actions.append(useVoice);
    }
    row.append(info,actions);list.append(row);
  }
  list.scrollTop=top;
}
$('catalog').onclose=resetSample;
$('voices').onclick=()=>browseVoices();
$('stars').onclick=()=>{
  $('stars').setAttribute('aria-pressed',$('stars').getAttribute('aria-pressed')!=='true');
  drawVoices(true);
};
for(const id of ['findVoice','age','use']) $(id).oninput=()=>drawVoices(true);
for(const [id,delta] of [['prevPage',-1],['nextPage',1]]) $(id).onclick=()=>{
  page+=delta;drawVoices();$('matches').scrollTop=0;
};
$('sync').onclick=async()=>{
  $('sync').disabled=true;
  $('sync').textContent='Refreshing…';
  try {
    state=await api('refresh');
    fillFilters();drawVoices(true);update();
  } catch(e) {
    resetSample();$('now').textContent=e.message;$('now').className='error';
  } finally {
    $('sync').disabled=false;$('sync').textContent='Refresh library';
  }
};

class Card {
  constructor(stability) {
    this.el = $('take').content.firstElementChild.cloneNode(true);
    const get = cls => this.el.querySelector('.'+cls);
    this.get = get;
    this.audio = this.el.querySelector('audio');
    this.voice = get('voice');
    this.voice.onclick = () => browseVoices(this);
    this.el.oninput = () => this.update();
    get('preview').onclick = () => this.preview();
    get('render').onclick = () => this.render();
    get('winner').onclick = () => {
      if (!this.match) return;
      choice = this.match;
      $('notes').value = Object.values(state.choices).find(c=>c.id===choice.id)?.notes || '';
      $('pick').showModal();
    };
    get('copy').onclick = () => cards.find(c=>c!==this).apply(this.config());
    this.voice.value = george;
    get('direction').value = '[warm, calm, measured narration]';
    get('stability').value = stability;
    this.update();
  }
  async jumpToTerm(term) {
    const take = this.match;
    if (!take) return;
    const response = await fetch('/timing/'+take.id);
    const {alignment} = await response.json();
    if (take !== this.match || this.audio.getAttribute('src') !== '/audio/'+take.id) return;
    const transcript = alignment?.characters.join('') || '';
    const index = transcript.toLowerCase().indexOf(term.toLowerCase(), transcript.lastIndexOf(']')+1);
    const time = alignment?.character_start_times_seconds[Array.from(transcript.slice(0,index)).length];
    if (index < 0 || !Number.isFinite(time)) return notify('No timing available for this term.');
    this.audio.currentTime = Math.max(0,time-.65);
    await this.play();
  }
  config() {
    return {voice:this.voice.value,
      mode:'Narration', direction:this.get('direction').value.trim(), text:$('passage').value.trim(),
      source:{doc},
      seed:+this.get('seed').value, stability:+this.get('stability').value};
  }
  apply(c) {
    this.voice.value = c.voice;
    for (const key of ['direction','stability','seed']) this.get(key).value=c[key];
    this.update();
  }
  update() {
    const c = this.config(), n = [...spoken(c)].length;
    const v = state.voices.find(x=>x.id===this.voice.value);
    this.voice.textContent = v.name;
    starLabel(this.get('star'), v);
    this.get('description').textContent = [v.tone,v.retired?'No longer listed':v.owner&&!v.added?'Shared · may need adding in ElevenLabs':'',v.paid?'Paid plan':''].filter(Boolean).join(' · ');
    this.get('preview').disabled = v.preview===false || this.busy;
    this.match = state.takes.find(t=>same(c,t.config));
    const render = this.get('render');
    render.disabled = this.busy || (v.retired && !this.match) || !c.text || !c.voice || n>2000 || !this.get('seed').validity.valid;
    render.textContent = this.busy ? 'Rendering…' : this.match ? 'Play cached take' : 'Render take '+this.letter;
    this.get('cost').textContent = n>2000 ? 'Over limit by '+(n-2000)+' characters' :
      this.match ? 'Cached locally · no charge' : n.toLocaleString()+' / 2,000 · ≈ $'+(n*.00008*(v.rate||1)).toFixed(3)+' USD'+(v.rate>1?' · '+v.rate+'× rate':'');
    this.get('winner').disabled = !this.match;
    this.get('links').hidden = !this.match;
    this.audio.hidden = !this.match;
    const jumps = this.get('pronunciation');
    jumps.hidden = !this.match || blind;
    if (!jumps.hidden && jumps.dataset.take !== this.match.id) {
      jumps.dataset.take = this.match.id;
      jumps.replaceChildren('Jump to ');
      for (const term of ['Kurus','Kammāsadamma','bhikkhus','Sambuddha','Buddha','Nibbāna']) {
        if (c.text.split(/[^\p{L}]+/u).includes(term)) jumps.append(button(term,()=>this.jumpToTerm(term)));
      }
    }
    if (this.match) {
      const src = '/audio/'+this.match.id;
      if (this.audio.getAttribute('src')!==src) this.audio.src=src;
      this.get('mp3').href=src;
      this.get('timing').href='/timing/'+this.match.id;
      this.get('status').textContent='Eleven v4 · Saved take';
    } else {
      this.audio.pause();
      this.audio.removeAttribute('src');
      this.get('status').textContent='No take for these settings yet.';
    }
  }
  async play() {
    try { await this.audio.play(); }
    catch (error) { if (error.name !== 'AbortError') notify('Press play to hear the recording.'); }
  }
  async preview() {
    const voice = this.voice.value;
    const ticket = ++this.previewTicket;
    this.get('status').textContent='Loading voice preview…';
    let result;
    try { result = await api('preview',{voice}); }
    catch(e) {this.update();notify(e.message);return;}
    if (ticket !== this.previewTicket || voice!==this.voice.value || blind || this.busy) return;
    this.audio.src='data:audio/mpeg;base64,'+result.audio;
    this.audio.hidden=false;
    this.get('links').hidden=true;
    this.get('pronunciation').hidden=true;
    this.get('winner').disabled=true;
    this.get('status').textContent='Voice sample · '+name(voice)+' · demo script';
    await this.play();
  }
  previewTicket = 0;
  async render() {
    this.previewTicket++;
    if (this.match) {this.update();return this.play();}
    if (!state.connected) {
      connected((await api('state')).connected);
      if (!state.connected) return $('auth').showModal();
    }
    const config = this.config();
    this.busy=true;
    this.update();
    try {
      const result=await api('render',config);
      state=await api('state');
      update();
      if (this.match?.id===result.id) await this.play();
      else notify('Recording added to Saved takes.');
    } finally { this.busy=false; this.update(); }
  }
}
function layout() {
  cards.forEach((c,i)=>{
    c.letter=i?'B':'A';
    c.get('letter').textContent='Take '+c.letter;
    c.get('copy').textContent=i?'← Copy settings':'Copy settings →';
    c.audio.pause();
    $('cards').append(c.el);
  });
  update();
}
$('swap').onclick=()=>{cards.reverse();layout();};
$('blind').onclick=()=>{
  if (!blind && (!cards.every(c=>c.match) || cards[0].match.id===cards[1].match.id))
    return notify('Render two different takes of the same excerpt first.');
  blind=!blind;
  document.body.classList.toggle('blind',blind);
  $('blind').textContent=blind?'Reveal voices':'Blind takes';
  cards.forEach(c=>{c.previewTicket++;c.audio.currentTime=0;});
  if (blind && crypto.getRandomValues(new Uint8Array(1))[0]%2) cards.reverse();
  layout();
};
$('demos').onclick=async()=>{
  if (blind) {
    blind=false;
    document.body.classList.remove('blind','previews');
    $('demos').textContent='Blind previews';
    layout();
    return;
  }
  const ids=cards.map(c=>c.voice.value);
  if (ids[0]===ids[1]) return notify('Choose two different voices first.');
  $('demos').disabled=true;
  try {
    const samples=await Promise.all(ids.map(voice=>api('preview',{voice})));
    if(blind || cards.some((c,i)=>c.busy||c.voice.value!==ids[i])) return;
    blind=true;
    document.body.classList.add('blind','previews');
    $('demos').textContent='Reveal voices';
    for (const [i,c] of cards.entries()) {
      c.previewTicket++;
      c.audio.pause();
      c.audio.src='data:audio/mpeg;base64,'+samples[i].audio;
      c.audio.hidden=false;
      c.get('status').textContent='Free demo · scripts may differ';
    }
    if(crypto.getRandomValues(new Uint8Array(1))[0]%2) cards.reverse();
    cards.forEach((c,i)=>{
      c.letter=i?'B':'A';
      c.get('letter').textContent='Voice '+c.letter;
      $('cards').append(c.el);
    });
  } finally { $('demos').disabled=false; }
};
$('save').onclick=async()=>{
  state=await api('choice',{id:choice.id,mode:'Narration',notes:$('notes').value});
  $('pick').close();
  notify('Narration favorite saved.');
};
$('history').onclick=async()=>{
  state=await api('state');
  const list=$('recordings');
  list.replaceChildren();
  if (!state.takes.length) list.textContent='Your first rendered take will appear here.';
  for (const t of state.takes) {
    const c=t.config, item=document.createElement('div');
    item.className='record';
    const line=(tag,text)=>{const node=document.createElement(tag);node.textContent=text;item.append(node);};
    for (const [mode,fav] of Object.entries(state.choices)) if (fav.id===t.id) line('p','★ '+mode+' · '+fav.notes);
    line('strong',name(c.voice)+' · '+c.mode+' · '+c.source.doc.citation);
    line('p',c.direction+' '+c.text.slice(0,105)+'…');
    const preset = Object.keys(texts).find(id=>texts[id]===c.text);
    if (c.mode==='Narration') cards.forEach(card=>item.append(button((preset?'Load ':'Use settings ')+card.letter,()=>{
      if (preset) selectText(preset);
      card.apply(c);update();$('shelf').close();
    })));
    if (!preset || c.mode!=='Narration') {
      const audio=document.createElement('audio');
      audio.controls=true;
      audio.preload='none';
      audio.src='/audio/'+t.id;
      item.append(audio);
    }
    const link=document.createElement('a');
    link.textContent='Export settings';
    link.download=t.id+'.json';
    link.href='data:application/json;charset=utf-8,'+encodeURIComponent(JSON.stringify(c,null,2));
    item.append(link);
    list.append(item);
  }
  $('shelf').showModal();
};
async function init(){
  state=await api('state');
  connected(state.connected);
  texts = await api('texts');
  for (const id of Object.keys(texts)) $(id).onclick=()=>selectText(id);
  selectText(location.hash==='#reverence'?'reverence':'mindfulness');
  cards=[0,.5].map(stability=>new Card(stability));
  layout();
  if (location.hash==='#voices') browseVoices();
}
window.addEventListener('hashchange', () => location.reload());
init();
