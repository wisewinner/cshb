// 구글 스프레드시트 저장소 (REST를 브라우저에서 바로 부른다)
// 권한은 drive.file 하나: 이 앱이 만든 파일만 읽고 쓸 수 있다. 다른 구글 드라이브 파일은 못 본다.
import { DEFAULT_CATEGORIES, INCOME, EXPENSE, sheetDate, sheetAmount, newId, nowSeoul, norm } from "./core.js";

export const SCOPES = ["https://www.googleapis.com/auth/drive.file"];
const SHEETS = "https://sheets.googleapis.com/v4/spreadsheets";
const DRIVE = "https://www.googleapis.com/drive/v3/files";
const APP_KEY = "cshb";
const TITLE = "CSHB 가계부";

// 탭과 열
const T_ENTRY = "내역", T_CAT = "분류", T_WORD = "단어";
const SID = { [T_ENTRY]: 1, [T_CAT]: 2, [T_WORD]: 3 };
const ENTRY_HEAD = ["날짜", "구분", "분류", "금액", "내용", "원문", "적은 시각", "ID"];
const CAT_HEAD = ["분류", "구분"];
const WORD_HEAD = ["단어", "분류"];

export class NeedLogin extends Error {
  constructor() { super("구글에 로그인해 주세요."); this.needLogin = true; }
}

const rng = (tab, a1) => encodeURIComponent(`'${tab}'!${a1}`);
// 글자 칸은 앞에 '를 붙여 글자로 그대로 저장한다 (=, +, - 로 시작해도 계산식이 되지 않게)
const txt = (s) => (s ? "'" + String(s) : "");

export function entryToRow(e) {
  return [e.date, e.type, txt(e.category || ""), e.amount, txt(e.memo), txt(e.raw), txt(e.createdAt), txt(e.id)];
}
export function rowToEntry(r, rowNum) {
  const date = sheetDate(r[0]);
  const amount = sheetAmount(r[3]);
  if (!date || !(amount >= 0)) return null;
  const type = String(r[1] || "").trim() === INCOME ? INCOME : EXPENSE;
  const id = String(r[7] ?? "").trim();
  return {
    id: id || `row${rowNum}`, hasId: !!id, row: rowNum, date, type, amount,
    category: String(r[2] ?? "").trim() || null, memo: String(r[4] ?? ""), raw: String(r[5] ?? ""),
    createdAt: String(r[6] ?? ""), cells: r,
  };
}

export class SheetStore {
  // getToken(force) → 접근 토큰. settings.sheetId에 시트 ID를 기억한다. saveSettings()로 저장.
  constructor(getToken, settings, saveSettings) {
    this.getToken = getToken;
    this.settings = settings;
    this.saveSettings = saveSettings;
    this.id = null;
  }

  async req(method, url, body, retry = true) {
    const token = await this.getToken(false);
    const res = await fetch(url, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 401 && retry) {
      await this.getToken(true);
      return this.req(method, url, body, false);
    }
    if (res.status === 401) throw new NeedLogin();
    if (res.status === 204) return null;
    const data = await res.json().catch(() => ({}));
    if (res.status === 403 && /insufficient|scope/i.test(JSON.stringify(data))) {
      const e = new Error("구글 권한이 모자라요. 설정에서 구글을 다시 연결해 주세요.");
      e.needLogin = true;
      throw e;
    }
    if (res.status === 403 && /has not been used|disabled/i.test(JSON.stringify(data))) {
      throw new Error("구글 클라우드에서 Google Sheets API와 Google Drive API를 '사용'으로 켜 주세요. (설치 방법 1단계)");
    }
    if (!res.ok) {
      const e = new Error(`구글 오류(${res.status}): ${(data.error && data.error.message) || res.statusText}`.slice(0, 180));
      e.status = res.status;
      throw e;
    }
    return data;
  }

  // ---------- 시트 찾기 / 만들기 ----------
  async ensure() {
    if (this.id) return this.id;
    const saved = this.settings.sheetId;
    if (saved) {
      try {
        await this.req("GET", `${SHEETS}/${saved}?fields=spreadsheetId`);
        this.id = saved;
        return saved;
      } catch (e) {
        if (e.needLogin || !(e.status === 404 || e.status === 403)) throw e;
      }
    }
    // 이 앱이 전에 만든 시트 (PC에서 만들었으면 폰에서도 찾는다)
    const q = encodeURIComponent(`appProperties has { key='${APP_KEY}' and value='ledger' } and trashed=false`);
    const found = await this.req("GET", `${DRIVE}?q=${q}&orderBy=createdTime&fields=files(id,name)&pageSize=10`);
    let id = found.files && found.files[0] && found.files[0].id;
    if (!id) id = await this.create();
    this.id = id;
    if (this.settings.sheetId !== id) {
      this.settings.sheetId = id;
      await this.saveSettings();
    }
    return id;
  }

  async create() {
    const sheet = (title, head, cols) => ({
      properties: { sheetId: SID[title], title, gridProperties: { frozenRowCount: 1, columnCount: cols } },
      data: [{ startRow: 0, startColumn: 0, rowData: [{ values: head.map((h) => ({ userEnteredValue: { stringValue: h }, userEnteredFormat: { textFormat: { bold: true } } })) }] }],
    });
    const ss = await this.req("POST", SHEETS, {
      properties: { title: TITLE, locale: "ko_KR", timeZone: "Asia/Seoul" },
      sheets: [sheet(T_ENTRY, ENTRY_HEAD, 8), sheet(T_CAT, CAT_HEAD, 2), sheet(T_WORD, WORD_HEAD, 2)],
    });
    const id = ss.spreadsheetId;
    // 날짜·금액 칸 모양
    await this.req("POST", `${SHEETS}/${id}:batchUpdate`, {
      requests: [
        { repeatCell: { range: { sheetId: SID[T_ENTRY], startRowIndex: 1, startColumnIndex: 0, endColumnIndex: 1 },
          cell: { userEnteredFormat: { numberFormat: { type: "DATE", pattern: "yyyy-mm-dd" } } }, fields: "userEnteredFormat.numberFormat" } },
        { repeatCell: { range: { sheetId: SID[T_ENTRY], startRowIndex: 1, startColumnIndex: 3, endColumnIndex: 4 },
          cell: { userEnteredFormat: { numberFormat: { type: "NUMBER", pattern: "#,##0" } } }, fields: "userEnteredFormat.numberFormat" } },
      ],
    });
    await this.req("POST", `${SHEETS}/${id}/values/${rng(T_CAT, "A:B")}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, {
      values: DEFAULT_CATEGORIES.map((c) => [c.name, c.type]),
    });
    // 다음에 PC든 폰이든 이 시트를 찾을 수 있게 표시
    await this.req("PATCH", `${DRIVE}/${id}?fields=id`, { appProperties: { [APP_KEY]: "ledger" } });
    return id;
  }

  link() {
    return this.id ? `https://docs.google.com/spreadsheets/d/${this.id}/edit` : "";
  }

  // ---------- 읽기 ----------
  async load() {
    const id = await this.ensure();
    const q = [rng(T_ENTRY, "A2:H"), rng(T_CAT, "A2:B"), rng(T_WORD, "A2:B")].map((r) => "ranges=" + r).join("&");
    const data = await this.req("GET", `${SHEETS}/${id}/values:batchGet?${q}&valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER`);
    const [er, cr, wr] = (data.valueRanges || []).map((v) => v.values || []);
    const entries = [];
    (er || []).forEach((r, i) => { const e = rowToEntry(r, i + 2); if (e) entries.push(e); });
    const categories = [];
    for (const r of cr || []) {
      const name = String(r[0] ?? "").trim();
      if (name && !categories.some((c) => c.name === name)) categories.push({ name, type: String(r[1] ?? "").trim() === INCOME ? INCOME : EXPENSE });
    }
    const learned = [];
    (wr || []).forEach((r, i) => {
      const word = String(r[0] ?? "").trim(), category = String(r[1] ?? "").trim();
      if (word && category) learned.push({ word, category, row: i + 2 });
    });
    return { entries, categories, learned };
  }

  // ---------- 내역 ----------
  async add(e) {
    const id = await this.ensure();
    const full = { ...e, id: newId(), createdAt: nowSeoul().stamp };
    await this.req("POST", `${SHEETS}/${id}/values/${rng(T_ENTRY, "A:H")}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`, {
      values: [entryToRow(full)],
    });
    return full;
  }

  // 지금 시트에서 그 내역이 몇째 줄인지 다시 찾는다 (다른 기기나 시트에서 줄이 바뀌었을 수 있어서)
  async locate(e) {
    const id = await this.ensure();
    const data = await this.req("GET", `${SHEETS}/${id}/values/${rng(T_ENTRY, "A2:H")}?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER`);
    const rows = data.values || [];
    if (e.hasId) {
      const i = rows.findIndex((r) => String(r[7] ?? "").trim() === e.id);
      if (i >= 0) return i + 2;
    } else {
      const r = rows[e.row - 2];
      if (r && JSON.stringify(r) === JSON.stringify(e.cells)) return e.row;
    }
    throw new Error("시트에서 그 내역을 찾지 못했어요. 새로고침한 뒤 다시 해 주세요.");
  }

  async update(e, next) {
    const id = await this.ensure();
    const row = await this.locate(e);
    const full = { ...e, ...next, id: e.hasId ? e.id : newId(), createdAt: e.createdAt || nowSeoul().stamp };
    await this.req("PUT", `${SHEETS}/${id}/values/${rng(T_ENTRY, `A${row}:H${row}`)}?valueInputOption=USER_ENTERED`, {
      values: [entryToRow(full)],
    });
    return full;
  }

  async remove(e) {
    const id = await this.ensure();
    const row = await this.locate(e);
    await this.req("POST", `${SHEETS}/${id}:batchUpdate`, {
      requests: [{ deleteDimension: { range: { sheetId: SID[T_ENTRY], dimension: "ROWS", startIndex: row - 1, endIndex: row } } }],
    });
  }

  // ---------- 분류와 배운 말 ----------
  async addCategory(name, type) {
    const id = await this.ensure();
    await this.req("POST", `${SHEETS}/${id}/values/${rng(T_CAT, "A:B")}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, {
      values: [[name, type]],
    });
  }

  async learn(word, category, learned) {
    const id = await this.ensure();
    const old = learned.find((l) => norm(l.word) === norm(word));
    if (old) {
      await this.req("PUT", `${SHEETS}/${id}/values/${rng(T_WORD, `A${old.row}:B${old.row}`)}?valueInputOption=RAW`, { values: [[word, category]] });
    } else {
      await this.req("POST", `${SHEETS}/${id}/values/${rng(T_WORD, "A:B")}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, {
        values: [[word, category]],
      });
    }
  }
}

// 화면 시험용 가짜 저장소 (?demo=1). 구글에 아무것도 보내지 않는다.
export class DemoStore {
  constructor(today) {
    const d = (n) => {
      const dt = new Date(Date.parse(today + "T00:00:00Z") - n * 86400000);
      return dt.toISOString().slice(0, 10);
    };
    let k = 0;
    const mk = (date, type, category, amount, memo) => ({ id: "d" + ++k, hasId: true, date, type, category, amount, memo, raw: memo, createdAt: date + " 12:00:0" + k });
    this.data = {
      entries: [
        mk(d(0), EXPENSE, "식비", 12000, "점심"), mk(d(0), EXPENSE, "카페", 4500, "스타벅스"), mk(d(1), EXPENSE, "교통", 15000, "택시"),
        mk(d(2), EXPENSE, "생활", 32000, "다이소"), mk(d(3), INCOME, "수입", 2500000, "월급"), mk(d(5), EXPENSE, "쇼핑", 59000, "옷"),
      ],
      categories: DEFAULT_CATEGORIES.map((c) => ({ ...c })),
      learned: [],
    };
  }
  async ensure() { return "demo"; }
  link() { return ""; }
  async load() { return JSON.parse(JSON.stringify(this.data)); }
  async add(e) { const full = { ...e, id: newId(), hasId: true, createdAt: nowSeoul().stamp }; this.data.entries.push(full); return full; }
  async update(e, next) { const i = this.data.entries.findIndex((x) => x.id === e.id); this.data.entries[i] = { ...this.data.entries[i], ...next }; return this.data.entries[i]; }
  async remove(e) { this.data.entries = this.data.entries.filter((x) => x.id !== e.id); }
  async addCategory(name, type) { this.data.categories.push({ name, type }); }
  async learn(word, category) {
    const old = this.data.learned.find((l) => norm(l.word) === norm(word));
    if (old) old.category = category; else this.data.learned.push({ word, category, row: this.data.learned.length + 2 });
  }
}
