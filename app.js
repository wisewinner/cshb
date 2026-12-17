// CSHB — 화면
import * as C from "./core.js";
import { SheetStore, DemoStore } from "./sheets.js";
import { askClaude, testKey, MODELS, DEFAULT_MODEL } from "./claude.js";
import { makePlatform, DEMO } from "./platform.js";

const VERSION = "1.0.0";
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const today = () => C.nowSeoul().date;

let P, store, S;
const st = {
  month: null, filter: null, loggedOut: false, busy: false, loaded: false,
  data: { entries: [], categories: C.DEFAULT_CATEGORIES.map((c) => ({ ...c })), learned: [] },
};

// ---------- 상태 줄 ----------
let statusTimer;
function status(msg, kind = "", ms) {
  const el = $("#status");
  clearTimeout(statusTimer);
  el.textContent = msg || "";
  el.className = kind;
  if (msg && kind !== "busy") statusTimer = setTimeout(() => { el.textContent = ""; el.className = ""; }, ms || (kind === "err" || kind === "warn" ? 9000 : 5000));
}
function handleErr(e) {
  if (e && e.needLogin) { st.loggedOut = true; showLoginBanner(); status(e.message, "warn"); return; }
  console.error(e);
  status((e && e.message) || String(e), "err");
}

// ---------- 불러오기 ----------
async function refresh() {
  if (!store || st.loggedOut) return;
  try {
    if (!st.loaded) status("가계부 시트를 여는 중…", "busy");
    st.data = await store.load();
    if (!st.loaded) status("");
    st.loaded = true;
    st.loggedOut = false;
    $("#banner").hidden = true;
    render();
  } catch (e) { handleErr(e); render(); }
}

function showLoginBanner() {
  const b = $("#banner");
  b.hidden = false;
  P.googleStatus().then((g) => {
    if (P.kind === "web" && !g.hasClient) {
      b.innerHTML = `구글 연결 준비가 아직 안 됐어요. ⚙ 설정에 구글 클라이언트 ID를 넣어 주세요.<br><button id="bnSet">설정 열기</button>`;
      $("#bnSet").onclick = openSettings;
    } else {
      b.innerHTML = `구글에 연결하면 내 구글 드라이브에 "CSHB 가계부" 시트를 만들어 PC와 폰이 같이 써요.<br><button id="bnLogin">구글로 로그인</button>`;
      $("#bnLogin").onclick = doLogin;
    }
  });
}
async function doLogin() {
  try {
    status("브라우저에서 구글 로그인을 마쳐 주세요…", "busy");
    await P.login();
    st.loggedOut = false;
    status("구글에 연결했어요.", "ok");
    await refresh();
  } catch (e) { handleErr(e); }
}

// ---------- 그리기 ----------
function render() {
  const t = today();
  if (!st.month) st.month = t.slice(0, 7);
  const [y, m] = st.month.split("-").map(Number);
  $("#monthLabel").textContent = `${y}년 ${m}월`;
  $("#nextMonth").disabled = st.month >= t.slice(0, 7);

  const sum = C.summarize(st.data.entries, st.month);
  let html = `<section class="card sum">
    <div><span>수입</span><b class="inc">${C.won(sum.income)}</b></div>
    <div><span>지출</span><b class="exp">${C.won(sum.expense)}</b></div>
    <div><span>남은 돈</span><b class="${sum.balance < 0 ? "neg" : ""}">${C.won(sum.balance)}</b></div>
  </section>`;

  html += `<section class="card"><div class="shead"><h3>분류별 지출</h3><button class="chip" id="addCat">＋ 분류 추가</button></div>`;
  if (!sum.byCat.length) html += `<div class="hint">이번 달 지출이 아직 없어요.</div>`;
  const max = Math.max(1, ...sum.byCat.map((c) => c.amount));
  for (const c of sum.byCat) {
    html += `<button class="bar${st.filter === c.name ? " on" : ""}" data-cat="${esc(c.name)}">
      <span class="bn">${esc(c.name)}</span>
      <span class="bt"><span class="bf" style="width:${Math.max(2, (c.amount / max) * 100)}%"></span></span>
      <span class="ba">${C.won(c.amount)}</span><span class="bp">${c.pct}%</span></button>`;
  }
  html += `</section>`;

  let list = sum.list;
  if (st.filter) list = list.filter((e) => (e.category || "미분류") === st.filter);
  html += `<section><div class="shead"><h3>${st.filter ? esc(st.filter) + " 내역" : "내역"}</h3>${st.filter ? `<button class="chip" id="clearFilter">전체 보기 ✕</button>` : ""}</div>`;
  if (!list.length) {
    html += `<div class="empty">${st.loggedOut ? "" : st.loaded || DEMO ? "이번 달 내역이 없어요.<br>아래에 \"점심 12000원\"처럼 적어 보세요." : ""}</div>`;
  }
  let lastDay = "";
  for (const e of list) {
    if (e.date !== lastDay) {
      if (lastDay) html += `</div>`;
      const rel = C.relLabel(e.date, t);
      const dayTotal = list.filter((x) => x.date === e.date && x.type === C.EXPENSE).reduce((a, x) => a + x.amount, 0);
      html += `<div class="day"><h4>${C.dlabel(e.date)}${rel ? ` <span class="rel">${rel}</span>` : ""}<span class="dt">${dayTotal ? "-" + C.won(dayTotal) : ""}</span></h4>`;
      lastDay = e.date;
    }
    const inc = e.type === C.INCOME;
    html += `<div class="row" data-id="${esc(e.id)}">
      <span class="cat${e.category ? "" : " none"}">${esc(e.category || "미분류")}</span>
      <span class="memo">${esc(e.memo || e.category || "")}</span>
      <span class="amt ${inc ? "inc" : ""}">${inc ? "+" : "-"}${C.won(e.amount)}</span></div>`;
  }
  if (lastDay) html += `</div>`;
  html += `</section>`;
  $("#main").innerHTML = html;

  $("#addCat").onclick = () => addCategoryDialog();
  if ($("#clearFilter")) $("#clearFilter").onclick = () => { st.filter = null; render(); };
  $("#main").querySelectorAll(".bar").forEach((b) => (b.onclick = () => { st.filter = st.filter === b.dataset.cat ? null : b.dataset.cat; render(); }));
  $("#main").querySelectorAll(".row").forEach((r) => {
    const e = st.data.entries.find((x) => x.id === r.dataset.id);
    if (e) r.onclick = () => openEditor(e);
  });
}

function moveMonth(n) {
  const next = C.addMonths(st.month, n);
  if (next > today().slice(0, 7)) return;
  st.month = next;
  st.filter = null;
  render();
}

// ---------- 대화상자 ----------
function confirmBox(msg, yes = "확인") {
  return new Promise((resolve) => {
    const dlg = $("#dlg");
    dlg.innerHTML = `<form class="dl" method="dialog"><p>${esc(msg)}</p><div class="acts"><span class="sp"></span>
      <button value="no" class="btn plain">아니요</button><button value="yes" class="btn danger">${esc(yes)}</button></div></form>`;
    dlg.onclose = () => { dlg.onclose = null; resolve(dlg.returnValue === "yes"); };
    dlg.returnValue = "";
    dlg.showModal();
  });
}

function catOptions(sel) {
  return st.data.categories.map((c) => `<option value="${esc(c.name)}" ${c.name === sel ? "selected" : ""}>${esc(c.name)} (${c.type})</option>`).join("")
    + `<option value="__new">＋ 새 분류…</option>`;
}

// 분류를 모를 때 물어본다 → { category, type, word } 또는 null(취소)
function askCategory(entry) {
  return new Promise((resolve) => {
    const dlg = $("#dlg");
    const cats = [...st.data.categories].sort((a, b) => (a.type === entry.type ? 0 : 1) - (b.type === entry.type ? 0 : 1));
    dlg.innerHTML = `<form class="dl"><h2>어느 분류인가요?</h2>
      <div class="note big">${C.dlabel(entry.date)} · ${esc(entry.memo || "(내용 없음)")} · ${C.won(entry.amount)}</div>
      <div class="chips">${cats.map((c) => `<button type="button" class="pick${c.type !== entry.type ? " other" : ""}" data-cat="${esc(c.name)}">${esc(c.name)}</button>`).join("")}</div>
      <label>새 분류로 넣기</label>
      <div class="row"><input type="text" name="newCat" placeholder="예: 경조사" maxlength="20">
        <select name="newType" style="flex:none;width:90px"><option ${entry.type === C.EXPENSE ? "selected" : ""}>${C.EXPENSE}</option><option ${entry.type === C.INCOME ? "selected" : ""}>${C.INCOME}</option></select>
        <button type="submit" class="btn" style="flex:none;margin:0">추가</button></div>
      <label class="check"><input type="checkbox" name="remember" ${entry.memo ? "checked" : ""}> 다음부터 이 말이 나오면 같은 분류로</label>
      <input type="text" name="word" value="${esc(entry.memo || "")}" placeholder="기억할 말 (예: 다이소)" maxlength="30">
      <div class="acts"><span class="sp"></span><button type="button" class="btn plain" id="cCancel">이 줄은 넣지 않기</button></div>
    </form>`;
    const f = $("form", dlg);
    let done = false;
    const finish = (v) => { if (done) return; done = true; dlg.onclose = null; dlg.close(); resolve(v); };
    const word = () => (f.remember.checked ? f.word.value.trim() : "");
    f.querySelectorAll(".pick").forEach((b) => (b.onclick = () => {
      const c = st.data.categories.find((x) => x.name === b.dataset.cat);
      finish({ category: c.name, type: c.type, isNew: false, word: word() });
    }));
    f.onsubmit = (ev) => {
      ev.preventDefault();
      const name = f.newCat.value.trim();
      if (!name) return f.newCat.focus();
      const exist = st.data.categories.find((x) => x.name === name);
      finish({ category: name, type: exist ? exist.type : f.newType.value, isNew: !exist, word: word() });
    };
    $("#cCancel", f).onclick = () => finish(null);
    dlg.onclose = () => finish(null);
    dlg.showModal();
  });
}

async function addCategoryDialog(typeHint = C.EXPENSE) {
  const dlg = $("#dlg");
  dlg.innerHTML = `<form class="dl"><h2>분류 추가</h2>
    <label>이름</label><input type="text" name="name" placeholder="예: 경조사, 교육, 용돈" maxlength="20" required>
    <label>구분</label><select name="type"><option ${typeHint === C.EXPENSE ? "selected" : ""}>${C.EXPENSE}</option><option ${typeHint === C.INCOME ? "selected" : ""}>${C.INCOME}</option></select>
    <div class="note">지금 분류: ${esc(st.data.categories.map((c) => c.name).join(", "))}</div>
    <div class="acts"><span class="sp"></span><button type="button" class="btn plain" id="aCancel">취소</button><button type="submit" class="btn">추가</button></div></form>`;
  const f = $("form", dlg);
  $("#aCancel", f).onclick = () => dlg.close();
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    const name = f.name.value.trim();
    if (!name) return;
    dlg.close();
    if (st.data.categories.some((c) => c.name === name)) return status(`"${name}" 분류는 이미 있어요.`, "warn");
    await act(async () => { await store.addCategory(name, f.type.value); }, `"${name}" 분류를 추가했어요.`);
  };
  dlg.showModal();
  f.name.focus();
}

function openEditor(e) {
  const isNew = !e;
  const cur = e || { date: today(), type: C.EXPENSE, category: st.data.categories[0] && st.data.categories[0].name, amount: "", memo: "" };
  const dlg = $("#dlg");
  dlg.innerHTML = `<form class="dl"><h2>${isNew ? "새 내역" : "내역 고치기"}</h2>
    <div class="row"><div><label>날짜</label><input type="date" name="date" value="${esc(cur.date)}" required></div>
      <div><label>구분</label><select name="type"><option ${cur.type === C.EXPENSE ? "selected" : ""}>${C.EXPENSE}</option><option ${cur.type === C.INCOME ? "selected" : ""}>${C.INCOME}</option></select></div></div>
    <label>분류</label><select name="category">${!cur.category ? `<option value="" selected>미분류</option>` : ""}${catOptions(cur.category)}</select>
    <div id="newCatBox" hidden><label>새 분류 이름</label><input type="text" name="newCat" maxlength="20" placeholder="예: 경조사"></div>
    <label>금액 (원)</label><input type="text" name="amount" inputmode="numeric" value="${cur.amount === "" ? "" : esc(cur.amount)}" placeholder="12000 또는 1만2천" required>
    <label>내용</label><input type="text" name="memo" value="${esc(cur.memo || "")}" maxlength="100">
    <label class="check" id="learnBox" hidden><input type="checkbox" name="learn" checked> <span id="learnText"></span></label>
    ${!isNew && e.raw ? `<div class="note">적은 글: ${esc(e.raw)}</div>` : ""}
    <div class="acts">${isNew ? "" : `<button type="button" class="btn danger" id="eDel">삭제</button>`}<span class="sp"></span>
      <button type="button" class="btn plain" id="eCancel">취소</button><button type="submit" class="btn">저장</button></div></form>`;
  const f = $("form", dlg);
  const syncLearn = () => {
    $("#newCatBox", f).hidden = f.category.value !== "__new";
    const changed = !isNew && f.category.value !== (cur.category || "");
    const memo = f.memo.value.trim();
    $("#learnBox", f).hidden = !(changed && memo);
    $("#learnText", f).textContent = `다음부터 "${memo}"는 이 분류로`;
  };
  f.category.onchange = syncLearn;
  f.memo.oninput = syncLearn;
  syncLearn();
  $("#eCancel", f).onclick = () => dlg.close();
  if ($("#eDel", f)) $("#eDel", f).onclick = async () => {
    dlg.close();
    const ok = await confirmBox(`${C.dlabel(e.date)} ${e.memo || e.category || ""} ${C.won(e.amount)} 내역을 지울까요? 시트에서도 지워져요.`, "지우기");
    if (ok) await act(() => store.remove(e), "지웠어요.");
  };
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    const amount = C.moneyNumber(f.amount.value);
    if (!(amount > 0)) { f.amount.focus(); return status("금액을 숫자로 적어 주세요.", "warn"); }
    let category = f.category.value, type = f.type.value;
    if (category === "__new") {
      category = f.newCat.value.trim();
      if (!category) return f.newCat.focus();
    }
    const next = { date: f.date.value, type, category: category || null, amount, memo: f.memo.value.trim(), raw: cur.raw || "" };
    const learnWord = !$("#learnBox", f).hidden && f.learn.checked ? next.memo : "";
    dlg.close();
    await act(async () => {
      if (category && !st.data.categories.some((c) => c.name === category)) await store.addCategory(category, type);
      if (isNew) await store.add(next); else await store.update(e, next);
      if (learnWord && category) await store.learn(learnWord, category, st.data.learned);
    }, isNew ? "넣었어요." : "고쳤어요.");
    st.month = next.date.slice(0, 7);
  };
  dlg.showModal();
}

async function act(fn, okMsg) {
  try {
    status("저장하는 중…", "busy");
    await fn();
    await refresh();
    status(okMsg, "ok");
  } catch (e) { handleErr(e); }
}

// ---------- 한 줄 넣기 ----------
async function submit(text) {
  text = String(text || "").trim();
  if (!text || st.busy) return;
  if (st.loggedOut) { showLoginBanner(); return status("먼저 구글에 연결해 주세요.", "warn"); }
  st.busy = true;
  const input = $("#input");
  const lines = C.splitLines(text).slice(0, 30);
  const leftover = [];
  const added = [];
  try {
    for (const line of lines) {
      const ctx = { today: today(), categories: st.data.categories, learned: st.data.learned };
      const p = C.parseLine(line, ctx);
      let entries, fast = true;
      if (p.ok) entries = [p.entry];
      else if (p.reason === "empty") continue;
      else if (S.apiKey) {
        status("Claude가 읽는 중…", "busy");
        const res = await askClaude({ apiKey: S.apiKey, model: S.model, text: line, today: ctx.today, categories: ctx.categories });
        entries = C.cleanClaudeEntries(res, { today: ctx.today, categories: ctx.categories, raw: line });
        fast = false;
        if (!entries.length) {
          leftover.push(line);
          status(res.reply || "금액을 찾지 못했어요. 예: 점심 12000원", "warn");
          continue;
        }
        // Claude가 분류를 못 정했으면 배운 말·기본 말로 한 번 더 찾아본다
        for (const e of entries) if (!e.category) e.category = C.guessCategory(e.memo, ctx.categories, ctx.learned);
      } else {
        leftover.push(line);
        status(p.reason === "many_amounts"
          ? "금액이 여러 개예요. 한 줄에 하나씩 적어 주세요. (⚙에 Claude 키를 넣으면 한 줄에 여러 건도 알아들어요)"
          : "금액을 찾지 못했어요. 예: 점심 12000원 / 어제 택시 15,000", "warn");
        continue;
      }
      for (const e of entries) {
        if (!e.category) {
          const ans = await askCategory(e);
          if (!ans) { leftover.push(line); continue; }
          if (ans.isNew) { await store.addCategory(ans.category, ans.type); st.data.categories.push({ name: ans.category, type: ans.type }); }
          if (ans.word) {
            await store.learn(ans.word, ans.category, st.data.learned);
            st.data.learned.push({ word: ans.word, category: ans.category, row: 0 });
          }
          e.category = ans.category;
          if (!/(수입|입금|받|들어|\+)/.test(line)) e.type = ans.type;
        }
        status("저장하는 중…", "busy");
        await store.add(e);
        added.push({ e, fast });
      }
    }
  } catch (e) {
    handleErr(e);
  } finally {
    st.busy = false;
  }
  input.value = [...new Set(leftover)].join("\n");
  autoGrow();
  if (added.length) {
    const last = added[added.length - 1].e;
    st.month = last.date.slice(0, 7);
    st.filter = null;
    await refresh();
    const one = (a) => `${a.fast ? "⚡ " : ""}${C.dlabel(a.e.date)} ${a.e.category} ${a.e.type === C.INCOME ? "+" : "-"}${C.won(a.e.amount)}${a.e.memo ? " (" + a.e.memo + ")" : ""}`;
    status(added.length === 1 ? "✓ " + one(added[0]) : `✓ ${added.length}건 넣었어요.`, "ok");
  }
}

function autoGrow() {
  const el = $("#input");
  el.style.height = "auto";
  el.style.height = Math.min(el.scrollHeight, 120) + "px";
}

// ---------- 설정 ----------
let installPrompt = null;
async function openSettings() {
  const g = await P.googleStatus().catch(() => ({}));
  const dlg = $("#dlg");
  const isWeb = P.kind === "web";
  const link = store && store.link();
  dlg.innerHTML = `<form class="dl" method="dialog"><h2>설정</h2>
    <label>구글 스프레드시트</label>
    <div>${g.loggedIn ? "연결됨 ✓" : "연결 안 됨"}</div>
    ${link ? `<div class="acts" style="margin-top:6px"><button type="button" class="btn plain" id="sOpen">시트 열기</button></div>
      <div class="note">시트에서 직접 고쳐도 돼요. 탭 이름(내역·분류·단어)과 첫 줄 제목은 그대로 두세요.</div>` : ""}
    ${isWeb ? `<label>구글 클라이언트 ID (웹 애플리케이션)</label><input type="text" name="webClientId" value="${esc(S.webClientId || "")}" placeholder="config.js에 넣었으면 비워 두세요">
      <div class="note">구글 클라우드에 등록할 리디렉션 URI: ${esc(g.redirectUri || "")}</div>` : ""}
    ${P.kind === "pc" && !g.hasClient ? `<div class="note">구글 열쇠 파일(client_secret_….json)을 아직 못 찾았어요. 설치 방법 1단계를 봐 주세요.</div>` : ""}
    <div class="acts" style="margin-top:6px">
      ${g.loggedIn ? `<button type="button" class="btn plain" id="sLogout">연결 끊기</button>` : `<button type="button" class="btn" id="sLogin">구글 연결</button>`}
      ${isWeb ? `<button type="button" class="btn plain" id="sInstall" hidden>홈 화면에 추가</button>` : ""}
    </div>
    <hr><label>Claude API 키 (금액이 여러 개거나 애매한 줄만 Claude가 읽어요)</label>
    <div class="row"><input type="password" name="apiKey" value="${esc(S.apiKey || "")}" placeholder="sk-ant-…"><button type="button" class="btn plain" id="sTest" style="flex:none;margin:0">확인</button></div>
    <div class="note" id="sKeyNote">키는 이 ${P.kind === "pc" ? "PC" : "기기"}에만 저장돼요. "점심 12000원" 같은 줄(⚡)은 키 없이 돼요.</div>
    <label>Claude 모델</label><select name="model">${Object.entries(MODELS).map(([k, v]) => `<option value="${k}" ${S.model === k ? "selected" : ""}>${v.label}</option>`).join("")}</select>
    <div class="acts"><span class="note">CSHB ${VERSION}${DEMO ? " · 시험 모드" : ""}</span><span class="sp"></span>
      <button type="button" class="btn plain" id="sClose">닫기</button><button type="submit" class="btn">저장</button></div>
  </form>`;
  const f = $("form", dlg);
  const collect = () => {
    S.apiKey = f.apiKey.value.trim();
    S.model = f.model.value;
    if (f.webClientId) S.webClientId = f.webClientId.value.trim();
  };
  $("#sClose", f).onclick = () => dlg.close();
  if ($("#sOpen", f)) $("#sOpen", f).onclick = () => P.openUrl(link);
  $("#sTest", f).onclick = async () => {
    $("#sKeyNote", f).textContent = "확인하는 중…";
    const err = await testKey(f.apiKey.value.trim(), f.model.value);
    $("#sKeyNote", f).textContent = err || "키가 맞아요 ✓";
  };
  if ($("#sLogin", f)) $("#sLogin", f).onclick = async () => { collect(); await P.save(); dlg.close(); doLogin(); };
  if ($("#sLogout", f)) $("#sLogout", f).onclick = async () => {
    await P.logout(); dlg.close();
    st.data.entries = []; st.loaded = false; st.loggedOut = true; render(); showLoginBanner();
  };
  if ($("#sInstall", f) && installPrompt) {
    $("#sInstall", f).hidden = false;
    $("#sInstall", f).onclick = () => { installPrompt.prompt(); installPrompt = null; };
  }
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    collect();
    await P.save();
    dlg.close();
    status("설정을 저장했어요.", "ok");
  };
  dlg.showModal();
}

// ---------- 시작 ----------
async function boot() {
  P = await makePlatform();
  await P.init();
  S = P.settings;
  if (!MODELS[S.model]) S.model = DEFAULT_MODEL;
  document.body.classList.add("p-" + (P.kind === "demo" ? "web" : P.kind));
  P.beforeRedirect = () => {
    const t = $("#input").value.trim();
    if (t) sessionStorage.setItem("cshb.pending", JSON.stringify({ t, at: Date.now() }));
  };
  store = DEMO ? new DemoStore(today()) : new SheetStore((force) => P.token(force), S, () => P.save());

  $("#prevMonth").onclick = () => moveMonth(-1);
  $("#nextMonth").onclick = () => moveMonth(1);
  $("#btnNew").onclick = () => openEditor(null);
  $("#btnRefresh").onclick = () => { status("새로 불러오는 중…", "busy"); refresh().then(() => { if (!st.loggedOut) status(""); }); };
  $("#btnSettings").onclick = openSettings;
  $("#bar").onsubmit = (e) => { e.preventDefault(); submit($("#input").value); };
  const input = $("#input");
  input.addEventListener("input", autoGrow);
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit(input.value); }
  });
  $("#btnPaste").onclick = async () => {
    try {
      const txt = (await navigator.clipboard.readText()).trim();
      if (!txt) return status("복사한 글이 없어요.", "warn");
      input.value = txt.slice(0, 1000); autoGrow(); submit(input.value);
    } catch { status("붙여넣기를 허락해 주세요. 입력칸을 길게 눌러 붙여넣어도 돼요.", "warn"); }
  };
  window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installPrompt = e; });

  render();
  if (P.kind === "web") {
    const g = await P.googleStatus();
    if (!g.loggedIn || !g.hasClient) { st.loggedOut = true; showLoginBanner(); }
  } else if (P.kind === "pc") {
    const g = await P.googleStatus();
    if (!g.loggedIn) { st.loggedOut = true; showLoginBanner(); }
  }
  if (!st.loggedOut) await refresh(); else render();

  // 구글 로그인 때문에 잠깐 넘어갔다 오기 전에 적던 글 / 다른 앱에서 공유한 글
  const params = new URLSearchParams(location.search);
  const shared = [params.get("title"), params.get("text")].filter(Boolean).join(" ").trim();
  const pending = JSON.parse(sessionStorage.getItem("cshb.pending") || "null");
  sessionStorage.removeItem("cshb.pending");
  if (shared) {
    history.replaceState(null, "", location.pathname);
    input.value = shared.slice(0, 1000); autoGrow();
  } else if (pending && Date.now() - pending.at < 3 * 60000) {
    input.value = pending.t; autoGrow();
  }

  setInterval(refresh, 5 * 60000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
  if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(() => {});
  input.focus();
}

boot().catch((e) => { console.error(e); status("시작하지 못했어요: " + e.message, "err", 30000); });
