/* 河南遴选批改台 · 前端（零外部依赖） */
const S = { state: null, answers: {}, report: null, selectedRecord: null, currentPaperId: null, activeReviewTaskId: null, trainingSession: null, cloud: null };
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => 'id' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const num = v => { const n = Number(v); return Number.isFinite(n) ? Math.round(n * 10) / 10 : 0; };
const TYPE = { case: '案例分析', doc: '公文写作', essay: '综合分析/大作文' };
const CLOUD_SESSION_KEY = 'henan-linxuan-cloud-session-v1';
let draftSaveTimer = null;

const pad2 = n => String(n).padStart(2, '0');
function applyTheme(theme) {
  const resolved = theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  document.documentElement.dataset.theme = resolved;
  const button = $('#btnTheme'); if (button) {
    button.innerHTML = resolved === 'dark'
      ? '<svg class="theme-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.42 1.42M17.65 17.65l1.42 1.42M2 12h2M20 12h2M4.93 19.07l1.42-1.42M17.65 6.35l1.42-1.42"/></svg>'
      : '<svg class="theme-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M20.5 14.5A8.5 8.5 0 0 1 9.5 3.5 8.5 8.5 0 1 0 20.5 14.5z"/></svg>';
    button.setAttribute('aria-label', resolved === 'dark' ? '切换到浅色外观' : '切换到深色外观');
  }
}
function initTheme() {
  let saved = ''; try { saved = localStorage.getItem('henan-ui-theme') || ''; } catch (_) {}
  applyTheme(saved || null);
  $('#btnTheme').onclick = () => { const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'; applyTheme(next); try { localStorage.setItem('henan-ui-theme', next); } catch (_) {} };
}
const chinaToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date());
const dateAtChinaNoon = s => new Date(String(s) + 'T12:00:00+08:00');
function thirdWeekendOfMarch(year) {
  const firstDow = new Date(Date.UTC(year, 2, 1)).getUTCDay();
  const firstSaturday = 1 + ((6 - firstDow + 7) % 7);
  const thirdSaturday = firstSaturday + 14;
  return [`${year}-03-${pad2(thirdSaturday)}`, `${year}-03-${pad2(thirdSaturday + 1)}`];
}
function estimatedExamPlan(year) {
  const [start, end] = thirdWeekendOfMarch(year);
  const firstDow = new Date(Date.UTC(year, 0, 1)).getUTCDay();
  const firstMonday = 1 + ((1 - firstDow + 7) % 7);
  return {
    name: '河南省省直机关公开遴选公务员（笔试）', subject: '案例分析与对策性论文', timezone: 'Asia/Shanghai',
    duration_minutes: 180, status: 'estimated', year,
    estimated_announcement: `${year}-01-${pad2(firstMonday)}`, estimated_window_start: start, estimated_window_end: end,
    official_announcement_date: '', official_exam_date: '', official_exam_time: '09:00-12:00', official_url: '',
    schedule_note: `按近年规律估算：公告约在 1 月上旬，笔试约在 3 月第三个周末。${year} 年官方日期尚未确认。`,
    reference_url: 'http://www.hnrsks.com/sitesources/hnsrskszx/page_pc/gklxgwyzl/zkgg/list1.html',
    official_history: []
  };
}
function normalizeState(st) {
  if (!st || typeof st !== 'object') return st;
  st.records = Array.isArray(st.records) ? st.records : [];
  st.drafts = st.drafts && typeof st.drafts === 'object' ? st.drafts : {};
  st.issues = Array.isArray(st.issues) ? st.issues : [];
  st.training = st.training && typeof st.training === 'object' ? st.training : {};
  st.review_tasks = Array.isArray(st.review_tasks) ? st.review_tasks : [];
  st.calibration_runs = Array.isArray(st.calibration_runs) ? st.calibration_runs : [];
  st.settings = st.settings || {};
  st.settings.image_max_px = Number(st.settings.image_max_px || 1600);
  st.settings.llm_profiles = Array.isArray(st.settings.llm_profiles) ? st.settings.llm_profiles : [];
  if (!st.exam_plan) {
    const year = new Date().getMonth() > 3 ? new Date().getFullYear() + 1 : new Date().getFullYear();
    st.exam_plan = estimatedExamPlan(year);
  }
  return st;
}
function rollExamPlanIfNeeded() {
  const plan = S.state.exam_plan;
  const cutoff = plan.official_exam_date || plan.estimated_window_end;
  if (!cutoff) return false;
  const grace = new Date(dateAtChinaNoon(cutoff).getTime() + 60 * 86400000);
  const today = dateAtChinaNoon(chinaToday());
  if (today > grace) {
    const old = plan;
    const next = estimatedExamPlan(Number(cutoff.slice(0, 4)) + 1);
    next.official_history = old.official_history || [];
    S.state.exam_plan = next;
    return true;
  }
  return false;
}

async function api(path, opts = {}) {
  if (window.__STANDALONE__ && typeof window.__standaloneApi === 'function') return window.__standaloneApi(path, opts);
  const r = await fetch(path, opts);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || j.detail || ('请求失败 ' + r.status));
  return j;
}
async function saveState() { await api('/api/state', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(S.state) }); }
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.remove('hidden'); clearTimeout(t._t); t._t = setTimeout(() => t.classList.add('hidden'), 3600); }
function curPaper() { return S.state.papers.find(p => p.id === $('#paperSelect').value) || S.state.papers[0]; }
function profileById(id) { return S.state.settings.llm_profiles.find(p => p.id === id); }

function renderAll() {
  renderExamPlan(); renderPaperSelect(); renderWorkbench(); renderTraining(); renderBank(); renderModels(); renderReview();
}

/* ---------- 河南遴选年度考期 ---------- */
function renderExamPlan() {
  const p = S.state.exam_plan;
  const official = !!p.official_exam_date;
  const target = official ? p.official_exam_date : p.estimated_window_start;
  const today = dateAtChinaNoon(chinaToday());
  const days = Math.ceil((dateAtChinaNoon(target) - today) / 86400000);
  const status = days < 0 ? '本年度笔试已举行' : days === 0 ? '今天进入考试日' : `距离${official ? '官方笔试' : '预计笔试窗口'}还有 <b>${days}</b> 天`;
  const dateText = official ? p.official_exam_date : `${p.estimated_window_start}—${p.estimated_window_end}`;
  const link = p.official_url || p.reference_url || '';
  $('#examPlan').innerHTML = `
    <div class="exam-plan-main">
      <div><div class="exam-kicker">${p.year} 河南遴选 · 年度考试节奏</div>
        <h2>${esc(p.name || '河南省省直机关公开遴选公务员')}</h2>
        <div class="exam-countdown">${status}</div></div>
      <button class="btn sm" id="btnEditExamPlan">维护考期</button>
    </div>
    <div class="exam-facts">
      <span><b>日期：</b>${esc(dateText)} <span class="badge ${official ? '' : 'estimate'}">${official ? '官方确认' : '按近年规律预测'}</span></span>
      <span><b>科目：</b>${esc(p.subject || '案例分析与对策性论文')} · ${esc(p.official_exam_time || '09:00-12:00')}</span>
      <span><b>公告：</b>${official && p.official_announcement_date ? esc(p.official_announcement_date) : '预计 ' + esc(p.estimated_announcement || '1月上旬')}</span>
      ${link ? `<a href="${esc(link)}" target="_blank" rel="noreferrer">官方参考公告</a>` : ''}
    </div>
    <div class="exam-note">${esc(p.schedule_note || '')}</div>`;
  $('#btnEditExamPlan').onclick = openExamPlanEditor;
}
function openExamPlanEditor() {
  const p = S.state.exam_plan, el = $('#examPlanEditor');
  el.classList.remove('hidden');
  el.innerHTML = `<div class="card-head"><h2>维护河南遴选考期</h2><button class="btn sm" id="btnCloseExamEditor">关闭</button></div>
    <div class="model-grid">
      <div class="field"><label>年度</label><input id="epYear" type="number" value="${p.year || ''}"></div>
      <div class="field"><label>官方笔试日期（发布后填写）</label><input id="epOfficialDate" type="date" value="${esc(p.official_exam_date || '')}"></div>
      <div class="field"><label>官方公告日期</label><input id="epOfficialAnnounce" type="date" value="${esc(p.official_announcement_date || '')}"></div>
      <div class="field"><label>考试时段</label><input id="epTime" value="${esc(p.official_exam_time || '09:00-12:00')}"></div>
      <div class="field"><label>官方公告链接</label><input id="epUrl" value="${esc(p.official_url || '')}" placeholder="http://www.hnrsks.com/..."></div>
      <div class="field"><label>预测窗口开始</label><input id="epEstStart" type="date" value="${esc(p.estimated_window_start || '')}"></div>
      <div class="field"><label>预测窗口结束</label><input id="epEstEnd" type="date" value="${esc(p.estimated_window_end || '')}"></div>
    </div>
    <div class="field"><label>考期说明</label><textarea id="epNote">${esc(p.schedule_note || '')}</textarea></div>
    <div class="answer-tools"><button class="btn primary" id="btnSaveExamPlan">保存考期</button><button class="btn" id="btnResetExamPlan">恢复年度规律预测</button></div>`;
  $('#btnCloseExamEditor').onclick = () => el.classList.add('hidden');
  $('#btnResetExamPlan').onclick = () => {
    const year = +$('#epYear').value || new Date().getFullYear();
    const next = estimatedExamPlan(year); next.official_history = p.official_history || [];
    S.state.exam_plan = next; saveState().then(() => { renderExamPlan(); openExamPlanEditor(); toast('已恢复年度规律预测'); });
  };
  $('#btnSaveExamPlan').onclick = () => {
    const year = +$('#epYear').value;
    const officialDate = $('#epOfficialDate').value;
    Object.assign(p, {
      year, official_exam_date: officialDate, official_announcement_date: $('#epOfficialAnnounce').value,
      official_exam_time: $('#epTime').value.trim(), official_url: $('#epUrl').value.trim(),
      estimated_window_start: $('#epEstStart').value, estimated_window_end: $('#epEstEnd').value,
      schedule_note: $('#epNote').value.trim(), status: officialDate ? 'official' : 'estimated'
    });
    saveState().then(() => { renderExamPlan(); el.classList.add('hidden'); toast(officialDate ? '官方考期已保存' : '预测考期已保存'); });
  };
  el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}
function renderPaperSelect() {
  const sel = $('#paperSelect');
  const prev = sel.value;
  sel.innerHTML = S.state.papers.map(p => `<option value="${p.id}">${esc(p.title)}</option>`).join('');
  if (prev && S.state.papers.some(p => p.id === prev)) sel.value = prev;
  const rf = $('#reviewPaperFilter');
  rf.innerHTML = '<option value="">全部套卷</option>' + S.state.papers.map(p => `<option value="${p.id}">${esc(p.title)}</option>`).join('');
  const af = $('#reviewAuthorFilter'), prevAuthor = af.value;
  const authors = [...new Set(['本人', ...S.state.records.map(r => r.answer_author || '本人').filter(Boolean)])];
  af.innerHTML = '<option value="">全部提供者</option>' + authors.map(a => `<option value="${esc(a)}">${esc(a)}</option>`).join('');
  if (authors.includes(prevAuthor)) af.value = prevAuthor;
}
function renderWorkbench() {
  const p = curPaper(); if (!p) return;
  if (S.currentPaperId !== p.id) {
    S.currentPaperId = p.id;
    const draft = S.state.drafts[p.id] || {};
    S.answers = { ...(draft.answers || {}) };
    $('#answerAuthor').value = draft.answer_author || '本人';
  }
  $('#gradeHint').textContent = `共 ${p.questions.length} 题 · 满分 ${p.questions.reduce((a, q) => a + num(q.max_score), 0)} 分`;
  $('#paperInfo').innerHTML = `<h3>${esc(p.title)}</h3>
    <div class="meta"><span>来源：${esc(p.source || '自建')}</span><span>可信度：${esc(p.credibility || '自建')}</span><span>${esc(p.date || '')}</span></div>
    ${p.note ? `<p class="muted" style="margin-top:6px">${esc(p.note)}</p>` : ''}
    ${p.high_scorer_analysis ? `<details class="ref high-score-analysis"><summary>高分选手优点分析</summary><div class="refbody">${esc(p.high_scorer_analysis)}\n\n<b>证据说明：</b>${esc(p.high_scorer_evidence || '依据公开评分资料分析')}${p.course_url ? `\n\n<a href="${esc(p.course_url)}" target="_blank" rel="noreferrer">查看北辰公开解析课</a>` : ''}</div></details>` : ''}`;
  $('#questionList').innerHTML = p.questions.map((q, i) => `
    <div class="qcard" data-qid="${q.id}">
      <div class="qhead">
        <div><div class="qtitle">${esc(q.title || ('第' + (i + 1) + '题'))}</div>
          <div class="qmeta"><span class="tag">${TYPE[q.type] || q.type}</span><span>满分 ${num(q.max_score)} 分</span>
          ${q.word_limit ? `<span>不超过 ${q.word_limit} 字</span>` : ''}${q.ignore_format ? '<span>不考虑格式</span>' : ''}</div></div>
        <span class="muted">采分点 ${(q.points || []).length} 条</span>
      </div>
      <div class="qprompt">${esc(q.prompt)}</div>
      ${q.material ? `<details class="ref material-box"><summary>查看题目原始材料</summary>
        <div class="refbody">${esc(q.material)}</div></details>` : `<div class="material-warning"><b>原始材料未录入</b>：当前只能按题干、参考要点和北辰点评批改；补充材料后才能判断材料提炼是否完整。</div>`}
      ${q.reference || q.beichen_comment ? `<details class="ref"><summary>查看参考答案与北辰点评</summary>
        <div class="refbody">${q.reference ? '<b>参考答案：</b>' + esc(q.reference) + '\n\n' : ''}${q.beichen_comment ? '<b>北辰点评：</b>' + esc(q.beichen_comment) : ''}${q.material_source ? '\n\n<b>材料来源说明：</b>' + esc(q.material_source) : ''}${q.source_url ? '\n\n' + `<a href="${esc(q.source_url)}" target="_blank" rel="noreferrer">查看公开来源</a>` : ''}</div></details>` : ''}
      <div class="answer-tools">
        <button class="btn sm" data-act="upload-text" data-qid="${q.id}">${window.__STANDALONE__ ? '导入 TXT / Markdown' : '上传 Word / PDF / TXT'}</button>
        <button class="btn sm" data-act="upload-image" data-qid="${q.id}">多页拍照 / 图片识别</button>
        <button class="btn sm ghost" data-act="clear" data-qid="${q.id}">清空</button>
        <input type="file" hidden data-file="text" data-qid="${q.id}" accept="${window.__STANDALONE__ ? '.txt,.md,.markdown,.csv' : '.docx,.pdf,.txt,.md'}">
        <input type="file" hidden multiple data-file="image" data-qid="${q.id}" accept="image/*,.heic,.heif">
      </div>
      <textarea class="answer" data-qid="${q.id}" placeholder="在此粘贴或上传你的作答……">${esc(S.answers[q.id] || '')}</textarea>
      <div class="wc" data-wc="${q.id}"></div>
      <div class="autosave-note">作答会自动保存草稿；整卷批改并保存后，原文和当时题目材料会一并存入复盘记录。</div>
    </div>`).join('');
  p.questions.forEach(q => updateWC(q.id));
}
function scheduleDraftSave() {
  clearTimeout(draftSaveTimer);
  draftSaveTimer = setTimeout(async () => {
    const p = curPaper(); if (!p) return;
    S.state.drafts[p.id] = { answers: { ...S.answers }, answer_author: $('#answerAuthor').value.trim() || '本人', updated_at: new Date().toISOString() };
    try { await saveState(); } catch (e) { toast('草稿保存失败：' + e.message); }
  }, 600);
}
function updateWC(qid) {
  const p = curPaper(); const q = p.questions.find(x => x.id === qid);
  const ta = $(`textarea[data-qid="${qid}"]`); const el = $(`[data-wc="${qid}"]`);
  if (!ta || !el || !q) return;
  const n = ta.value.replace(/\s/g, '').length;
  let s = `已写 ${n} 字`;
  if (q.word_limit && n > q.word_limit) s += ` · 超出上限 ${n - q.word_limit} 字`;
  else if (q.word_min && n < q.word_min) s += ` · 低于建议下限 ${q.word_min} 字`;
  el.textContent = s; el.classList.toggle('over', !!(q.word_limit && n > q.word_limit));
}

/* ---------- 文件上传与 OCR ---------- */
function processImageForVision(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('无法读取图片：' + file.name));
    reader.onload = () => {
      const im = new Image();
      im.onerror = () => reject(new Error('浏览器无法解码图片：' + file.name));
      im.onload = () => {
        const maxpx = Math.max(1000, Math.min(3200, Number(S.state.settings.image_max_px || 1600)));
        let w = im.naturalWidth, h = im.naturalHeight;
        const longest = Math.max(w, h); if (longest > maxpx) { const k = maxpx / longest; w = Math.round(w * k); h = Math.round(h * k); }
        const canvas = document.createElement('canvas'); canvas.width = w; canvas.height = h;
        const ctx = canvas.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h); ctx.drawImage(im, 0, 0, w, h);
        try {
          const pixels = ctx.getImageData(0, 0, w, h), p = pixels.data;
          for (let i = 0; i < p.length; i += 4) {
            const g = 0.299 * p[i] + 0.587 * p[i + 1] + 0.114 * p[i + 2];
            const enhanced = Math.max(0, Math.min(255, (g - 128) * 1.18 + 128));
            p[i] = p[i + 1] = p[i + 2] = enhanced;
          }
          ctx.putImageData(pixels, 0, 0);
        } catch (_) {}
        const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
        resolve({ kind: 'image', mime: 'image/jpeg', base64: dataUrl.slice(dataUrl.indexOf(',') + 1), filename: file.name || '拍照' });
      };
      im.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}
async function handleFile(input) {
  const qid = input.dataset.qid, kind = input.dataset.file;
  const files = [...input.files]; if (!files.length) return;
  const selected = kind === 'image' ? files : files.slice(0, 1);
  for (let i = 0; i < selected.length; i++) {
    const file = selected[i];
    toast(selected.length > 1 ? `正在处理第 ${i + 1}/${selected.length} 页：${file.name}` : `正在本地解析 ${file.name} …`);
    try {
      if (kind === 'image') {
        let processed;
        try { processed = await processImageForVision(file); }
        catch (firstError) {
          if (window.__STANDALONE__) throw firstError;
          const fallback = new FormData(); fallback.append('file', file);
          processed = await api('/api/parse', { method: 'POST', body: fallback });
          if (processed.kind !== 'image') throw firstError;
        }
        await ocrImage(qid, processed, i + 1, selected.length);
        continue;
      }
      const fd = new FormData(); fd.append('file', file);
      const r = await api('/api/parse', { method: 'POST', body: fd });
      if (r.kind === 'text') {
        const ta = $(`textarea[data-qid="${qid}"]`);
        ta.value = (ta.value ? ta.value.trimEnd() + '\n\n' : '') + r.text.trim();
        S.answers[qid] = ta.value; updateWC(qid);
        toast('已导入文本：' + r.filename);
      }
    } catch (e) { toast(`第 ${i + 1} 页解析失败：` + e.message); break; }
  }
  scheduleDraftSave();
  input.value = '';
}
async function ocrImage(qid, img, pageNo = 1, pageTotal = 1) {
  const prof = profileById(S.state.settings.active_ocr);
  if (!prof) return toast('请先在「模型配置」中选择一个识图模型（DeepSeek 不支持图片）');
  if (!prof.api_key) return toast('识图模型尚未填写 API Key');
  toast(pageTotal > 1 ? `正在识别第 ${pageNo}/${pageTotal} 页……` : '正在调用识图模型识别图片……');
  const body = {
    base_url: prof.base_url, api_key: prof.api_key, model: prof.model,
    temperature: 0, max_tokens: 4000,
    messages: [{ role: 'user', content: [
      { type: 'text', text: '请逐字识别这张遴选考试作答照片中的文字，按原有分条与段落输出，只输出识别出的正文，不要解释、不要纠错、不要添加标题。' },
      { type: 'image_url', image_url: { url: `data:${img.mime};base64,${img.base64}` } }
    ] }]
  };
  try {
    const r = await api('/api/llm', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const txt = r.data.choices?.[0]?.message?.content || '';
    const ta = $(`textarea[data-qid="${qid}"]`);
    ta.value = (ta.value ? ta.value.trimEnd() + '\n\n' : '') + String(typeof txt === 'string' ? txt : JSON.stringify(txt)).trim();
    S.answers[qid] = ta.value; updateWC(qid);
    toast(pageTotal > 1 ? `第 ${pageNo}/${pageTotal} 页识别完成，请核对后批改` : '识别完成，请核对后批改');
  } catch (e) { toast('识别失败：' + e.message); }
}

/* ---------- 批改引擎 ---------- */
function buildPrompt(p, q, answerOverride) {
  const rub = S.state.rubric;
  const cal = (S.state.calibration_runs || [])[0];
  const calibrationNote = cal && cal.n >= 3 ? `最近 ${cal.n} 份北辰真实分校准样本显示：AI 平均偏差 ${cal.bias > 0 ? '+' : ''}${cal.bias} 分/百分制，平均绝对偏差 ${cal.mae} 分。${cal.bias > 2 ? '本轮应重点收紧空泛表达、可给可不给点的给分，避免整体偏高。' : cal.bias < -2 ? '本轮应重点检查语义命中是否被误判，避免重复扣分导致整体偏低。' : '整体偏差暂时稳定，保持现有尺度，不要为追求接近某个分数而臆造扣分。'}` : '当前带北辰真实分的样本不足 3 份，按既定标准独立评分，不根据单次结果临时改严宽。';
  const dims = (rub.dimensions[q.type] || []).map((d, i) =>
    `${i + 1}. ${d.name}（阅卷权重约 ${Math.round((d.max_ratio || 0) * 100)}%）：${d.desc}`).join('\n');
  const pts = (q.points || []).map(pt =>
    `- [${pt.id}] ${pt.label}（满分 ${num(pt.score)} 分；核分提示：${pt.hint || pt.keywords || ''}）`).join('\n');
  return `你是河南省直机关公开遴选笔试资深阅卷专家，严格按照北辰遴选的判分口径批改下面这道题。

【北辰判分总则】
${rub.general_principles.map((x, i) => (i + 1) + '. ' + x).join('\n')}

【近期校准提示】
${calibrationNote}

【本题信息】
题型：${TYPE[q.type] || q.type}
题干与要求：${q.prompt}
满分：${num(q.max_score)} 分${q.word_limit ? '；字数上限 ' + q.word_limit + ' 字' : ''}${q.word_min ? '；建议下限 ' + q.word_min + ' 字' : ''}
作答身份：${q.identity || '未限定'}
${q.ignore_format ? '注意：题干明确“不考虑格式”，格式不作为评分或扣分依据。' : ''}

【题目原始材料】
${q.material || '（当前未录入完整原始材料。只能依据题干、参考要点和北辰点评评分；不要在理由中虚构材料细节，并在总评中提醒材料未录入可能影响判断。）'}

【参考答案 / 材料要点】
${q.reference || '（无现成参考答案，请依据题干与北辰判分总则独立判定）'}
${q.beichen_comment ? '\n【北辰专家组点评口径】\n' + q.beichen_comment : ''}

【本题采分点（满分之和已等于本题满分，按语义逐条判定）】
${pts || '（本题未预设采分点，请先依据参考答案与题干提炼 3-6 条采分点，每条给出合理分值，分值之和等于满分）'}

【质量评估维度（只做质量扣减，不再额外加分）】
${dims}

【通用扣分项】
${rub.common_deductions.map(d => `- ${d.name}：${d.hint}`).join('\n')}

【考生作答】
<<<ANSWER>>>
${answerOverride ?? S.answers[q.id] ?? '（未作答）'}
<<<END>>>

【输出要求】只输出一个合法 JSON 对象，不要 markdown 代码块，不要任何多余文字。字段如下：
{
  "score": 数字,
  "max_score": ${num(q.max_score)},
  "word_count": 数字,
  "points": [
    {"id": "采分点id", "label": "采分点名称", "max": 数字, "awarded": 数字,
     "verdict": "hit|partial|miss", "error_type": "命中留空|漏材料要点|表述不准|结构错误|身份站位错误|对策空泛|格式错误|字数卷面|其他", "evidence": "从考生作答中逐字摘录的原句，未命中则空字符串", "reason": "给分/扣分理由"}
  ],
  "dimensions": [
    {"id": "维度id", "name": "维度名", "adjust": 负数或0, "comment": "具体评价"}
  ],
  "deductions": [
    {"name": "扣分项名称", "delta": 负数, "evidence": "原句摘录", "reason": "理由"}
  ],
  "overall": "一段直指问题的总评，不要客套",
  "word_replacements": [{"from":"原文口语表达","to":"更准确的机关规范表达"}],
  "action_reminder": "下一次遇到这类题时，第一反应应该做的一个具体动作",
  "suggestions": ["可执行的改进建议1", "可执行的改进建议2", "..."]
}

【硬性约束，违反即视为批改失败】
1. points 必须覆盖上面列出的全部采分点，不得增删、不得改 id 与 max；若本题未预设采分点，则自行提炼并令 max 之和等于满分。
2. 必须按语义判定，不是关键词匹配：换一种说法但意思准确、概括到位即判 hit；只沾边或缺少关键展开判 partial；完全未涉及判 miss。
3. evidence 必须是考生作答中的逐字原句摘录，禁止编造或改写；未命中时留空。
4. 分数公式严格成立：score = points.awarded 之和 + dimensions.adjust 之和 + deductions.delta 之和，且 0 <= score <= max_score；所有分值取 0.5 的倍数。
5. 采分点已占满本题满分，因此 dimensions.adjust 只填因该项明显不足而造成的扣减（0、-0.5、-1、-2 等），不得为正数；无明显问题填 0。
6. deductions 只列确实存在的问题；题干写明不考虑格式时不得因格式扣分。
7. 若作答明显超字数，须在 deductions 中体现；若作答为空，所有采分点判 miss、score 为 0。
8. 每个未命中或部分命中的采分点必须填写 error_type；规范词替换只给 0-5 条，不要为了替换而改掉有效采分关键词。`;
}
function extractJSON(text) {
  let s = String(text || '').trim();
  s = s.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a < 0 || b <= a) throw new Error('模型未返回 JSON');
  return JSON.parse(s.slice(a, b + 1));
}
const halfPoint = v => Math.round(Number(v || 0) * 2) / 2;
const ERROR_TYPES = ['漏材料要点', '表述不准', '结构错误', '身份站位错误', '对策空泛', '格式错误', '字数卷面', '其他'];
function inferErrorType(point) {
  if (!point || point.verdict === 'hit') return '';
  if (ERROR_TYPES.includes(point.error_type)) return point.error_type;
  const text = `${point.label || ''}${point.reason || ''}`;
  if (/格式|标题|主送|落款|日期|文种/.test(text)) return '格式错误';
  if (/字数|超限|卷面|难以辨认/.test(text)) return '字数卷面';
  if (/身份|站位|角色|部门权限/.test(text)) return '身份站位错误';
  if (/结构|层次|小标题|分条|逻辑/.test(text)) return '结构错误';
  if (/对策.*空|不可行|不具体|缺少手段/.test(text)) return '对策空泛';
  if (/未涉及|未提|漏|缺少要点|没有覆盖/.test(text)) return '漏材料要点';
  if (/表述|关键词|概括不准|意思接近/.test(text)) return '表述不准';
  return '其他';
}
function normalizeGrade(j, q) {
  const returned = Array.isArray(j.points) ? j.points : [];
  if ((q.points || []).length) {
    j.points = q.points.map((expected, i) => {
      const got = returned.find(x => x.id === expected.id) || returned[i] || {};
      const max = num(expected.score), awarded = Math.max(0, Math.min(max, halfPoint(got.awarded)));
      const verdict = ['hit', 'partial', 'miss'].includes(got.verdict) ? got.verdict : awarded === max ? 'hit' : awarded > 0 ? 'partial' : 'miss';
      const point = {
        ...got, id: expected.id, label: expected.label, max, awarded,
        verdict,
        evidence: String(got.evidence || ''), reason: String(got.reason || '模型未返回该采分点，已按未命中处理')
      };
      point.error_type = inferErrorType(point);
      return point;
    });
  } else {
    j.points = returned.map(x => {
      const max = Math.max(0, halfPoint(x.max)), awarded = Math.max(0, Math.min(max, halfPoint(x.awarded)));
      const point = { ...x, max, awarded, verdict: ['hit', 'partial', 'miss'].includes(x.verdict) ? x.verdict : awarded > 0 ? 'partial' : 'miss' };
      point.error_type = inferErrorType(point); return point;
    });
  }
  j.dimensions = (Array.isArray(j.dimensions) ? j.dimensions : []).map(x => ({ ...x, adjust: Math.min(0, halfPoint(x.adjust)), comment: String(x.comment || '') }));
  j.deductions = (Array.isArray(j.deductions) ? j.deductions : []).map(x => ({ ...x, delta: Math.min(0, halfPoint(x.delta)), reason: String(x.reason || '') }));
  j.word_count = num(j.word_count);
  j.word_replacements = (Array.isArray(j.word_replacements) ? j.word_replacements : []).slice(0, 5).map(x => ({ from: String(x.from || x.原 || ''), to: String(x.to || x.改为 || '') })).filter(x => x.from && x.to);
  j.action_reminder = String(j.action_reminder || '');
  return recompute(j);
}
async function gradeQuestion(p, q, prof, answerOverride) {
  const body = {
    base_url: prof.base_url, api_key: prof.api_key, model: prof.model,
    temperature: prof.temperature ?? 0.2, max_tokens: prof.max_tokens ?? 4000,
    messages: [{ role: 'user', content: buildPrompt(p, q, answerOverride) }]
  };
  const r = await api('/api/llm', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const content = r.data.choices?.[0]?.message?.content || '';
  const j = extractJSON(content);
  j.qid = q.id; j.title = q.title; j.type = q.type; j.max_score = num(q.max_score);
  j.answer = String(answerOverride ?? S.answers[q.id] ?? '');
  j.question_snapshot = {
    title: q.title || '', prompt: q.prompt || '', material: q.material || '', material_source: q.material_source || '',
    reference: q.reference || '', beichen_comment: q.beichen_comment || '', source_url: q.source_url || ''
  };
  return normalizeGrade(j, q);
}
function recompute(j) {
  const ps = (j.points || []).reduce((a, x) => a + num(x.awarded), 0);
  const ds = (j.dimensions || []).reduce((a, x) => a + num(x.adjust), 0);
  const dd = (j.deductions || []).reduce((a, x) => a + num(x.delta), 0);
  const raw = num(ps + ds + dd);
  j.score = Math.max(0, Math.min(num(j.max_score), raw));
  j.raw_sum = raw;
  return j;
}
async function gradeAll() {
  const p = curPaper(); if (!p) return;
  const prof = profileById(S.state.settings.active_llm);
  if (!prof) return toast('请先在「模型配置」中选择批改模型');
  if (!prof.api_key) return toast('批改模型尚未填写 API Key，请到「模型配置」填写');
  p.questions.forEach(q => { S.answers[q.id] = $(`textarea[data-qid="${q.id}"]`).value; });
  const answerAuthor = $('#answerAuthor').value.trim() || '本人';
  S.state.drafts[p.id] = { answers: { ...S.answers }, answer_author: answerAuthor, updated_at: new Date().toISOString() };
  try { await saveState(); } catch (e) { toast('批改前草稿保存失败：' + e.message); }
  const btn = $('#btnGradeAll'); btn.disabled = true;
  const details = [];
  try {
    for (let i = 0; i < p.questions.length; i++) {
      const q = p.questions[i];
      btn.textContent = `批改中 ${i + 1}/${p.questions.length}：${q.title}`;
      try { details.push(await gradeQuestion(p, q, prof)); }
      catch (e) { toast(`第 ${i + 1} 题批改失败：${e.message}`); return; }
    }
    S.report = {
      id: uid(), date: new Date().toISOString().slice(0, 16).replace('T', ' '),
      paper_id: p.id, paper_title: p.title, model: prof.name,
      answer_author: answerAuthor,
      max_total: num(details.reduce((a, d) => a + d.max_score, 0)),
      total: num(details.reduce((a, d) => a + d.score, 0)),
      details, answers: { ...S.answers }, reviewed: false
    };
    await saveRecord(true);
    renderReport();
    toast('批改完成并已自动存档，可继续人工改判或用“保存更新”同步修改');
  } finally { btn.disabled = false; btn.textContent = '开始整卷批改'; }
}
function verdictLabel(v) { return { hit: '命中', partial: '部分命中', miss: '未命中' }[v] || v; }
function rewriteHistoryHtml(d) {
  if (!(d.rewrites || []).length) return '';
  return `<div class="rewrite-history"><h3>重写复测记录</h3>${d.rewrites.map((rw, i) => `
    <details class="rewrite-attempt" ${i === d.rewrites.length - 1 ? 'open' : ''}>
      <summary>第 ${i + 1} 次重写：${rw.score} / ${rw.max_score} 分（较原稿 ${rw.delta >= 0 ? '+' : ''}${rw.delta} 分）</summary>
      <div class="muted">${esc(rw.date || '')}</div>
      <table><thead><tr><th>采分点</th><th>判定</th><th>得分</th><th>理由</th></tr></thead><tbody>
        ${(rw.points || []).map(p => `<tr><td>${esc(p.label)}</td><td>${verdictLabel(p.verdict)}</td><td>${p.awarded}/${p.max}</td><td>${esc(p.reason || '')}${p.evidence ? `<div class="evidence">原句：${esc(p.evidence)}</div>` : ''}</td></tr>`).join('')}
      </tbody></table>
      ${rw.overall ? `<div class="advice"><b>重写后总评</b><div>${esc(rw.overall)}</div></div>` : ''}
    </details>`).join('')}</div>`;
}
function rewriteBlock(d, qi, r) {
  const snap = d.question_snapshot || {};
  const original = d.answer || (r.answers || {})[d.qid] || '';
  return `<details class="rewrite-box">
    <summary>对照范答与重写复测</summary>
    <div class="compare-grid">
      <article><b>本次作答原文</b><div class="compare-text">${esc(original || '（未记录）')}</div></article>
      <article><b>题目原始材料</b><div class="compare-text">${esc(snap.material || '（当前未录入完整材料）')}</div></article>
      <article><b>参考答案 / 高分方向</b><div class="compare-text">${esc(snap.reference || '（未录入参考答案）')}</div></article>
    </div>
    ${snap.beichen_comment ? `<div class="advice"><b>北辰点评对照</b><div>${esc(snap.beichen_comment)}</div></div>` : ''}
    <label class="rewrite-label">补点后重写稿</label>
    <textarea class="rewrite-text" data-rewrite-text="${qi}" placeholder="根据上面的范答和失分点重新作答；提交后会用当前批改模型单独复测并保留前后分差。">${esc(d.rewrite_draft || '')}</textarea>
    <div class="answer-tools"><button class="btn primary j-grade-rewrite" data-qi="${qi}">批改重写稿</button><span class="muted">原批改结果不会被覆盖</span></div>
    ${rewriteHistoryHtml(d)}
  </details>`;
}
function renderReport() {
  const r = S.report; if (!r) return;
  const rate = r.max_total ? Math.round(r.total / r.max_total * 100) : 0;
  $('#reportArea').classList.remove('hidden');
  $('#reportArea').innerHTML = `
    <div class="score-summary">
      <div><div class="bigscore">${r.total} <small>/ ${r.max_total} 分</small></div><div class="muted">得分率 ${rate}% · 模型 ${esc(r.model)} ${r.reviewed ? '· 已人工改判' : ''}</div></div>
      <div class="bar"><i style="width:${rate}%"></i></div>
      <div style="display:flex;gap:8px">
        <button class="btn primary" id="btnSaveRecord">${r.auto_saved ? '保存更新' : '保存到复盘'}</button>
        <button class="btn" id="btnExportReport">导出批改报告</button>
      </div>
    </div>
    <div class="calibration-row">
      <label>答卷提供者 <input class="j-author" value="${esc(r.answer_author || '本人')}" placeholder="本人 / 姓名 / 匿名样本"></label>
      <label>北辰本次模考得分 <input class="score-in j-beichen" type="number" step="0.1" min="0" max="${r.max_total}" value="${r.beichen_score ?? ''}" placeholder="待录入"></label>
      <label>北辰来源 / 备注 <input class="j-beichen-note" value="${esc(r.beichen_note || '')}" placeholder="如：第20届笔试模考大赛"></label>
      <span class="muted">录入后保存，复盘中心会计算 AI 分与北辰真实分的偏差。</span>
    </div>
    <div class="muted" style="margin-top:10px">逐点判定可人工改判：改「判定」会自动带出建议分值，也可直接改分值，总分实时重算。</div>
    ${r.details.map((d, qi) => `
      <div class="qreport" data-qi="${qi}">
        <div class="qr-head"><span>${esc(d.title)} <span class="muted">(${TYPE[d.type] || d.type})</span></span>
          <span class="qscore" data-qscore="${qi}">${d.score} / ${d.max_score} 分</span></div>
        <div class="qr-body">
          <table><thead><tr><th style="width:30%">采分点</th><th style="width:11%">判定</th><th style="width:9%">得分</th><th>依据与理由</th></tr></thead>
          <tbody>${(d.points || []).map((pt, pi) => `
            <tr data-qi="${qi}" data-pi="${pi}">
              <td><b>${esc(pt.label)}</b><div class="muted">满分 ${pt.max}</div></td>
              <td><select class="sel-in j-verdict">
                <option value="hit" ${pt.verdict === 'hit' ? 'selected' : ''}>命中</option>
                <option value="partial" ${pt.verdict === 'partial' ? 'selected' : ''}>部分命中</option>
                <option value="miss" ${pt.verdict === 'miss' ? 'selected' : ''}>未命中</option></select></td>
              <td><input class="score-in j-awarded" type="number" step="0.5" min="0" max="${pt.max}" value="${pt.awarded}"></td>
              <td>${pt.error_type ? `<span class="issue-type">${esc(pt.error_type)}</span> ` : ''}${esc(pt.reason || '')}${pt.evidence ? `<div class="evidence">原句：${esc(pt.evidence)}</div>` : ''}</td>
            </tr>`).join('')}</tbody></table>
          ${(d.dimensions || []).length ? `<h3 style="margin:14px 0 6px;font-size:14px">质量维度（只做扣减）</h3>
            <table><thead><tr><th style="width:30%">维度</th><th style="width:11%">调整</th><th>评价</th></tr></thead><tbody>
            ${d.dimensions.map((x, di) => `<tr><td>${esc(x.name)}</td>
              <td><input class="score-in j-adjust" data-qi="${qi}" data-di="${di}" type="number" step="0.5" max="0" value="${x.adjust}"></td>
              <td>${esc(x.comment || '')}</td></tr>`).join('')}</tbody></table>` : ''}
          ${(d.deductions || []).length ? `<h3 style="margin:14px 0 6px;font-size:14px">扣分项</h3>
            <table><thead><tr><th style="width:30%">问题</th><th style="width:11%">扣分</th><th>依据</th></tr></thead><tbody>
            ${d.deductions.map((x, xi) => `<tr><td>${esc(x.name)}</td>
              <td><input class="score-in j-delta" data-qi="${qi}" data-xi="${xi}" type="number" step="0.5" max="0" value="${x.delta}"></td>
              <td>${esc(x.reason || '')}${x.evidence ? `<div class="evidence">原句：${esc(x.evidence)}</div>` : ''}</td></tr>`).join('')}</tbody></table>` : ''}
          ${d.overall || (d.suggestions || []).length ? `<div class="advice"><b>总评</b><div>${esc(d.overall || '')}</div>
            ${(d.suggestions || []).length ? '<b style="display:block;margin-top:8px">提分建议</b><ul>' + d.suggestions.map(s => `<li>${esc(s)}</li>`).join('') + '</ul>' : ''}</div>` : ''}
          ${(d.word_replacements || []).length ? `<div class="word-replacements"><b>规范词替换</b>${d.word_replacements.map(x => `<div><span>${esc(x.from)}</span><i>→</i><b>${esc(x.to)}</b></div>`).join('')}</div>` : ''}
          ${d.action_reminder ? `<div class="action-reminder"><b>下次动作提醒</b>${esc(d.action_reminder)}</div>` : ''}
          ${rewriteBlock(d, qi, r)}
        </div>
      </div>`).join('')}`;
  $('#btnSaveRecord').onclick = saveRecord;
  $('#btnExportReport').onclick = exportReport;
}
$('#reportArea').addEventListener('change', e => {
  const r = S.report; if (!r) return;
  if (e.target.classList.contains('j-author')) { r.answer_author = e.target.value.trim() || '本人'; return; }
  if (e.target.classList.contains('j-beichen')) { r.beichen_score = e.target.value === '' ? null : num(e.target.value); return; }
  if (e.target.classList.contains('j-beichen-note')) { r.beichen_note = e.target.value.trim(); return; }
  const tr = e.target.closest('tr[data-qi][data-pi]');
  if (tr) {
    const d = r.details[+tr.dataset.qi], pt = d.points[+tr.dataset.pi];
    if (e.target.classList.contains('j-verdict')) {
      pt.verdict = e.target.value;
      pt.awarded = pt.verdict === 'hit' ? pt.max : pt.verdict === 'partial' ? num(pt.max / 2) : 0;
      pt.error_type = inferErrorType(pt);
      tr.querySelector('.j-awarded').value = pt.awarded;
    } else if (e.target.classList.contains('j-awarded')) {
      pt.awarded = num(e.target.value);
    }
    recompute(d); refreshScores(); return;
  }
  if (e.target.classList.contains('j-adjust')) {
    const d = r.details[+e.target.dataset.qi];
    d.dimensions[+e.target.dataset.di].adjust = num(e.target.value);
    recompute(d); refreshScores(); return;
  }
  if (e.target.classList.contains('j-delta')) {
    const d = r.details[+e.target.dataset.qi];
    d.deductions[+e.target.dataset.xi].delta = num(e.target.value);
    recompute(d); refreshScores();
  }
});
$('#reportArea').addEventListener('input', e => {
  if (!S.report || !e.target.classList.contains('rewrite-text')) return;
  const d = S.report.details[+e.target.dataset.rewriteText];
  if (d) d.rewrite_draft = e.target.value;
});
$('#reportArea').addEventListener('click', e => {
  const btn = e.target.closest('.j-grade-rewrite'); if (!btn || !S.report) return;
  gradeRewrite(+btn.dataset.qi, btn);
});
async function gradeRewrite(qi, btn) {
  const r = S.report, d = r.details[qi], text = String(d.rewrite_draft || '').trim();
  if (!text) return toast('请先填写重写稿');
  const prof = profileById(S.state.settings.active_llm);
  if (!prof) return toast('请先在「模型配置」中选择批改模型');
  if (!prof.api_key) return toast('批改模型尚未填写 API Key');
  const p = S.state.papers.find(x => x.id === r.paper_id) || curPaper();
  const q = p?.questions.find(x => x.id === d.qid);
  if (!q) return toast('当前套卷中已找不到这道题，无法重写复测');
  btn.disabled = true; btn.textContent = '正在复测…';
  try {
    const after = await gradeQuestion(p, q, prof, text);
    after.date = new Date().toISOString().slice(0, 16).replace('T', ' ');
    after.delta = num(after.score - d.score);
    after.rewrite_text = text;
    d.rewrites = d.rewrites || [];
    d.rewrites.push(after);
    d.rewrite_draft = '';
    await saveRecord(true);
    renderReport();
    toast(`重写复测完成：${d.score} → ${after.score} 分（${after.delta >= 0 ? '+' : ''}${after.delta}）`);
  } catch (err) {
    btn.disabled = false; btn.textContent = '批改重写稿';
    toast('重写复测失败：' + err.message);
  }
}
function refreshScores() {
  const r = S.report; if (!r) return;
  r.total = num(r.details.reduce((a, d) => a + d.score, 0));
  r.reviewed = true;
  const rate = r.max_total ? Math.round(r.total / r.max_total * 100) : 0;
  $('.bigscore').innerHTML = `${r.total} <small>/ ${r.max_total} 分</small>`;
  $('.bar > i').style.width = rate + '%';
  $('.score-summary .muted').textContent = `得分率 ${rate}% · 模型 ${r.model} · 已人工改判`;
  r.details.forEach((d, i) => { const el = $(`[data-qscore="${i}"]`); if (el) el.textContent = `${d.score} / ${d.max_score} 分`; });
}
function addDaysChina(baseDate, days) {
  const d = new Date(dateAtChinaNoon(baseDate).getTime() + days * 86400000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(d);
}
function createReviewTask(report) {
  if (S.state.review_tasks.some(t => t.record_id === report.id)) return;
  if ((report.answer_author || '本人') !== '本人') return;
  const today = chinaToday();
  (report.details || []).forEach(d => {
    const counts = {};
    (d.points || []).forEach(p => { if (p.verdict !== 'hit') counts[p.error_type || '其他'] = (counts[p.error_type || '其他'] || 0) + 1; });
    const errors = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 3);
    if (!errors.length) return;
    S.state.review_tasks.unshift({
      id: uid(), record_id: report.id, paper_id: report.paper_id, qid: d.qid, question_title: d.title,
      error_types: errors.map(x => x[0]), due_dates: [addDaysChina(today, 1), addDaysChina(today, 3), addDaysChina(today, 7)],
      completed_dates: [], created_at: new Date().toISOString()
    });
  });
}
async function saveRecord(silent = false) {
  if (!S.report) return;
  if (!silent) {
    const authorInput = $('.j-author'); if (authorInput) S.report.answer_author = authorInput.value.trim() || '本人';
    const beichenInput = $('.j-beichen'); if (beichenInput) S.report.beichen_score = beichenInput.value === '' ? null : num(beichenInput.value);
    const beichenNote = $('.j-beichen-note'); if (beichenNote) S.report.beichen_note = beichenNote.value.trim();
  }
  S.report.auto_saved = true;
  if (S.report.id && S.state.records.some(r => r.id === S.report.id)) {
    const old = S.state.records.find(r => r.id === S.report.id);
    Object.assign(old, S.report);
  } else { S.state.records.unshift(S.report); createReviewTask(S.report); }
  if (S.activeReviewTaskId) {
    const task = S.state.review_tasks.find(t => t.id === S.activeReviewTaskId);
    if (task) {
      const due = task.due_dates.find(d => !task.completed_dates.includes(d));
      if (due) task.completed_dates.push(due);
    }
    S.activeReviewTaskId = null;
  }
  await saveState(); renderPaperSelect(); renderReview();
  if (!silent) toast('已保存到复盘中心');
}
function download(name, text) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
  a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 3000);
}
function reportMarkdown(r) {
  const cal = r.beichen_score != null ? `　北辰得分：**${r.beichen_score}**${r.beichen_note ? '（' + r.beichen_note + '）' : ''}` : '';
  let s = `# ${r.paper_title} · 批改报告\n\n日期：${r.date}　答卷提供者：${r.answer_author || '本人'}　AI 得分：**${r.total} / ${r.max_total}**${cal}　模型：${r.model}${r.reviewed ? '（已人工改判）' : ''}\n\n`;
  r.details.forEach(d => {
    s += `## ${d.title}　${d.score} / ${d.max_score} 分\n\n| 采分点 | 判定 | 得分 | 理由 |\n|---|---|---|---|\n`;
    (d.points || []).forEach(p => { s += `| ${p.label} | ${verdictLabel(p.verdict)} | ${p.awarded}/${p.max} | ${(p.reason || '').replace(/\n/g, ' ')} |\n`; });
    if (d.overall) s += `\n**总评：**${d.overall}\n`;
    if ((d.suggestions || []).length) s += `\n**提分建议：**\n` + d.suggestions.map(x => '- ' + x).join('\n') + '\n';
    if ((d.rewrites || []).length) s += '\n**重写复测：**\n' + d.rewrites.map((rw, i) => `- 第 ${i + 1} 次：${rw.score}/${rw.max_score} 分（较原稿 ${rw.delta >= 0 ? '+' : ''}${rw.delta}）`).join('\n') + '\n';
    s += '\n---\n\n';
  });
  return s;
}
function exportReport() { if (S.report) download('批改报告-' + S.report.date.replace(/[: ]/g, '-') + '.md', reportMarkdown(S.report)); }
function backupWithoutKeys() {
  const copy = JSON.parse(JSON.stringify(S.state));
  (copy.settings?.llm_profiles || []).forEach(p => { p.api_key = ''; });
  return copy;
}
function exportPaperPack() {
  const pack = { format: 'henan-linxuan-paper-pack', version: 1, exported_at: new Date().toISOString(), papers: S.state.papers };
  download('河南遴选题库包-' + new Date().toISOString().slice(0, 10) + '.json', JSON.stringify(pack, null, 2));
}
async function importPaperPackFile(file) {
  const obj = JSON.parse(await file.text());
  if (!Array.isArray(obj.papers)) throw new Error('题库包格式不正确');
  let updated = 0, added = 0;
  obj.papers.forEach(paper => {
    if (!paper?.id || !Array.isArray(paper.questions)) throw new Error('题库包中含有无法识别的套卷');
    const i = S.state.papers.findIndex(x => x.id === paper.id);
    if (i >= 0) {
      if (!confirm(`题库中已有“${paper.title || paper.id}”，是否覆盖？`)) return;
      S.state.papers[i] = paper; updated++;
    } else { S.state.papers.push(paper); added++; }
  });
  await saveState(); renderPaperSelect(); renderWorkbench(); renderBank();
  toast(`题库包已导入：新增 ${added} 套，更新 ${updated} 套`);
}

/* ---------- 主动训练：审题 → 计时作答 → 对照 → 盲写 ---------- */
let trainingTimer = null;
const TRAINING_STRUCTURE = {
  case: '先审问法，再从材料提炼要点，按“总括＋分条”或“问题—原因—对策”组织',
  doc: '先判文种和格式要求，再按“标题/称谓/缘由—事项—要求/结尾/落款”组织',
  essay: '先确认中心论点和分论点，再按“标题—开头—本论—结尾”组织，以对策或论证为主体'
};
function allTrainingQuestions() {
  return (S.state.papers || []).flatMap(p => (p.questions || []).map(q => ({ paper: p, q, key: p.id + ':' + q.id })));
}
function renderTraining() {
  if (S.trainingSession) return renderTrainingSession();
  const items = allTrainingQuestions(), records = S.state.training || {};
  const count = st => items.filter(x => (records[x.key]?.status || 'unlearned') === st).length;
  $('#trainingStats').innerHTML = `<div class="training-hero"><div><div class="exam-kicker">ACTIVE RECALL</div><h2>先亲手写，再拿证据改</h2><p>每次按“审题—作答—对照—盲写”完成；作答前不看参考答案。</p></div><div class="training-counts"><span><b>${count('unlearned')}</b>未练</span><span><b>${count('learning')}</b>学习中</span><span><b>${count('mastered')}</b>已掌握</span><span><b>${items.length}</b>可练题</span></div></div>`;
  $('#trainingArea').innerHTML = `<div class="training-grid">${items.map(({paper,q,key}) => {
    const rec = records[key] || {}, status = rec.status || 'unlearned';
    return `<article class="training-card"><div class="row"><span class="tag">${esc(TYPE[q.type] || q.type)}</span><span class="badge ${status === 'mastered' ? '' : 'estimate'}">${status === 'mastered' ? '已掌握' : status === 'learning' ? '学习中' : '未练'}</span></div><h3>${esc(q.title || '未命名题目')}</h3><p>${esc(constText(q.prompt, 120))}</p><div class="meta">${esc(paper.title)} · ${q.word_limit ? '限 ' + q.word_limit + ' 字' : '未设字数'} · ${q.material ? '材料已录入' : '材料待补充'}</div><button class="btn primary sm" data-training-open="${esc(key)}">${rec.status === 'learning' ? '继续训练' : rec.status === 'mastered' ? '重新训练' : '开始训练'}</button></article>`;
  }).join('') || '<p class="muted">题库为空。</p>'}</div>`;
  $('#trainingArea').querySelectorAll('[data-training-open]').forEach(btn => btn.onclick = () => openTraining(btn.dataset.trainingOpen));
}
function constText(value, limit) { const s = String(value || ''); return s.length > limit ? s.slice(0, limit) + '…' : s; }
function openTraining(key, reset = false) {
  const item = allTrainingQuestions().find(x => x.key === key); if (!item) return;
  let rec = S.state.training[key] || {};
  if (reset || rec.status === 'mastered') rec = { status: 'learning', stage: 'think', draft: '', blind: '', elapsed: 0, started_at: null };
  if (!rec.stage) rec = { status: 'learning', stage: 'think', draft: '', blind: '', elapsed: 0, started_at: null, ...rec };
  S.state.training[key] = rec; S.trainingSession = { ...item, rec };
  renderTraining();
}
function stopTrainingTimer(save = false) {
  clearInterval(trainingTimer); trainingTimer = null;
  if (S.trainingSession?.rec?.started_at) {
    const rec = S.trainingSession.rec;
    rec.elapsed = num((rec.elapsed || 0) + Math.max(0, (Date.now() - rec.started_at) / 1000)); rec.started_at = null;
    if (save) saveState();
  }
}
function startTrainingTimer() {
  const rec = S.trainingSession?.rec; if (!rec) return;
  if (!rec.started_at) { rec.started_at = Date.now(); saveState(); }
  clearInterval(trainingTimer);
  trainingTimer = setInterval(() => {
    const el = $('[data-training-timer]'); if (!el || !S.trainingSession?.rec) return;
    const elapsed = (S.trainingSession.rec.elapsed || 0) + (S.trainingSession.rec.started_at ? (Date.now() - S.trainingSession.rec.started_at) / 1000 : 0);
    el.textContent = `${pad2(Math.floor(elapsed / 60))}:${pad2(Math.floor(elapsed % 60))}`;
  }, 500);
}
function renderTrainingSession() {
  const s = S.trainingSession, q = s.q, rec = s.rec;
  const stages = ['think', 'write', 'compare', 'blind', 'done'], idx = Math.max(0, stages.indexOf(rec.stage));
  const steps = ['审题', '作答', '对照', '盲写'];
  let body = '';
  if (rec.stage === 'think') body = `<div class="training-panel"><h3>第 1 步 · 先审题，不看参考答案</h3><p>这道题作答前最重要的是什么？</p><div class="training-options">${['直接套万能模板', TRAINING_STRUCTURE[q.type] || TRAINING_STRUCTURE.case, '先写满字数，结构以后再补'].map((x, i) => `<button class="btn ${i === 1 ? 'j-structure' : 'j-structure-wrong'}" data-structure-choice="${i}">${esc(x)}</button>`).join('')}</div></div>`;
  else if (rec.stage === 'write') body = `<div class="training-panel"><h3>第 2 步 · 限时作答</h3><div class="training-meta-row"><span>建议用时约 ${Math.max(10, Math.round((q.max_score || 15) * 1.1))} 分钟</span><span>计时 <b data-training-timer>${pad2(Math.floor((rec.elapsed || 0) / 60))}:${pad2(Math.floor((rec.elapsed || 0) % 60))}</b></span></div><textarea class="training-answer" placeholder="开始输入即计时；提交前不会显示参考答案。">${esc(rec.draft || '')}</textarea><div class="answer-tools"><button class="btn primary" data-training-submit-write>提交作答，显示参考要点</button><button class="btn" data-training-back>暂存并返回</button></div></div>`;
  else if (rec.stage === 'compare') body = `<div class="training-panel"><h3>第 3 步 · 对照证据</h3><div class="compare-grid"><article><b>我的作答</b><div class="compare-text">${esc(rec.draft || '')}</div></article><article><b>题目材料</b><div class="compare-text">${esc(q.material || '（材料待补充）')}</div></article><article><b>参考答案 / 高分方向</b><div class="compare-text">${esc(q.reference || '（未录入）')}</div></article></div>${q.beichen_comment ? `<div class="advice"><b>北辰点评</b><div>${esc(q.beichen_comment)}</div></div>` : ''}<div class="answer-tools"><button class="btn primary" data-training-blind>隐藏答案，进入盲写</button><button class="btn" data-training-back>返回列表</button></div></div>`;
  else if (rec.stage === 'blind') body = `<div class="training-panel"><h3>第 4 步 · 盲写复测</h3><p>此时不显示参考答案。凭刚才对照后的记忆，独立完成一版能覆盖主要失分点的答案。</p><div class="training-meta-row"><span>盲写计时 <b data-training-timer>${pad2(Math.floor((rec.elapsed || 0) / 60))}:${pad2(Math.floor((rec.elapsed || 0) % 60))}</b></span></div><div class="qprompt">${esc(q.prompt)}</div>${q.material ? `<details class="ref"><summary>查看材料</summary><div class="refbody">${esc(q.material)}</div></details>` : ''}<textarea class="training-answer" placeholder="凭记忆独立重写，不查看参考答案。">${esc(rec.blind || '')}</textarea><div class="answer-tools"><button class="btn primary" data-training-submit-blind>完成盲写检测</button><button class="btn" data-training-back>暂存并返回</button></div></div>`;
  else body = `<div class="training-panel"><h3>本轮训练完成</h3><div class="compare-grid"><article><b>初稿</b><div class="compare-text">${esc(rec.draft || '')}</div></article><article><b>盲写稿</b><div class="compare-text">${esc(rec.blind || '')}</div></article><article><b>参考要点</b><div class="compare-text">${esc(q.reference || '')}</div></article></div><div class="answer-tools"><button class="btn primary" data-training-master>标记已掌握</button><button class="btn" data-training-again>重新训练</button><button class="btn" data-training-back>返回列表</button></div></div>`;
  $('#trainingArea').innerHTML = `<div class="card-head"><button class="btn sm" data-training-list>← 训练列表</button><span class="muted">${esc(s.paper.title)} · ${esc(q.title)}</span></div><div class="training-progress">${steps.map((x, i) => `<span class="${i <= idx ? 'active' : ''}">${i + 1}. ${x}</span>`).join('')}</div><article class="training-session"><div class="qhead"><div><h2>${esc(q.title)}</h2><div class="qmeta"><span class="tag">${esc(TYPE[q.type] || q.type)}</span><span>${q.max_score} 分</span>${q.word_limit ? `<span>限 ${q.word_limit} 字</span>` : ''}</div></div></div><div class="qprompt">${esc(q.prompt)}</div>${body}</article>`;
  bindTrainingEvents();
  if (rec.stage === 'write' || rec.stage === 'blind') {
    const ta = $('.training-answer'); ta.oninput = () => { if (rec.stage === 'write') rec.draft = ta.value; else rec.blind = ta.value; startTrainingTimer(); };
    if (rec.started_at) startTrainingTimer();
  }
}
function bindTrainingEvents() {
  const s = S.trainingSession, rec = s.rec;
  $('[data-training-list]')?.addEventListener('click', leaveTraining);
  $('[data-training-back]')?.addEventListener('click', () => { stopTrainingTimer(true); leaveTraining(); });
  $$('.j-structure').forEach(b => b.onclick = () => { rec.stage = 'write'; saveState(); renderTraining(); });
  $$('.j-structure-wrong').forEach(b => b.onclick = () => { b.classList.add('wrong'); toast('这个选择仍可能让你陷入模板或漏材料，再想一想'); });
  $('[data-training-submit-write]')?.addEventListener('click', () => { rec.draft = $('.training-answer').value; if (!rec.draft.trim()) return toast('还没有作答'); stopTrainingTimer(); rec.stage = 'compare'; saveState(); renderTraining(); });
  $('[data-training-blind]')?.addEventListener('click', () => { rec.write_elapsed = rec.elapsed || 0; rec.elapsed = 0; rec.stage = 'blind'; rec.started_at = null; saveState(); renderTraining(); });
  $('[data-training-submit-blind]')?.addEventListener('click', () => { rec.blind = $('.training-answer').value; if (!rec.blind.trim()) return toast('还没有盲写'); stopTrainingTimer(); rec.stage = 'done'; rec.status = 'learning'; saveState(); renderTraining(); });
  $('[data-training-master]')?.addEventListener('click', () => { rec.status = 'mastered'; saveState(); toast('已标记掌握；可在重新训练时再次检验'); });
  $('[data-training-again]')?.addEventListener('click', () => openTraining(s.key, true));
}
function leaveTraining() { stopTrainingTimer(true); S.trainingSession = null; renderTraining(); }

/* ---------- 多用户云端与共享题库同步 ---------- */
function loadCloudSession() {
  try { S.cloud = JSON.parse(localStorage.getItem(CLOUD_SESSION_KEY) || 'null'); } catch (_) { S.cloud = null; }
  if (!S.cloud?.serverUrl) {
    const host = location.hostname;
    const localOrPublicStatic = location.protocol === 'file:' || host === 'localhost' || host === '127.0.0.1' || host.endsWith('.local') || host.endsWith('.github.io');
    S.cloud = { serverUrl: localOrPublicStatic ? '' : location.origin, token: '', user: null };
  }
}
function saveCloudSession() { try { localStorage.setItem(CLOUD_SESSION_KEY, JSON.stringify(S.cloud)); } catch (_) {} }
function cloudBase() { return String(S.cloud?.serverUrl || '').trim().replace(/\/$/, ''); }
async function cloudApi(path, opts = {}) {
  const base = cloudBase(); if (!base) throw new Error('请先填写云端服务器地址');
  const headers = { ...(opts.headers || {}) }; if (opts.body && !(opts.body instanceof FormData)) headers['Content-Type'] = 'application/json';
  if (S.cloud?.token) headers.Authorization = 'Bearer ' + S.cloud.token;
  let r; try { r = await fetch(base + path, { ...opts, headers, credentials: 'omit' }); } catch (_) { throw new Error('无法连接云端服务器'); }
  const j = await r.json().catch(() => ({})); if (!r.ok) { const e = new Error(j.error || j.detail || ('云端请求失败 ' + r.status)); e.status = r.status; e.payload = j; throw e; } return j;
}
function renderCloudStatus() {
  const url = $('#cloudServerUrl'); if (!url || !S.cloud) return;
  url.value = S.cloud.serverUrl || '';
  $('#cloudLoginState').textContent = S.cloud.user ? `已登录：${S.cloud.user.username}${S.cloud.user.role === 'admin' ? '（管理员）' : ''}` : '未登录；登录后可跨设备同步，公开题库仍供所有人使用。';
}
function stateForCloud(st) {
  const copy = JSON.parse(JSON.stringify(st || {}));
  (copy.settings?.llm_profiles || []).forEach(p => { p.api_key = ''; });
  return copy;
}
const recordStamp = x => String(x?.updated_at || x?.imported_at || x?.date || '');
function mergeIdArrays(localArr, remoteArr) {
  const map = new Map();
  [...(localArr || [])].forEach(x => { if (x?.id) map.set(x.id, x); });
  [...(remoteArr || [])].forEach(x => { if (x?.id && (!map.has(x.id) || recordStamp(x) > recordStamp(map.get(x.id)))) map.set(x.id, x); });
  return [...map.values()];
}
function mergeCloudState(remote) {
  const local = S.state, r = remote || {};
  local.records = mergeIdArrays(local.records, r.records);
  local.review_tasks = mergeIdArrays(local.review_tasks, r.review_tasks);
  local.calibration_runs = mergeIdArrays(local.calibration_runs, r.calibration_runs);
  local.issues = mergeIdArrays(local.issues, r.issues);
  local.papers = mergeIdArrays(local.papers, []);
  const paperIds = new Set(local.papers.map(p => p.id));
  (r.papers || []).forEach(p => { if (p?.id && !paperIds.has(p.id)) local.papers.push(p); });
  const drafts = { ...(r.drafts || {}) };
  Object.entries(local.drafts || {}).forEach(([k, v]) => { if (!drafts[k] || String(v.updated_at || '') >= String(drafts[k].updated_at || '')) drafts[k] = v; });
  local.drafts = drafts;
  local.training = { ...(r.training || {}), ...(local.training || {}) };
  local.data_version = Math.max(Number(local.data_version || 1), Number(r.data_version || 1));
  return local;
}
async function cloudAuthenticate(register) {
  const serverUrl = $('#cloudServerUrl').value.trim().replace(/\/$/, ''), username = $('#cloudUsername').value.trim(), password = $('#cloudPassword').value;
  if (!serverUrl) return toast('请填写云端服务器地址');
  S.cloud.serverUrl = serverUrl;
  try {
    const result = await cloudApi(register ? '/api/v1/auth/register' : '/api/v1/auth/login', { method: 'POST', body: JSON.stringify({ username, password }) });
    S.cloud.token = result.token; S.cloud.user = result.user; saveCloudSession(); $('#cloudPassword').value = ''; renderCloudStatus();
    await syncCloudData(false); toast(register ? '账号已创建，本机数据已同步到云端' : '登录并同步完成');
  } catch (e) { toast((register ? '注册失败：' : '登录失败：') + e.message); }
}
async function syncCloudData(refreshBank = false) {
  if (!S.cloud?.token) { toast('请先登录云端账号'); return false; }
  try {
    if (refreshBank) {
      const synced = await cloudApi('/api/v1/bank/refresh', { method: 'POST', body: '{}' });
      toast(synced.message || '共享题库检查完成');
    }
    const remote = await cloudApi('/api/v1/state'); if (remote.state) mergeCloudState(remote.state);
    const bank = await cloudApi('/api/v1/bank');
    const papers = mergeIdArrays(S.state.papers, bank.papers || []); S.state.papers = papers;
    S.state.issues = mergeIdArrays(S.state.issues, bank.issues || []);
    let version = remote.version || 0;
    try { await cloudApi('/api/v1/state', { method: 'PUT', body: JSON.stringify({ state: stateForCloud(S.state), version }) }); }
    catch (e) {
      if (e.status !== 409 || !e.payload?.state) throw e;
      mergeCloudState(e.payload.state); version = e.payload.version || 0;
      await cloudApi('/api/v1/state', { method: 'PUT', body: JSON.stringify({ state: stateForCloud(S.state), version }) });
    }
    await saveState(); renderAll(); return true;
  } catch (e) { toast('云端同步失败：' + e.message); return false; }
}
async function syncBeichenNow() {
  if (S.cloud?.token && cloudBase()) return syncCloudData(true);
  if (window.__STANDALONE__) { toast('公开单文件请先登录云端账号；或在账号中填写服务器地址'); return; }
  try {
    const result = await api('/api/beichen/sync-now', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    S.state = normalizeState(await api('/api/state')); renderAll(); toast(result.message || '北辰资料同步完成');
  } catch (e) { toast('北辰资料同步失败：' + e.message); }
}

/* ---------- 题库与标尺 ---------- */
function renderBank() {
  renderBeichenIssues();
  $('#paperCount').textContent = S.state.papers.length;
  $('#paperManageList').innerHTML = S.state.papers.map(p => `
    <div class="card"><div class="row"><div><b>${esc(p.title)}</b>
      <div class="meta">${p.questions.length} 题 · ${esc(p.credibility || '')} · ${esc(p.date || '')}</div></div>
      <div><button class="btn sm" data-paper-edit="${p.id}">编辑</button>
      <button class="btn sm danger" data-paper-del="${p.id}">删除</button></div></div></div>`).join('');
  const r = S.state.rubric;
  $('#rubricBox').innerHTML = `<h3>判分总则</h3><ol>${r.general_principles.map(x => `<li>${esc(x)}</li>`).join('')}</ol>
    <h3>各题型关注维度</h3>
    ${Object.entries(r.dimensions).map(([k, dims]) => `<div style="margin-bottom:12px"><b>${TYPE[k] || k}</b>
      <div class="dim-grid" style="margin-top:6px">${dims.map(d => `<div class="dim"><b>${esc(d.name)} · ${Math.round((d.max_ratio || 0) * 100)}%</b>${esc(d.desc)}</div>`).join('')}</div></div>`).join('')}`;
}
function renderBeichenIssues() {
  const issues = [...(S.state.issues || [])].sort((a, b) => String(b.published_at || '').localeCompare(String(a.published_at || '')));
  const pending = issues.filter(x => x.status !== 'imported' && (x.papers || []).length).length;
  $('#beichenSyncBox').innerHTML = `<div class="card-head"><h2>北辰模考资料中心</h2><div><span class="badge ${pending ? 'estimate' : ''}">${pending ? pending + ' 期待确认' : '已同步 ' + issues.length + ' 期'}</span> <button class="btn sm primary" id="btnSyncBeichen">立即检查北辰更新</button></div></div>
    <div class="sync-box"><div class="sync-help">每周自动化会从这里生成待确认资料。只有带完整套卷、材料和参考要点的资料才允许导入题库；链接不完整时保持待补充。</div>
    <div class="sync-list">${issues.length ? issues.slice(0, 20).map(it => {
      const imported = it.status === 'imported', hasPapers = (it.papers || []).length > 0;
      return `<div class="card"><div class="row"><div><b>${esc(it.title)}</b><div class="meta">${esc(it.published_at || '')} · ${esc(it.issue_label || '')} · ${esc(it.credibility || '')}</div><div class="muted">${esc(it.notes || '')}</div></div>
        <div>${hasPapers && !imported ? `<button class="btn sm primary" data-issue-import="${esc(it.id)}">确认导入</button>` : `<span class="badge ${imported ? '' : 'estimate'}">${imported ? '已入库' : '待补充'}</span>`}</div></div>
        <div class="issue-links">${(it.source_urls || []).map((u, i) => `<a href="${esc(u)}" target="_blank" rel="noreferrer">来源 ${i + 1}</a>`).join('')}${it.paper_url ? `<a href="${esc(it.paper_url)}" target="_blank" rel="noreferrer">试卷</a>` : ''}${it.answer_url ? `<a href="${esc(it.answer_url)}" target="_blank" rel="noreferrer">答案</a>` : ''}</div></div>`;
    }).join('') : '<p class="muted">暂无北辰资料。</p>'}</div></div>`;
  $('#beichenSyncBox').querySelectorAll('[data-issue-import]').forEach(btn => btn.onclick = () => importBeichenIssue(btn.dataset.issueImport));
  $('#btnSyncBeichen').onclick = syncBeichenNow;
}
async function importBeichenIssue(id) {
  const issue = (S.state.issues || []).find(x => x.id === id); if (!issue || !(issue.papers || []).length) return;
  for (const incoming of issue.papers) {
    const i = S.state.papers.findIndex(x => x.id === incoming.id);
    if (i >= 0) S.state.papers[i] = incoming; else S.state.papers.push(incoming);
  }
  issue.status = 'imported'; issue.imported_at = new Date().toISOString(); issue.paper_ids = issue.papers.map(x => x.id);
  await saveState(); renderPaperSelect(); renderWorkbench(); renderBank(); toast('北辰资料已导入题库');
}
function openPaperEditor(id) {
  const p = id ? S.state.papers.find(x => x.id === id) : {
    id: uid(), title: '', source: '自建', credibility: '自建（未校准）', date: new Date().toISOString().slice(0, 10), note: '', questions: []
  };
  const editor = $('#paperEditor'); editor.classList.remove('hidden');
  editor.innerHTML = `
    <div class="card-head"><h2>${id ? '编辑套卷' : '新建套卷'}</h2>
      <div><button class="btn primary" id="btnSavePaper">保存套卷</button>
      <button class="btn ghost" id="btnCloseEditor">关闭</button></div></div>
    <div class="field"><label>套卷名称</label><input id="peTitle" value="${esc(p.title)}"></div>
    <div class="model-grid">
      <div class="field"><label>来源</label><input id="peSource" value="${esc(p.source || '')}"></div>
      <div class="field"><label>可信度</label><input id="peCred" value="${esc(p.credibility || '')}"></div>
      <div class="field"><label>日期</label><input id="peDate" value="${esc(p.date || '')}"></div>
    </div>
    <div class="field"><label>备注</label><input id="peNote" value="${esc(p.note || '')}"></div>
    <div class="card-head"><h3>题目列表</h3><button class="btn sm" id="btnAddQ">+ 添加题目</button></div>
    <div id="peQuestions"></div>`;
  const renderQs = () => {
    $('#peQuestions').innerHTML = p.questions.map((q, qi) => `
      <div class="card" data-qi="${qi}" style="margin-bottom:14px">
        <div class="row"><b>第 ${qi + 1} 题</b><button class="btn sm danger" data-delq="${qi}">删除此题</button></div>
        <div class="model-grid">
          <div class="field"><label>题型</label><select class="eq-type">
            ${Object.entries(TYPE).map(([k, v]) => `<option value="${k}" ${q.type === k ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
          <div class="field"><label>标题</label><input class="eq-title" value="${esc(q.title || '')}"></div>
          <div class="field"><label>满分</label><input class="eq-max" type="number" step="0.5" value="${num(q.max_score)}"></div>
          <div class="field"><label>字数上限</label><input class="eq-limit" type="number" value="${q.word_limit || ''}"></div>
          <div class="field"><label>字数下限</label><input class="eq-min" type="number" value="${q.word_min || ''}"></div>
          <div class="field"><label>作答身份</label><input class="eq-identity" value="${esc(q.identity || '')}"></div>
        </div>
        <div class="field"><label><input type="checkbox" class="eq-ignore" ${q.ignore_format ? 'checked' : ''}> 不考虑格式（公文题适用）</label></div>
        <div class="field"><label>题干与要求</label><textarea class="eq-prompt">${esc(q.prompt || '')}</textarea></div>
        <div class="field"><label>题目原始材料</label><textarea class="eq-material" placeholder="粘贴案例材料、给定资料或命题背景；这是评价材料提炼的依据">${esc(q.material || '')}</textarea>
          <div class="answer-tools"><button class="btn sm" type="button" data-material-file="${qi}">导入材料 Word / PDF / TXT</button><input type="file" hidden data-material-input="${qi}" accept=".docx,.pdf,.txt,.md"></div></div>
        <div class="model-grid">
          <div class="field"><label>材料来源说明</label><input class="eq-material-source" value="${esc(q.material_source || '')}"></div>
          <div class="field"><label>原始来源链接</label><input class="eq-source-url" value="${esc(q.source_url || '')}"></div>
        </div>
        <div class="field"><label>参考答案 / 材料要点</label><textarea class="eq-ref">${esc(q.reference || '')}</textarea></div>
        <div class="field"><label>北辰点评口径</label><textarea class="eq-comment">${esc(q.beichen_comment || '')}</textarea></div>
        <div class="row" style="margin-bottom:6px"><b>采分点</b><button class="btn sm" data-addpt="${qi}">+ 采分点</button></div>
        <div id="pts-${qi}">${(q.points || []).map((pt, pi) => `
          <div class="point-row" data-qi="${qi}" data-pi="${pi}">
            <input class="ep-label" placeholder="采分点名称" value="${esc(pt.label || '')}">
            <input class="ep-kw" placeholder="核分关键词（|分隔）" value="${esc(pt.keywords || '')}">
            <input class="ep-score" type="number" step="0.5" value="${num(pt.score)}">
            <button class="btn sm danger" data-delpt="${qi}:${pi}">×</button>
          </div>`).join('')}</div>
      </div>`).join('');
  };
  renderQs();
  $('#btnAddQ').onclick = () => { collectQs(); p.questions.push({ id: uid(), type: 'case', title: '', prompt: '', material: '', material_source: '', source_url: '', max_score: 15, points: [] }); renderQs(); };
  $('#peQuestions').onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    collectQs();
    if (b.dataset.materialFile !== undefined) { $(`[data-material-input="${b.dataset.materialFile}"]`).click(); return; }
    if (b.dataset.delq !== undefined) p.questions.splice(+b.dataset.delq, 1);
    if (b.dataset.addpt !== undefined) p.questions[+b.dataset.addpt].points.push({ id: uid(), label: '', keywords: '', score: 2, hint: '' });
    if (b.dataset.delpt) { const [qi, pi] = b.dataset.delpt.split(':').map(Number); p.questions[qi].points.splice(pi, 1); }
    renderQs();
  };
  $('#peQuestions').addEventListener('change', async e => {
    const input = e.target.closest('[data-material-input]'); if (!input || !input.files[0]) return;
    collectQs();
    const qi = +input.dataset.materialInput, q = p.questions[qi], fd = new FormData(); fd.append('file', input.files[0]);
    try {
      const r = await api('/api/parse', { method: 'POST', body: fd });
      if (r.kind !== 'text') throw new Error('材料仅支持 Word、PDF 或文本文件');
      q.material = (q.material ? q.material.trimEnd() + '\n\n' : '') + r.text.trim();
      q.material_source = q.material_source || ('导入自文件：' + r.filename);
      renderQs(); toast('材料已导入：' + r.filename);
    } catch (err) { toast('材料导入失败：' + err.message); }
  });
  function collectQs() {
    $$('#peQuestions .card[data-qi]').forEach(card => {
      const q = p.questions[+card.dataset.qi]; if (!q) return;
      q.type = $('.eq-type', card).value; q.title = $('.eq-title', card).value;
      q.max_score = num($('.eq-max', card).value); q.word_limit = $('.eq-limit', card).value ? +$('.eq-limit', card).value : null;
      q.word_min = $('.eq-min', card).value ? +$('.eq-min', card).value : null;
      q.identity = $('.eq-identity', card).value; q.ignore_format = $('.eq-ignore', card).checked;
      q.prompt = $('.eq-prompt', card).value; q.material = $('.eq-material', card).value;
      q.material_source = $('.eq-material-source', card).value; q.source_url = $('.eq-source-url', card).value;
      q.reference = $('.eq-ref', card).value; q.beichen_comment = $('.eq-comment', card).value;
      q.points = $$('.point-row', card).map(row => {
        const pt = q.points[+row.dataset.pi] || { id: uid() };
        const label = $('.ep-label', row).value, kw = $('.ep-kw', row).value;
        return { ...pt, label, keywords: kw, hint: kw, score: num($('.ep-score', row).value) };
      });
    });
  }
  $('#btnCloseEditor').onclick = () => editor.classList.add('hidden');
  $('#btnSavePaper').onclick = () => {
    collectQs();
    const bad = p.questions.find(q => Math.abs((q.points || []).reduce((a, x) => a + num(x.score), 0) - num(q.max_score)) > 0.001);
    if (bad) return toast(`“${bad.title || '未命名题目'}”采分点合计 ${(bad.points || []).reduce((a, x) => a + num(x.score), 0)} 分，与满分 ${num(bad.max_score)} 不一致`);
    p.title = $('#peTitle').value.trim() || '未命名套卷';
    p.source = $('#peSource').value; p.credibility = $('#peCred').value; p.date = $('#peDate').value; p.note = $('#peNote').value;
    if (!id && !S.state.papers.some(x => x.id === p.id)) S.state.papers.push(p);
    saveState().then(() => { renderPaperSelect(); renderWorkbench(); renderBank(); editor.classList.add('hidden'); toast('套卷已保存'); });
  };
  editor.scrollIntoView({ behavior: 'smooth' });
}

/* ---------- 模型配置 ---------- */
function renderModels() {
  const st = S.state.settings;
  renderCloudStatus();
  const opts = st.llm_profiles.map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join('');
  $('#activeLlm').innerHTML = opts; $('#activeOcr').innerHTML = '<option value="">（未启用）</option>' + opts;
  $('#activeLlm').value = st.active_llm; $('#activeOcr').value = st.active_ocr || '';
  $('#imageMaxPx').value = st.image_max_px || 1600;
  $('#modelList').innerHTML = st.llm_profiles.map(m => `
    <div class="card model-card" data-mid="${m.id}">
      <div class="row"><b>${esc(m.name)}</b>
        <div><button class="btn sm" data-test="${m.id}">测试连接</button>
        <button class="btn sm danger" data-mdel="${m.id}">删除</button></div></div>
      <div class="model-grid">
        <div class="field"><label>显示名称</label><input class="m-name" value="${esc(m.name)}"></div>
        <div class="field"><label>Base URL（OpenAI 兼容，到 /v1）</label><input class="m-url" value="${esc(m.base_url)}"></div>
        <div class="field"><label>模型名</label><input class="m-model" value="${esc(m.model)}"></div>
        <div class="field"><label>API Key（仅存本机）</label><input class="m-key" type="password" autocomplete="off" placeholder="sk-..." value="${esc(m.api_key || '')}"></div>
        <div class="field"><label>温度</label><input class="m-temp" type="number" step="0.1" min="0" max="2" value="${m.temperature ?? 0.2}"></div>
        <div class="field"><label>支持视觉（可用于拍照识别）</label><select class="m-vis">
          <option value="false" ${!m.vision ? 'selected' : ''}>否</option><option value="true" ${m.vision ? 'selected' : ''}>是</option></select></div>
      </div>
    </div>`).join('');
}
$('#activeLlm').onchange = e => { S.state.settings.active_llm = e.target.value; saveState(); };
$('#activeOcr').onchange = e => { S.state.settings.active_ocr = e.target.value; saveState(); };
$('#imageMaxPx').onchange = e => { S.state.settings.image_max_px = Math.max(1000, Math.min(3200, Number(e.target.value) || 1600)); e.target.value = S.state.settings.image_max_px; saveState(); toast('图片压缩上限已保存'); };
$('#cloudServerUrl').onchange = e => { S.cloud.serverUrl = e.target.value.trim().replace(/\/$/, ''); saveCloudSession(); };
$('#btnCloudLogin').onclick = () => cloudAuthenticate(false);
$('#btnCloudRegister').onclick = () => cloudAuthenticate(true);
$('#btnCloudSync').onclick = () => syncCloudData(false);
$('#btnCloudLogout').onclick = () => { S.cloud.token = ''; S.cloud.user = null; saveCloudSession(); renderCloudStatus(); toast('已退出云端账号'); };
$('#btnAddModel').onclick = () => {
  S.state.settings.llm_profiles.push({ id: uid(), name: '新模型', base_url: 'https://api.deepseek.com/v1', model: 'deepseek-chat', api_key: '', vision: false, temperature: 0.2, max_tokens: 4000 });
  saveState().then(renderModels);
};
$('#modelList').addEventListener('change', e => {
  const card = e.target.closest('.model-card'); if (!card) return;
  const m = profileById(card.dataset.mid); if (!m) return;
  m.name = $('.m-name', card).value; m.base_url = $('.m-url', card).value; m.model = $('.m-model', card).value;
  m.api_key = $('.m-key', card).value; m.temperature = +$('.m-temp', card).value; m.vision = $('.m-vis', card).value === 'true';
  saveState().then(renderModels);
});
$('#modelList').addEventListener('click', async e => {
  const b = e.target.closest('button'); if (!b) return;
  const id = b.dataset.test || b.dataset.mdel;
  if (b.dataset.mdel) {
    if (!confirm('确认删除该模型配置？')) return;
    S.state.settings.llm_profiles = S.state.settings.llm_profiles.filter(x => x.id !== id);
    if (S.state.settings.active_llm === id) S.state.settings.active_llm = S.state.settings.llm_profiles[0]?.id || '';
    if (S.state.settings.active_ocr === id) S.state.settings.active_ocr = '';
    saveState().then(renderModels); return;
  }
  const m = profileById(id); if (!m) return;
  b.disabled = true; b.textContent = '测试中…';
  try {
    const r = await api('/api/llm', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ base_url: m.base_url, api_key: m.api_key, model: m.model, temperature: 0, max_tokens: 20,
        messages: [{ role: 'user', content: '回复“ok”' }] }) });
    toast('连接成功：' + (r.data.choices?.[0]?.message?.content || 'ok').slice(0, 40));
  } catch (err) { toast('连接失败：' + err.message); }
  b.disabled = false; b.textContent = '测试连接';
});

/* ---------- 复盘中心 ---------- */
function renderCalibrationBox() {
  const runs = S.state.calibration_runs || [], last = runs[0];
  $('#calibrationBox').innerHTML = `<div class="calibration-panel"><div><b>北辰校准引擎</b><div class="muted">只用已录入的北辰真实得分学习。样本不足时不改标尺；建议需要人工确认后才会进入评分规则。</div>${last ? `<div class="calibration-last">最近一次：${esc(last.date)} · ${last.n} 份样本 · 偏差 ${last.bias > 0 ? '+' : ''}${last.bias} 分 · 平均绝对偏差 ${last.mae} 分</div><ul>${(last.recommendations || []).map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}</div><button class="btn primary sm" id="btnRunCalibration">生成校准报告</button></div>`;
  $('#btnRunCalibration').onclick = runCalibrationReport;
}
async function runCalibrationReport() {
  const rows = (S.state.records || []).filter(r => r.beichen_score != null && Number.isFinite(Number(r.max_total)) && Number(r.max_total) > 0);
  if (!rows.length) return toast('请先录入至少一份北辰真实得分');
  const residuals = rows.map(r => num(r.total) - num(r.beichen_score));
  const normalized = rows.map((r, i) => residuals[i] * 100 / Math.max(1, Number(r.max_total)));
  const bias = num(normalized.reduce((a, x) => a + x, 0) / normalized.length);
  const mae = num(normalized.reduce((a, x) => a + Math.abs(x), 0) / normalized.length);
  const errorCounts = {};
  rows.forEach(r => (r.details || []).forEach(d => (d.points || []).forEach(p => { if (p.error_type) errorCounts[p.error_type] = (errorCounts[p.error_type] || 0) + 1; })));
  const topErrors = Object.entries(errorCounts).sort((a, b) => b[1] - a[1]).slice(0, 5).map(x => x[0]);
  const recommendations = [];
  if (rows.length < 3) recommendations.push(`当前只有 ${rows.length} 份带真实分的样本，继续积累；样本不足 3 份时只观察，不调整采分点。`);
  else {
    if (bias > 2) recommendations.push(`AI 整体偏高 ${Math.abs(bias)} 分/百分制。下一轮优先收紧表达笼统、对策空泛和部分命中的给分。`);
    else if (bias < -2) recommendations.push(`AI 整体偏低 ${Math.abs(bias)} 分/百分制。下一轮检查是否把语义命中误判为未命中，或重复扣分。`);
    if (mae > 4) recommendations.push('平均绝对偏差超过 4 分，说明不同题目的波动较大，应先逐卷、逐题检查材料和采分点，再统一调严宽。');
    if (mae <= 3 && Math.abs(bias) <= 2) recommendations.push('当前误差进入较稳定区间，保留现有标尺，继续按相同流程积累样本。');
    if (topErrors[0]) recommendations.push(`优先优化高频错因“${topErrors[0]}”的判定标准，并用历史样本做回归复测。`);
  }
  const run = { id: uid(), date: new Date().toISOString().slice(0, 16).replace('T', ' '), n: rows.length, bias, mae, top_errors: topErrors, recommendations, applied: false };
  S.state.calibration_runs.unshift(run); S.state.calibration_runs = S.state.calibration_runs.slice(0, 30);
  await saveState(); renderCalibrationBox(); toast('校准报告已生成；评分标尺尚未自动修改');
}
function renderReview() {
  const f = $('#reviewPaperFilter').value;
  const a = $('#reviewAuthorFilter').value;
  const recs = S.state.records.filter(r => (!f || r.paper_id === f) && (!a || (r.answer_author || '本人') === a));
  const calibrated = recs.filter(r => r.beichen_score != null && r.beichen_score !== '');
  const diffs = calibrated.map(r => num(r.total) - num(r.beichen_score));
  const mae = diffs.length ? num(diffs.reduce((a, x) => a + Math.abs(x), 0) / diffs.length) : null;
  const bias = diffs.length ? num(diffs.reduce((a, x) => a + x, 0) / diffs.length) : null;
  $('#reviewStats').innerHTML = `共 ${recs.length} 次批改记录` + (diffs.length ? ` · 北辰校准 ${diffs.length} 次 · 平均绝对偏差 <b>${mae}</b> 分 · AI 平均${bias >= 0 ? '高' : '低'} <b>${Math.abs(bias)}</b> 分` : ' · 尚未录入北辰真实得分');
  renderCalibrationBox();
  renderReviewQueue();
  $('#recordList').innerHTML = recs.length ? recs.map(r => `
    <div class="card ${S.selectedRecord === r.id ? 'sel' : ''}" data-rec="${r.id}">
      <div class="row"><div><b>${esc(r.paper_title)}</b>
        <div class="meta">${esc(r.answer_author || '本人')} · ${esc(r.date)} · ${esc(r.model)}${r.reviewed ? ' · 已改判' : ''}${r.beichen_score != null ? ` · 北辰 ${r.beichen_score} 分` : ''}</div></div>
        <div style="font-size:18px;font-weight:700;color:var(--primary)">${r.total}<span class="muted" style="font-size:12px">/${r.max_total}</span></div></div>
    </div>`).join('') : '<p class="muted">还没有批改记录。在「批改工作台」保存一次批改后即可复盘。</p>';
  renderTrend(recs); renderWeak(recs);
  if (S.selectedRecord) renderRecordDetail(S.selectedRecord); else $('#recordDetail').classList.add('hidden');
}
function renderReviewQueue() {
  const today = chinaToday();
  const tasks = [...(S.state.review_tasks || [])].sort((a, b) => {
    const next = t => t.due_dates.find(d => !t.completed_dates.includes(d)) || '9999-12-31';
    return next(a).localeCompare(next(b));
  });
  const active = tasks.filter(t => t.completed_dates.length < t.due_dates.length);
  $('#reviewQueue').innerHTML = active.length ? active.slice(0, 8).map(t => {
    const due = t.due_dates.find(d => !t.completed_dates.includes(d));
    const status = due < today ? `已逾期 ${Math.ceil((dateAtChinaNoon(today) - dateAtChinaNoon(due)) / 86400000)} 天` : due === today ? '今天到期' : `${due} 到期`;
    return `<div class="review-task ${due <= today ? 'due' : ''}"><div><b>${esc(t.question_title)}</b><div class="meta">重点回炉：${esc((t.error_types || []).join('、'))}</div><div class="muted">第 ${t.completed_dates.length + 1}/3 次 · ${status}</div></div><button class="btn sm ${due <= today ? 'primary' : ''}" data-review-task="${t.id}">进入原题重练</button></div>`;
  }).join('') : '<p class="muted">暂无待回炉任务。保存本人批改后，会安排第 1、3、7 天复测。</p>';
  $('#reviewQueue').querySelectorAll('[data-review-task]').forEach(btn => btn.onclick = () => startReviewTask(btn.dataset.reviewTask));
}
function startReviewTask(id) {
  const task = S.state.review_tasks.find(t => t.id === id); if (!task) return;
  const paper = S.state.papers.find(p => p.id === task.paper_id); if (!paper) return toast('对应套卷已删除，无法进入原题');
  S.activeReviewTaskId = id; S.currentPaperId = null;
  $('#paperSelect').value = task.paper_id; renderWorkbench();
  S.answers[task.qid] = '';
  const ta = $(`#questionList textarea[data-qid="${task.qid}"]`); if (ta) { ta.value = ''; updateWC(task.qid); }
  $$('.tab').forEach(x => x.classList.remove('active')); $$('.panel').forEach(x => x.classList.remove('active'));
  $('[data-tab="grade"]').classList.add('active'); $('#tab-grade').classList.add('active');
  const card = $(`#questionList .qcard[data-qid="${task.qid}"]`); card?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  toast(`回炉任务：先不看旧评语，重新作答。重点补：${(task.error_types || []).join('、')}`);
}
function renderTrend(recs) {
  const arr = [...recs].reverse().filter(r => r.max_total > 0);
  if (arr.length < 2) { $('#trendBox').innerHTML = '<p class="muted">至少保存 2 次同一维度的批改后显示得分走势。</p>'; return; }
  const W = 460, H = 170, pad = 34;
  const vals = arr.map(r => Math.round(r.total / r.max_total * 100));
  const min = Math.max(0, Math.min(...vals) - 10), max = Math.min(100, Math.max(...vals) + 10);
  const y = v => H - pad - (v - min) / Math.max(1, max - min) * (H - 2 * pad);
  const x = i => pad + i * (W - 2 * pad) / Math.max(1, arr.length - 1);
  const pts = arr.map((r, i) => `${x(i)},${y(vals[i])}`).join(' ');
  $('#trendBox').innerHTML = `<svg viewBox="0 0 ${W} ${H}" style="width:100%">
    <line x1="${pad}" y1="${y(max)}" x2="${W - pad}" y2="${y(max)}" stroke="#e5e7eb"/>
    <line x1="${pad}" y1="${y(min)}" x2="${W - pad}" y2="${y(min)}" stroke="#e5e7eb"/>
    <polyline fill="none" stroke="#1e4b8f" stroke-width="2.5" points="${pts}"/>
    ${arr.map((r, i) => `<circle cx="${x(i)}" cy="${y(vals[i])}" r="4" fill="#1e4b8f"/>
      <text x="${x(i)}" y="${y(vals[i]) - 9}" text-anchor="middle" font-size="11" fill="#1f2937">${vals[i]}%</text>
      <text x="${x(i)}" y="${H - 8}" text-anchor="middle" font-size="10" fill="#6b7280">${esc(r.date.slice(5, 16))}</text>`).join('')}
  </svg>`;
}
function renderWeak(recs) {
  const map = {};
  recs.forEach(r => (r.details || []).forEach(d => (d.points || []).forEach(p => {
    if (p.verdict !== 'hit') { const k = p.label || '未命名采分点'; map[k] = (map[k] || 0) + 1; }
  })));
  const top = Object.entries(map).sort((a, b) => b[1] - a[1]).slice(0, 10);
  $('#weakBox').innerHTML = top.length ? top.map(([k, v]) => `<div class="weak-item"><span>${esc(k)}</span><b>失分 ${v} 次</b></div>`).join('') : '<p class="muted">暂无失分点统计。</p>';
}
function renderRecordDetail(id) {
  const r = S.state.records.find(x => x.id === id); if (!r) return;
  const d = $('#recordDetail'); d.classList.remove('hidden');
  d.innerHTML = `<div class="card-head"><h2>答卷详情 · ${esc(r.paper_title)}（${esc(r.answer_author || '本人')}，${esc(r.date)}，${r.total}/${r.max_total} 分）</h2>
    <div><button class="btn sm" id="btnRecExport">导出报告</button><button class="btn sm danger" id="btnRecDel">删除记录</button></div></div>
    <div class="calibration-row"><label>北辰真实得分 <input id="recBeichen" class="score-in" type="number" step="0.1" min="0" max="${r.max_total}" value="${r.beichen_score ?? ''}" placeholder="待录入"></label><label>北辰来源 / 备注 <input id="recBeichenNote" value="${esc(r.beichen_note || '')}" placeholder="模考届次、卷名或老师评分说明"></label><button class="btn sm primary" id="btnSaveRecCal">保存校准分</button></div>
    ${(r.details || []).map(q => `<div class="qreport"><div class="qr-head"><span>${esc(q.title)}</span><span>${q.score} / ${q.max_score} 分</span></div>
      <div class="qr-body"><table><thead><tr><th>采分点</th><th>判定</th><th>得分</th><th>理由</th></tr></thead><tbody>
      ${(q.points || []).map(p => `<tr><td>${esc(p.label)}</td><td><span class="verdict v-${p.verdict}">${verdictLabel(p.verdict)}</span></td>
        <td>${p.awarded}/${p.max}</td><td>${esc(p.reason || '')}${p.evidence ? `<div class="evidence">原句：${esc(p.evidence)}</div>` : ''}</td></tr>`).join('')}
      </tbody></table>
      <details class="ref" style="margin-top:10px"><summary>查看本次作答原文与题目快照</summary><div class="refbody">${q.question_snapshot?.material ? '<b>题目原始材料：</b>' + esc(q.question_snapshot.material) + '\n\n' : '<b>题目原始材料：</b>（保存时未录入）\n\n'}<b>本次作答原文：</b>${esc(q.answer || (r.answers || {})[q.qid] || '（未记录）')}</div></details>
      ${rewriteHistoryHtml(q)}</div></div>`).join('')}`;
  $('#btnRecExport').onclick = () => download('批改报告-' + r.date.replace(/[: ]/g, '-') + '.md', reportMarkdown(r));
  $('#btnSaveRecCal').onclick = () => {
    r.beichen_score = $('#recBeichen').value === '' ? null : num($('#recBeichen').value);
    r.beichen_note = $('#recBeichenNote').value.trim();
    saveState().then(() => { renderReview(); toast('北辰校准分已保存'); });
  };
  $('#btnRecDel').onclick = () => {
    if (!confirm('确认删除这条批改记录？')) return;
    S.state.records = S.state.records.filter(x => x.id !== id); S.selectedRecord = null;
    saveState().then(renderReview);
  };
}

/* ---------- 全局事件 ---------- */
$$('.tab').forEach(t => t.onclick = () => {
  $$('.tab').forEach(x => x.classList.remove('active'));
  $$('.panel').forEach(x => x.classList.remove('active'));
  t.classList.add('active'); $('#tab-' + t.dataset.tab).classList.add('active');
});
$('#paperSelect').onchange = () => { S.report = null; $('#reportArea').classList.add('hidden'); renderWorkbench(); };
$('#reviewPaperFilter').onchange = renderReview;
$('#reviewAuthorFilter').onchange = renderReview;
$('#btnGradeAll').onclick = gradeAll;
$('#answerAuthor').addEventListener('input', scheduleDraftSave);
$('#questionList').addEventListener('input', e => {
  if (e.target.classList.contains('answer')) { S.answers[e.target.dataset.qid] = e.target.value; updateWC(e.target.dataset.qid); scheduleDraftSave(); }
});
$('#questionList').addEventListener('click', e => {
  const b = e.target.closest('button[data-act]'); if (!b) return;
  const qid = b.dataset.qid;
  if (b.dataset.act === 'clear') { $(`textarea[data-qid="${qid}"]`).value = ''; S.answers[qid] = ''; updateWC(qid); scheduleDraftSave(); }
  else $(`input[data-file="${b.dataset.act === 'upload-text' ? 'text' : 'image'}"][data-qid="${qid}"]`).click();
});
$('#questionList').addEventListener('change', e => { if (e.target.dataset.file) handleFile(e.target); });
$('#btnNewPaper').onclick = () => openPaperEditor(null);
$('#btnExportPack').onclick = exportPaperPack;
$('#btnImportPack').onclick = () => $('#fileImportPack').click();
$('#fileImportPack').onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  try { await importPaperPackFile(f); } catch (err) { toast('题库包导入失败：' + err.message); }
  e.target.value = '';
};
$('#paperManageList').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.paperEdit) openPaperEditor(b.dataset.paperEdit);
  if (b.dataset.paperDel && confirm('确认删除该套卷？')) {
    S.state.papers = S.state.papers.filter(p => p.id !== b.dataset.paperDel);
    delete S.state.drafts[b.dataset.paperDel];
    saveState().then(() => { renderPaperSelect(); renderWorkbench(); renderBank(); });
  }
});
$('#recordList').addEventListener('click', e => {
  const card = e.target.closest('[data-rec]'); if (!card) return;
  S.selectedRecord = card.dataset.rec; renderReview();
  $('#recordDetail').scrollIntoView({ behavior: 'smooth' });
});
$('#btnGuide').onclick = () => $('#guideModal').classList.remove('hidden');
$('#btnCloseGuide').onclick = () => $('#guideModal').classList.add('hidden');
$('#guideModal').onclick = e => { if (e.target.id === 'guideModal') e.target.classList.add('hidden'); };
$('#btnExportAll').onclick = () => download('遴选批改台备份-' + new Date().toISOString().slice(0, 10) + '.json', JSON.stringify(backupWithoutKeys(), null, 2));
$('#btnImportAll').onclick = () => $('#fileImportAll').click();
$('#fileImportAll').onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  try {
    const obj = JSON.parse(await f.text());
    if (!obj.papers || !obj.rubric || !obj.settings) throw new Error('备份文件格式不正确');
    S.state = normalizeState(obj); await saveState(); renderAll(); toast('备份已恢复');
  } catch (err) { toast('恢复失败：' + err.message); }
  e.target.value = '';
};
(async function init() {
  try {
    initTheme();
    loadCloudSession();
    S.state = normalizeState(await api('/api/state'));
    const rolled = rollExamPlanIfNeeded();
    if (rolled) await saveState();
    $('#srvStatus').textContent = '本地服务正常';
    renderAll();
  } catch (e) {
    $('#srvStatus').textContent = '服务未连接'; $('#srvStatus').classList.add('err');
    toast('无法连接本地服务：' + e.message);
  }
})();
