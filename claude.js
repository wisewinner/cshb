// Claude 호출 (공식 Anthropic SDK를 vendor/에 묶어 둔 것). 키는 이 기기에만 저장된다.
import { Anthropic } from "./vendor/anthropic-sdk.js";
import { SYSTEM_PROMPT, CLAUDE_SCHEMA, buildUserPrompt } from "./core.js";

export const MODELS = {
  opus: { id: "claude-opus-5-5", label: "Opus 5.5 (가장 정확, 한 번에 30원 안팎)" },
  sonnet: { id: "claude-sonnet-5-5", label: "Sonnet 5.5 (보통, 한 번에 15원 안팎)" },
  haiku: { id: "claude-haiku-5-5", label: "Haiku 5.5 (가장 빠르고 쌈, 한 번에 1원 안팎)" },
};
export const DEFAULT_MODEL = "opus";

function client(apiKey) {
  // 개인용 앱이라 키를 이 기기의 브라우저 안에서 바로 쓴다 (다른 곳으로 보내지 않음)
  return new Anthropic({ apiKey, dangerouslyAllowBrowser: true, maxRetries: 2, timeout: 90_000 });
}

export function friendlyError(e) {
  if (e instanceof Anthropic.AuthenticationError) return "Claude API 키가 맞지 않아요. 설정에서 다시 넣어 주세요.";
  if (e instanceof Anthropic.PermissionDeniedError) return "이 API 키로는 이 모델을 쓸 수 없어요. 설정에서 다른 모델을 골라 보세요.";
  if (e instanceof Anthropic.NotFoundError) return "모델을 찾지 못했어요. 설정에서 다른 모델을 골라 보세요.";
  if (e instanceof Anthropic.RateLimitError) return "요청이 잠깐 많아요. 조금 뒤에 다시 해 주세요.";
  if (e instanceof Anthropic.BadRequestError) {
    const m = String(e.message || "");
    if (/credit|balance/i.test(m)) return "Claude API 크레딧이 모자라요. Anthropic 콘솔의 Billing에서 확인해 주세요.";
    return "요청 오류: " + m.slice(0, 140);
  }
  if (e instanceof Anthropic.APIConnectionError) return "Claude에 연결하지 못했어요. 인터넷을 확인해 주세요.";
  if (e instanceof Anthropic.APIError) return `Claude 서버 오류(${e.status || "?"}). 조금 뒤에 다시 해 주세요.`;
  return String((e && e.message) || e).slice(0, 200);
}

// 한 줄 → { entries, reply }
export async function askClaude({ apiKey, model, text, today, categories }) {
  if (!apiKey) throw new Error("Claude API 키가 없어요. ⚙ 설정에서 넣어 주세요. (금액이 하나인 쉬운 문장은 키 없이도 돼요)");
  const modelId = (MODELS[model] || MODELS[DEFAULT_MODEL]).id;
  const params = {
    model: modelId,
    max_tokens: 4000,
    system: SYSTEM_PROMPT,
    messages: [{ role: "user", content: buildUserPrompt(text, { today, categories }) }],
    // 짧은 해석이라 effort는 low, 답은 스키마에 맞는 JSON으로 고정
    output_config: { effort: "low", format: { type: "json_schema", schema: CLAUDE_SCHEMA } },
  };
  const c = client(apiKey);
  let msg;
  try {
    if (modelId.startsWith("claude-haiku")) {
      msg = await c.messages.create(params);
    } else {
      // 안전 분류기가 잘못 거절하면 서버가 알맞은 다른 모델로 다시 처리한다
      msg = await c.beta.messages.create({ ...params, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" });
    }
  } catch (e) {
    throw new Error(friendlyError(e));
  }
  if (msg.stop_reason === "refusal") throw new Error("Claude가 이 요청은 처리하지 않았어요. 다르게 적어 주세요.");
  if (msg.stop_reason === "max_tokens") throw new Error("한 번에 처리하기엔 내용이 많아요. 나눠서 적어 주세요.");
  const textOut = msg.content.filter((b) => b.type === "text").map((b) => b.text).join("");
  try {
    return JSON.parse(textOut);
  } catch {
    throw new Error("Claude 답을 읽지 못했어요. 다시 해 주세요.");
  }
}

// 키가 맞는지만 확인 (모델 정보 조회는 토큰을 쓰지 않는다)
export async function testKey(apiKey, model) {
  try {
    await client(apiKey).models.retrieve((MODELS[model] || MODELS[DEFAULT_MODEL]).id);
    return null;
  } catch (e) {
    return friendlyError(e);
  }
}
