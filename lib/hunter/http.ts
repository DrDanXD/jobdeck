// Network helpers shared by every source. Everything goes through ctx.fetch so
// tests can swap the network for fixtures.

import type { Ctx, MxInfo } from "./types";
import { extractEmails, plainAddresses } from "./text";

export const UA = "DansHunter/0.1 (contact lookup)";

export async function call(ctx: Ctx, url: string, init: RequestInit = {}, timeoutMs = 10_000): Promise<Response> {
  return ctx.fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
}

export async function body(res: Response): Promise<any> {
  try { return await res.json(); } catch { return null; }
}

// ---------- mail servers (DNS over HTTPS, so it runs on any runtime) ----------

function mailProvider(hosts: string[]): string | null {
  if (hosts.length === 0) return null;
  const all = hosts.join(" ");
  if (/google\.com|googlemail\.com/.test(all)) return "google";
  if (/outlook\.com|microsoft\.com/.test(all)) return "microsoft";
  if (/pphosted\.com/.test(all)) return "proofpoint";
  if (/mimecast/.test(all)) return "mimecast";
  if (/zoho\./.test(all)) return "zoho";
  if (/protonmail\.ch|proton\.me/.test(all)) return "proton";
  return "other";
}

export function parseMx(domain: string, json: any): MxInfo | null {
  if (!json || typeof json.Status !== "number") return null;
  if (json.Status !== 0 && json.Status !== 3) return null; // 3 = no such domain
  const hosts: string[] = [];
  for (const a of Array.isArray(json.Answer) ? json.Answer : []) {
    if (a?.type !== 15 || typeof a.data !== "string") continue;
    const host = a.data.trim().split(/\s+/).pop()?.replace(/\.$/, "").toLowerCase() ?? "";
    if (host) hosts.push(host); // "0 ." (null MX, RFC 7505) leaves host empty: no mail
  }
  return { domain, hasMx: hosts.length > 0, hosts, provider: mailProvider(hosts) };
}

/** Does this domain accept mail at all? null = the lookup itself failed. */
export async function lookupMx(domain: string, ctx: Ctx): Promise<MxInfo | null> {
  const endpoints = [
    `https://dns.google/resolve?name=${encodeURIComponent(domain)}&type=MX`,
    `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(domain)}&type=MX`,
  ];
  for (const url of endpoints) {
    try {
      const res = await call(ctx, url, { headers: { accept: "application/dns-json" } }, 5_000);
      if (!res.ok) continue;
      const info = parseMx(domain, await body(res));
      if (info) return info;
    } catch { /* try the next resolver */ }
  }
  return null;
}

// ---------- public pages ----------

// Only plain public web addresses. No raw IPs, no internal names, no odd ports.
// (A hostname that resolves to a private address is not caught here; on a
// serverless host there is no private network behind it to reach.)
function isPublicUrl(u: URL): boolean {
  if (u.protocol !== "https:" && u.protocol !== "http:") return false;
  if (u.username || u.password) return false;
  if (u.port && u.port !== "80" && u.port !== "443") return false;
  const h = u.hostname.toLowerCase();
  if (!h.includes(".") || h.startsWith("[") || /^[\d.]+$/.test(h)) return false;
  if (/(^|\.)(localhost|local|internal|lan|home|corp)$/.test(h)) return false;
  return true;
}

async function readCapped(res: Response, maxBytes: number): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return (await res.text()).slice(0, maxBytes);
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (size < maxBytes) {
    const { done, value } = await reader.read();
    if (done || !value) break;
    chunks.push(value);
    size += value.byteLength;
  }
  reader.cancel().catch(() => {});
  const all = new Uint8Array(Math.min(size, maxBytes));
  let offset = 0;
  for (const c of chunks) {
    const slice = c.subarray(0, Math.min(c.byteLength, all.byteLength - offset));
    all.set(slice, offset);
    offset += slice.byteLength;
    if (offset >= all.byteLength) break;
  }
  return new TextDecoder().decode(all);
}

/** Fetch one public page. Follows up to 3 redirects, checking each hop. Null on any failure. */
export async function fetchPage(ctx: Ctx, url: string, timeoutMs = 6_000): Promise<{ url: string; html: string } | null> {
  let current = url;
  try {
    for (let hop = 0; hop < 4; hop++) {
      const u = new URL(current);
      if (!isPublicUrl(u)) return null;
      const res = await call(ctx, u.toString(), {
        redirect: "manual",
        headers: { "user-agent": UA, accept: "text/html,application/xhtml+xml,text/plain;q=0.9" },
      }, timeoutMs);
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get("location");
        if (!loc) return null;
        current = new URL(loc, u).toString();
        continue;
      }
      if (!res.ok) return null;
      const type = res.headers.get("content-type") ?? "";
      if (type && !/text\/|json|xml/.test(type)) return null;
      return { url: u.toString(), html: await readCapped(res, 600_000) };
    }
  } catch { /* unreachable, slow or blocked: treat as no page */ }
  return null;
}

export function htmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&commat;/gi, "@")
    .replace(/&period;/gi, ".")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
    .replace(/&amp;/gi, "&")
    .replace(/\s+/g, " ");
}

/** Every address on a page: visible text, mailto: links and structured data. */
export function emailsFromHtml(html: string): { emails: string[]; text: string } {
  const text = htmlToText(html);
  const extra: string[] = [];
  for (const m of html.matchAll(/mailto:([^"'?<>\s]+)/gi)) {
    try { extra.push(decodeURIComponent(m[1])); } catch { extra.push(m[1]); }
  }
  for (const m of html.matchAll(/"email"\s*:\s*"([^"]+)"/gi)) extra.push(m[1].replace(/^mailto:/i, ""));
  const emails = Array.from(new Set([...extractEmails(text), ...extractEmails(extra.join(" "))]));
  return { emails, text };
}

/** Is the person's name written close to this address on the page? */
export function nameNear(text: string, email: string, first: string, last: string): boolean {
  const lower = plainAddresses(text).toLowerCase();
  const at = lower.indexOf(email.toLowerCase());
  if (at < 0 || !last) return false;
  const window = lower.slice(Math.max(0, at - 250), at + email.length + 250);
  return window.includes(last.toLowerCase()) && window.includes(first.toLowerCase());
}
