// PC(파이썬 창)와 폰(웹앱)의 차이를 여기서만 다룬다: 설정 저장, 구글 토큰.
import { NeedLogin, SCOPES } from "./sheets.js";
import { WEB_CLIENT_ID } from "./config.js";

const params = new URLSearchParams(location.search);
export const DEMO = params.get("demo") === "1";

// ---------- PC: pywebview가 window.pywebview.api를 넣어 준다 ----------
function waitPywebview(ms) {
  return new Promise((resolve) => {
    if (window.pywebview && window.pywebview.api) return resolve(true);
    const local = ["127.0.0.1", "localhost"].includes(location.hostname);
    if (!local) return resolve(false);
    const t = setTimeout(() => resolve(false), ms);
    window.addEventListener("pywebviewready", () => { clearTimeout(t); resolve(true); }, { once: true });
  });
}

class PcPlatform {
  constructor() { this.kind = "pc"; this.api = window.pywebview.api; }
  async init() {
    this.settings = (await this.api.get_settings()) || {};
  }
  save() { return this.api.save_settings(this.settings); }
  async token(force) {
    const r = await this.api.google_token(!!force);
    if (r && r.token) return r.token;
    throw new NeedLogin();
  }
  async login() {
    const r = await this.api.google_login();
    if (r && r.error) throw new Error(r.error);
    return true;
  }
  async logout() { await this.api.google_logout(); }
  async googleStatus() { return this.api.google_status(); }
  openUrl(url) { return this.api.open_url(url); }
}

// ---------- 폰(웹): 설정은 이 브라우저에, 구글은 직접 로그인 ----------
const LS = "cshb.settings";
const TOK = "cshb.google";

function redirectUri() {
  // 구글 클라우드에 등록한 '승인된 리디렉션 URI'와 똑같아야 한다 (예: https://아이디.github.io/cshb/)
  return location.origin + location.pathname.replace(/index\.html$/, "");
}

class WebPlatform {
  constructor() { this.kind = "web"; }
  async init() {
    try { this.settings = JSON.parse(localStorage.getItem(LS) || "{}"); } catch { this.settings = {}; }
    this.consumeRedirect();
  }
  save() { localStorage.setItem(LS, JSON.stringify(this.settings)); }
  clientId() { return (this.settings.webClientId || WEB_CLIENT_ID || "").trim(); }

  // 구글에서 돌아온 주소(#access_token=…)를 읽어 저장
  consumeRedirect() {
    if (!location.hash.includes("access_token") && !location.hash.includes("error=")) return;
    const h = new URLSearchParams(location.hash.slice(1));
    const state = h.get("state") || "";
    const expected = sessionStorage.getItem("cshb.state");
    history.replaceState(null, "", location.pathname + location.search);
    if (!expected || state !== expected) return; // 이 앱이 보낸 요청이 아니면 버린다
    sessionStorage.removeItem("cshb.state");
    if (h.get("access_token")) {
      const exp = Date.now() + (Number(h.get("expires_in")) || 3600) * 1000 - 60000;
      localStorage.setItem(TOK, JSON.stringify({ token: h.get("access_token"), exp }));
      localStorage.setItem("cshb.loggedIn", "1");
    } else {
      this.loginError = h.get("error");
      if (h.get("error") !== "interaction_required" && h.get("error") !== "login_required") localStorage.removeItem("cshb.loggedIn");
    }
  }
  // 구글 로그인 화면으로 간다 (조용히 하면 화면이 잠깐 넘어갔다 돌아온다)
  goGoogle(silent) {
    const cid = this.clientId();
    if (!cid) throw new Error("구글 클라이언트 ID가 없어요. config.js 또는 설정에 넣어 주세요.");
    const state = Math.random().toString(36).slice(2) + Date.now().toString(36);
    sessionStorage.setItem("cshb.state", state);
    const q = new URLSearchParams({
      client_id: cid, redirect_uri: redirectUri(), response_type: "token",
      scope: SCOPES.join(" "), include_granted_scopes: "true", state,
    });
    if (silent) q.set("prompt", "none");
    location.assign("https://accounts.google.com/o/oauth2/v2/auth?" + q);
    return new Promise(() => {}); // 페이지가 넘어가므로 끝나지 않는다
  }
  async token(force) {
    let t = null;
    try { t = JSON.parse(localStorage.getItem(TOK) || "null"); } catch {}
    if (t && t.exp > Date.now() && !force) return t.token;
    // 전에 로그인했고, 방금 조용한 로그인이 실패한 게 아니면 조용히 다시 받는다
    if (localStorage.getItem("cshb.loggedIn") === "1" && !this.loginError && this.clientId()) {
      if (this.beforeRedirect) this.beforeRedirect();
      return this.goGoogle(true);
    }
    throw new NeedLogin();
  }
  async login() { return this.goGoogle(false); }
  async logout() {
    localStorage.removeItem(TOK);
    localStorage.removeItem("cshb.loggedIn");
  }
  async googleStatus() {
    return { hasClient: !!this.clientId(), loggedIn: localStorage.getItem("cshb.loggedIn") === "1", redirectUri: redirectUri() };
  }
  openUrl(url) { window.open(url, "_blank", "noopener"); }
}

class DemoPlatform extends WebPlatform {
  constructor() { super(); this.kind = "demo"; }
  async init() { this.settings = {}; }
  save() {}
  async token() { return "demo"; }
  async googleStatus() { return { hasClient: true, loggedIn: true, redirectUri: "(시험 모드)" }; }
}

export async function makePlatform() {
  if (DEMO) return new DemoPlatform();
  if (await waitPywebview(4000)) return new PcPlatform();
  return new WebPlatform();
}
