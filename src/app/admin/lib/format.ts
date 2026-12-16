/* --------------------------------------------------------------------------
 * HTML-mode text validation + rendering for the bot's messages.
 * Ported from the reference design; adapted to the subset the bot supports:
 *   <b>, <strong>, <i>, <em>, <u>, <ins>, <s>, <strike>, <del>, <a>,
 *   <code>, <pre>, <blockquote>, <tg-spoiler>, <tg-emoji>, <span>
 * Reference: the bot sends HTML via Telegram's HTML mode.
 * -------------------------------------------------------------------------- */

export const SUPPORTED_TAGS = new Set([
  "b", "strong", "i", "em", "u", "ins", "s", "strike", "del", "a",
  "code", "pre", "tg-spoiler", "blockquote", "tg-emoji", "span",
]);

export const VARS = ["name", "brand", "tagline"] as const;

export type Part = { type: "text"; value: string } | { type: "open"; tag: string; attrs: Record<string, string> } | { type: "close"; tag: string };

const NAMED = { lt: "<", gt: ">", amp: "&", quot: '"' } as Record<string, string>;

const unescapeEntities = (s: string): string =>
  s.replace(/&(?:(lt|gt|amp|quot)|#(\d+)|#x([0-9a-f]+));/gi, (t, n, o, x) => {
    if (n) return NAMED[n.toLowerCase()] ?? t;
    const l = o ? Number(o) : (x ? parseInt(x, 16) : NaN);
    return Number.isFinite(l) && l <= 1114111 ? String.fromCodePoint(l) : t;
  });

const escMap: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
const escapeHtml = (s: string): string => String(s).replace(/[&<>"]/g, (t) => escMap[t] ?? t);

/** Wraps the given text into a safe-ish preview HTML (escaped text + safe tags). */
export function renderBubble(text: string, vars: Record<string, string> = {}): string {
  const parsed = parse(text);
  const TAG_HTML: Record<string, string> = { a: "a", b: "b", strong: "b", i: "i", em: "i", u: "u", ins: "u", s: "s", strike: "s", del: "s", code: "code", pre: "pre", blockquote: "blockquote", "tg-emoji": "span", span: "span", "tg-spoiler": "span" };
  const out: string[] = [];
  const stack: string[] = [];
  const close = (tag: string) => {
    if (stack.length === 0) return;
    out.push(`</${TAG_HTML[stack.pop()!] ?? "span"}>`);
  };
  for (const tok of parsed.tokens) {
    if (tok.type === "text") {
      out.push(escapeHtml(renderVars(tok.value, vars)));
      continue;
    }
    if (tok.type === "open") {
      const tag = tok.tag;
      const htmlTag = TAG_HTML[tag] ?? "span";
      if (tag === "a") {
        const href = tok.attrs.href ?? "";
        if (/^(https?:\/\/|tg:\/\/)/i.test(href)) out.push(`<a class="tg-link" href="${escapeHtml(href)}" target="_blank" rel="noopener">`);
        else out.push(`<span class="tg-link">`);
      } else if (tag === "tg-emoji") {
        out.push(`<span class="tg-emoji" title="emoji">▸</span>`);
      } else if (tag === "span") {
        out.push(`<span class="tg-spoiler">`);
      } else if (tag === "blockquote") {
        out.push(`<blockquote>`);
      } else {
        out.push(`<${htmlTag}>`);
      }
      stack.push(tag);
      continue;
    }
    // close
    close(tok.tag);
  }
  // unmatched closers/openers already ignored; close remaining opens in reverse
  while (stack.length) {
    out.push(`</${TAG_HTML[stack.pop()!] ?? "span"}>`);
  }
  return out.join("");
}

/** Substitute {name}/{brand}/{tagline}; unknown variables are left as-is. */
export function renderVars(text: string, vars: Record<string, string>): string {
  return text.replace(/\{(\w+)\}/g, (m, k) => Object.hasOwn(vars, k) ? String(vars[k]) : m);
}

/** Finds variables used in the text that are unknown to the bot. */
export function unknownVars(text: string): string[] {
  const known = new Set<string>(VARS);
  return [...new Set([...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).filter((v) => !known.has(v)))];
}

export interface ParseResult { tokens: Part[]; errors: string[]; length: number }

export function parse(text: string): ParseResult {
  const tokens: Part[] = [];
  const errors: string[] = [];
  const stack: string[] = [];
  const re = /<(\/?)([a-zA-Z][\w-]*)((?:\s+[\w-]+(?:\s*=\s*(?:"[^"]*"|'[^']*'))?)*)\s*>/g;
  let last = 0;
  let m: RegExpExecArray | null;
  const emitText = (d: string) => {
    if (!d) return;
    if (d.includes("<")) errors.push(`A "<" that is not part of a tag must be written as &lt;`);
    if (/&(?!(lt|gt|amp|quot|#\d+|#x[0-9a-fA-F]+);)/.test(d)) errors.push('A lone "&" must be written as &amp;');
    tokens.push({ type: "text", value: unescapeEntities(d) });
  };
  while ((m = re.exec(text))) {
    emitText(text.slice(last, m.index));
    last = re.lastIndex;
    const isClose = m[1] === "/";
    const tag = m[2].toLowerCase();
    const attrs: Record<string, string> = {};
    for (const mm of m[3].matchAll(/([\w-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'))?/g)) {
      attrs[mm[1].toLowerCase()] = unescapeEntities(mm[2] ?? mm[3] ?? "");
    }
    if (!SUPPORTED_TAGS.has(tag)) { errors.push(`<${tag}> is not supported by Telegram`); continue; }
    if (isClose) {
      if (stack.at(-1) !== tag) { errors.push(`</${tag}> does not match the open tag`); continue; }
      stack.pop();
      tokens.push({ type: "close", tag });
      continue;
    }
    const attrKeys = Object.keys(attrs);
    const has = (...ks: string[]) => ks.every((k) => attrKeys.includes(k));
    if (tag === "a" && !(has("href") && /^(https?:\/\/|tg:\/\/)/i.test(attrs.href ?? ""))) errors.push("<a> needs an http(s) or tg:// href");
    else if (tag === "tg-emoji" && !(has("emoji-id") && /^\d+$/.test(attrs["emoji-id"] ?? ""))) errors.push("<tg-emoji> needs a numeric emoji-id");
    else if (tag === "span" && !(has("class") && attrs.class === "tg-spoiler")) errors.push('<span> is only allowed with class="tg-spoiler"');
    else if (tag === "blockquote" && !has("expandable")) errors.push('<blockquote> only accepts "expandable"');
    else if (tag === "code" && attrKeys.length && !(has("class") && /^language-[\w+-]+$/.test(attrs.class ?? "") && stack.at(-1) === "pre")) errors.push("<code class> is only allowed inside <pre>");
    else if (!["a", "tg-emoji", "span", "blockquote", "code"].includes(tag) && attrKeys.length) errors.push(`<${tag}> takes no attributes`);
    if (stack.includes("code") || stack.includes("pre")) errors.push("Formatting cannot be nested inside code or pre");
    if (tag === "blockquote" && stack.includes("blockquote")) errors.push("<blockquote> cannot be nested");
    stack.push(tag);
    tokens.push({ type: "open", tag, attrs });
  }
  emitText(text.slice(last));
  for (const d of stack) errors.push(`<${d}> is never closed`);
  const length = tokens.reduce((sum, t) => sum + (t.type === "text" ? t.value.length : 0), 0);
  if (length > 4096) errors.push(`Message is ${length} characters; Telegram allows 4096`);
  if (text.trim() === "") errors.push("Message is empty");
  return { tokens, errors: [...new Set(errors)], length };
}

/** Apply mailto:-ish formatting from the text to a list of safe HTML parts (used by the bubble). */
export function showErrors(errors: string[]): string {
  return errors.join(" · ");
}

