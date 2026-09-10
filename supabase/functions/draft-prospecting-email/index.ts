import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const GOOGLE_SERVICE_ACCOUNT_JSON = Deno.env.get("GOOGLE_SERVICE_ACCOUNT_JSON")!;

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY);

const PROMPT_VERSION = "v20";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function base64url(data: string | ArrayBuffer): string {
  const str = typeof data === "string"
    ? btoa(data)
    : btoa(String.fromCharCode(...new Uint8Array(data)));

  return str.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

let cachedAccessToken: string | null = null;
let cachedAccessTokenExpiresAt = 0;
let cachedPrivateKey: CryptoKey | null = null;

async function getVertexAccessToken(): Promise<string> {
  if (cachedAccessToken && Date.now() < cachedAccessTokenExpiresAt - 60_000) {
    return cachedAccessToken;
  }

  const serviceAccount = JSON.parse(GOOGLE_SERVICE_ACCOUNT_JSON);
  const now = Math.floor(Date.now() / 1000);

  const header = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = base64url(JSON.stringify({
    iss: serviceAccount.client_email,
    scope: "https://www.googleapis.com/auth/cloud-platform",
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600,
  }));

  if (!cachedPrivateKey) {
    const pemContents = serviceAccount.private_key
      .replace(/-----BEGIN PRIVATE KEY-----/, "")
      .replace(/-----END PRIVATE KEY-----/, "")
      .replace(/\n/g, "");

    const binaryKey = Uint8Array.from(atob(pemContents), (c) => c.charCodeAt(0));

    cachedPrivateKey = await crypto.subtle.importKey(
      "pkcs8",
      binaryKey,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["sign"],
    );
  }

  const signatureInput = new TextEncoder().encode(`${header}.${payload}`);
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    cachedPrivateKey,
    signatureInput,
  );

  const jwt = `${header}.${payload}.${base64url(signature)}`;

  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: `grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion=${jwt}`,
  });

  if (!tokenRes.ok) {
    const body = await tokenRes.text();
    throw new Error(`Vertex token failed: ${tokenRes.status} ${body.slice(0, 300)}`);
  }

  const tokenData = await tokenRes.json();

  cachedAccessToken = tokenData.access_token;
  cachedAccessTokenExpiresAt = Date.now() + ((tokenData.expires_in ?? 3600) * 1000);

  return cachedAccessToken!;
}

async function callGemini(prompt: string): Promise<string> {
  const accessToken = await getVertexAccessToken();

  const res = await fetch(
    "https://us-central1-aiplatform.googleapis.com/v1/projects/tick-502812/locations/us-central1/publishers/google/models/gemini-2.5-flash:generateContent",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.2,
          maxOutputTokens: 768,
        },
      }),
      signal: AbortSignal.timeout(30000),
    },
  );

  const responseText = await res.text();

  if (!res.ok) {
    throw new Error(`Gemini failed: ${res.status} ${responseText.slice(0, 500)}`);
  }

  const data = JSON.parse(responseText);

  return data.candidates?.[0]?.content?.parts
    ?.map((part: { text?: string }) => part.text ?? "")
    .join("")
    .trim() ?? "";
}

const CTA = "Would you be open to a quick 15 minutes to explore if there's a fit?";
const SIGN_OFF = "Talk soon,\n{{sender_name}}";

type DraftAngle = {
  contentHook: string;
  commercialImplication: string;
  buyerPain: string;
  diqFocus: string;
};

function stripFinalEmailScaffolding(value: string): string {
  return value
    // Remove full angle labels if Gemini accidentally includes them in the final email.
    .replace(/^\s*(CONTENT_HOOK|COMMERCIAL_IMPLICATION|BUYER_PAIN|DIQ_FOCUS)\s*[:\-]\s*/gim, "")
    // Remove partial label fragments like "COMMERCIAL_." that can appear after truncation.
    .replace(/\b(CONTENT|CONTENT_HOOK|COMMERCIAL|COMMERCIAL_IMPLICATION|BUYER|BUYER_PAIN|DIQ|DIQ_FOCUS)_?\s*[.:\-]?\s*/gi, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/\s+([,.!?])/g, "$1")
    .trim();
}

function normalizeDraftBody(raw: string, article: any): string {
  const cleaned = stripFinalEmailScaffolding(raw
    .replace(/```(?:text|markdown)?\n?/gi, "")
    .replace(/```/g, "")
    .replace(/^Subject:\s*From Stripe\s*/i, ""));

  const framed = ensureRequiredEmailFrame(cleaned);

  const validationError = validateDraftBody(framed, article);
  if (validationError) {
    throw new Error(`${validationError}: ${framed.slice(0, 220)}`);
  }

  return framed;
}

function ensureRequiredEmailFrame(body: string): string {
  let framed = body.trim();

  if (!framed.startsWith("Hey {{first_name}},")) {
    framed = `Hey {{first_name}},\n\n${framed.replace(/^Hey\s+[^,]+,\s*/i, "").trim()}`;
  }

  framed = framed
    .replace(new RegExp(`\\s*${escapeRegExp(CTA)}\\s*`, "gi"), "\n\n")
    .replace(new RegExp(`\\s*${escapeRegExp(SIGN_OFF)}\\s*`, "gi"), "\n\n")
    .trim();

  return `${framed}\n\n${CTA}\n\n${SIGN_OFF}`;
}

function validateDraftBody(body: string, article?: any): string | null {
  if (!body) return "Gemini returned an empty draft";

  if (!body.startsWith("Hey {{first_name}},")) {
    return "Draft does not start with the required greeting";
  }

  if (!body.includes(CTA)) {
    return "Draft is missing the required CTA";
  }

  if (!body.includes(SIGN_OFF)) {
    return "Draft is missing the required sign-off";
  }

  if (!body.trim().endsWith(SIGN_OFF)) {
    return "Draft does not end with the required sign-off";
  }

  if (body.includes("—")) {
    return "Draft contains an em dash";
  }

  if (/\.\.\.|…/.test(body)) {
    return "Draft contains a truncated fragment";
  }

  if (/Stripe Play|proof point|target industries/i.test(body)) {
    return "Draft mentions internal labels";
  }

  if (/\b(CONTENT_HOOK|COMMERCIAL_IMPLICATION|BUYER_PAIN|DIQ_FOCUS|COMMERCIAL_|CONTENT_|BUYER_|DIQ_)\b/i.test(body)) {
    return "Draft contains angle scaffolding labels";
  }

  if (/\b(fragmented cross-border wealth|cross-border wealth of Non-Resident|targeting the fragmented)\b/i.test(body)) {
    return "Draft contains awkward article-hook wording";
  }

  if (/\b(messy middle|market signal|a comparable company|this kind of market shift|useful data point|practical business infrastructure|core payment flow|points to more providers|everyday money movement|niche flows|that gets more interesting|balancing speed, reach, and customer trust|add another layer to manage)\b/i.test(body)) {
    return "Draft contains stiff template language";
  }

  if (/\bthey\s+(actually\s+)?helps\b/i.test(body)) {
    return "Draft contains subject-verb agreement error";
  }

  if (/\bpayments\s+could\s+simplify\s+payments\b/i.test(body)) {
    return "Draft contains repetitive generic payments phrasing";
  }

  if (/\b(robust|as you scale|streamline|accelerate growth and development)\b/i.test(body)) {
    return "Draft contains corporate/template phrasing";
  }

  if (/\bHow are you thinking about\s+(are you|do you|what are|where are|how are)\b/i.test(body)) {
    return "Draft contains duplicate-question phrasing";
  }

  if (/\bidentity verification\b/i.test(body)) {
    return "Draft uses product-adjacent identity verification phrasing";
  }

  if (/\bwhere\s+\{\{company\}\}\s+sees\b/i.test(body)) {
    return "Draft asks the recipient to describe their company in third person";
  }

  if (/\n\n(?:Ensuring|Managing|Navigating|Reducing|Improving)\b[^\n?]*\.\s*(?:\n\n|$)/i.test(body)) {
    return "Draft contains a sentence-fragment paragraph";
  }

  if (/\b(I saw|I read|I noticed|you may have seen|you might have seen)\b/i.test(body)) {
    return "Draft assumes the recipient has seen the article";
  }

  const firstSentence = firstEmailSentence(body);
  if (isSourceLedOpening(firstSentence)) {
    return "Draft opens with the publisher instead of the article content";
  }

  if (article) {
    const source = cleanForEmail(article.source);
    if (source && source.length > 3 && !/^(unknown|gnews)$/i.test(source)) {
      const sourceRe = new RegExp(`\\b${escapeRegExp(source)}\\b`, "i");
      if (sourceRe.test(body)) {
        return "Draft mentions the publisher instead of using the article content as the hook";
      }
    }

    if (!bodyReferencesArticleContent(body, article)) {
      return "Draft does not reference concrete article content";
    }

    if (!sentenceReferencesArticleContent(firstSentence, article)) {
      return "Opening sentence does not reference concrete article content";
    }
  }

  const wordsExcludingSignoff = body
    .replace(SIGN_OFF, "")
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;

  if (wordsExcludingSignoff < 70) {
    return `Draft is too short (${wordsExcludingSignoff} words)`;
  }

  if (wordsExcludingSignoff > 125) {
    return `Draft is too long (${wordsExcludingSignoff} words)`;
  }

  return null;
}

function cleanForEmail(value: unknown): string {
  return String(value ?? "")
    .replace(/\s+/g, " ")
    .replace(/[“”]/g, "\"")
    .replace(/[’]/g, "'")
    .trim();
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function firstEmailSentence(body: string): string {
  const withoutGreeting = body.replace(/^Hey \{\{first_name\}\},\s*/i, "").trim();
  return withoutGreeting.split(/(?<=[.!?])\s+/)[0]?.trim() ?? "";
}

function isSourceLedOpening(sentence: string): boolean {
  return /^(A|The)\s+(recent\s+)?([A-Z][A-Za-z0-9& .'-]+\s+)?(piece|article|story|report|post)\b/i.test(sentence)
    || /\b(Finextra|The Fintech Times|SiliconCanals|Silicon Canals|Sifted|TechCrunch|Reuters|Bloomberg)\b/i.test(sentence)
    || /\b(piece|article|story|report)\s+(covered|highlighted|noted|reported|said)\b/i.test(sentence);
}

const ARTICLE_TERM_STOPWORDS = new Set([
  "about", "after", "again", "amid", "and", "are", "around", "because", "been", "being", "business", "businesses",
  "company", "companies", "could", "does", "from", "have", "into", "launch", "launched", "launches", "more",
  "news", "payment", "payments", "platform", "says", "their", "them", "this", "through", "using", "with", "would",
]);

function articleContentTerms(article: any): string[] {
  const text = `${article.title ?? ""} ${article.summary ?? ""} ${article.spoken_summary ?? ""}`.toLowerCase();
  const words = text.match(/[a-z0-9]+/g) ?? [];
  const terms: string[] = [];

  for (const word of words) {
    if (word.length < 5) continue;
    if (ARTICLE_TERM_STOPWORDS.has(word)) continue;
    if (!terms.includes(word)) terms.push(word);
    if (terms.length >= 10) break;
  }

  return terms;
}

function bodyReferencesArticleContent(body: string, article: any): boolean {
  const lowerBody = body.toLowerCase();
  const terms = articleContentTerms(article);
  if (!terms.length) return true;

  return terms.some((term) => lowerBody.includes(term) || lowerBody.includes(term.replace(/s$/, "")));
}

function sentenceReferencesArticleContent(sentence: string, article: any): boolean {
  const lowerSentence = sentence.toLowerCase();
  const terms = articleContentTerms(article);
  if (!terms.length) return true;

  return terms.some((term) => lowerSentence.includes(term) || lowerSentence.includes(term.replace(/s$/, "")));
}

function cleanArticleTitle(article: any): string {
  const title = cleanForEmail(article.title || article.summary || "This payments development");
  return title
    .replace(/^(breaking|exclusive|analysis|opinion):\s*/i, "")
    .replace(/\blaunches\b/i, "just launched")
    .replace(/\bjust launched stablecoin\b/i, "just launched a stablecoin")
    .replace(/\bunveils\b/i, "just unveiled")
    .replace(/\bintroduces\b/i, "just introduced")
    .replace(/\braises\b/i, "just raised")
    .replace(/\bpartners with\b/i, "just partnered with")
    .replace(/[.!?]+$/g, "")
    .trim();
}

function parseDraftAngle(raw: string): DraftAngle {
  const cleaned = raw
    .replace(/```(?:text|markdown)?\n?/gi, "")
    .replace(/```/g, "")
    .trim();

  const lines = cleaned.split(/\n+/).map((line) => line.trim()).filter(Boolean);
  const fields: Record<string, string> = {};
  let currentKey = "";

  for (const line of lines) {
    const match = line.match(/^[-*\s]*(?:\*\*)?(CONTENT_HOOK|COMMERCIAL_IMPLICATION|BUYER_PAIN|DIQ_FOCUS)(?:\*\*)?\s*[:\-]\s*(.+)?$/i);
    if (match) {
      currentKey = match[1].toUpperCase();
      fields[currentKey] = (match[2] ?? "").trim();
      continue;
    }

    if (currentKey && !/^[-*\s]*(?:\*\*)?[A-Z_ ]+(?:\*\*)?\s*[:\-]/.test(line)) {
      fields[currentKey] = `${fields[currentKey] ?? ""} ${line}`.trim();
    }
  }

  return {
    contentHook: fields.CONTENT_HOOK ?? "",
    commercialImplication: fields.COMMERCIAL_IMPLICATION ?? "",
    buyerPain: fields.BUYER_PAIN ?? "",
    diqFocus: fields.DIQ_FOCUS ?? "",
  };
}

function isAwkwardArticleHook(value: string): boolean {
  return /\b(fragmented cross-border wealth|cross-border wealth of Non-Resident|targeting the fragmented)\b/i.test(value);
}

function hasTemplateOrProductyAngleLanguage(value: string): boolean {
  return /\b(robust|as you scale|streamline|accelerate growth and development|solution|identity verification|Stripe Payments|Stripe Identity|Stripe Billing|Stripe Radar|financial infrastructure|compliant global expansion)\b/i.test(value);
}

function isUsableAngleField(value: string, minWords: number): boolean {
  return wordCount(value) >= minWords && !hasTemplateOrProductyAngleLanguage(value);
}

function completeDraftAngle(angle: DraftAngle, article: any): DraftAngle {
  const backup = buildArticleSpecificBackupAngle(article);
  return {
    contentHook: angle.contentHook && !isAwkwardArticleHook(angle.contentHook) && !hasTemplateOrProductyAngleLanguage(angle.contentHook) ? angle.contentHook : backup.contentHook,
    commercialImplication: angle.commercialImplication && !hasTemplateOrProductyAngleLanguage(angle.commercialImplication) ? angle.commercialImplication : backup.commercialImplication,
    buyerPain: angle.buyerPain && !hasTemplateOrProductyAngleLanguage(angle.buyerPain) ? angle.buyerPain : backup.buyerPain,
    diqFocus: angle.diqFocus && !hasTemplateOrProductyAngleLanguage(angle.diqFocus) ? angle.diqFocus : backup.diqFocus,
  };
}

function buildArticleSpecificBackupAngle(article: any): DraftAngle {
  const hook = cleanArticleTitle(article);
  const articleHay = `${article.title ?? ""} ${article.summary ?? ""} ${article.spoken_summary ?? ""}`.toLowerCase();
  const allHay = `${articleHay} ${article.stripe_play ?? ""}`.toLowerCase();

  if (/nri|non-resident|non resident|wealth|advisory|jurisdiction/.test(allHay)) {
    return {
      contentHook: /global indian/i.test(allHay)
        ? "Lighthouse Canton just launched Global Indian, a platform built around wealth management for Non-Resident Indians across multiple jurisdictions"
        : hook,
      commercialImplication: "That kind of client base usually brings a tricky mix of cross-border payments, onboarding, and local compliance expectations.",
      buyerPain: "The hard part is making those flows feel simple for customers without adding friction behind the scenes.",
      diqFocus: "the points where cross-border payments or verification create the most drag for {{company}}",
    };
  }

  if (/stablecoin|stable coin|payout|settlement|remittance/.test(articleHay)) {
    return {
      contentHook: hook,
      commercialImplication: "That brings stablecoin infrastructure closer to settlement, payouts, and cross-border operating flows.",
      buyerPain: "Teams still have to separate the places where stablecoins remove friction from the places where they add operational overhead.",
      diqFocus: "where stablecoins could simplify settlement or payouts for {{company}}",
    };
  }

  if (/(tokenised|tokenized).{0,40}deposit|deposit token|wells fargo|bank.*digital money|corporate treasury/.test(articleHay)) {
    return {
      contentHook: hook,
      commercialImplication: "That points to bank-led digital money rails moving closer to corporate treasury and settlement use cases.",
      buyerPain: "Finance and product teams still have to decide where faster settlement is worth the added operational complexity.",
      diqFocus: "where faster settlement or treasury movement would matter most for {{company}}",
    };
  }

  if (/wero|wallet|luxembourg|belgium|european payments|account-to-account|account to account/.test(articleHay)) {
    return {
      contentHook: hook,
      commercialImplication: "It shows how local payment launches can shift timelines for teams planning European checkout and account-to-account coverage.",
      buyerPain: "Payment teams need to keep conversion steady while local wallets and bank-payment options roll out unevenly across markets.",
      diqFocus: "which local payment methods are worth prioritising by market for {{company}}",
    };
  }

  if (/bnpl|buy now pay later|klarna|affirm|profitability/.test(articleHay)) {
    return {
      contentHook: hook,
      commercialImplication: "It puts BNPL growth and profitability back in the same conversation.",
      buyerPain: "Teams have to weigh conversion lift against repayment risk, margin pressure, and customer experience.",
      diqFocus: "offering more payment choice for {{company}} without hurting margin or trust",
    };
  }

  if (/fraud|risk|scam|chargeback|dispute/.test(articleHay)) {
    return {
      contentHook: hook,
      commercialImplication: "It keeps fraud prevention tied closely to conversion and customer trust.",
      buyerPain: "Risk teams need to stop bad actors without creating false positives for good customers.",
      diqFocus: "balancing fraud controls with a low-friction customer experience for {{company}}",
    };
  }

  if (/open banking|bank transfer|bank payment|account funding/.test(articleHay)) {
    return {
      contentHook: hook,
      commercialImplication: "It shows account-based payments becoming a more practical option in customer payment flows.",
      buyerPain: "Teams still need bank connectivity and authentication to feel reliable enough for mainstream customers.",
      diqFocus: "where account-based payments could reduce friction for {{company}}",
    };
  }

  if (/(ai|artificial intelligence|diagnostic|healthtech|medtech|biotech|cancer|disease|treatment|medical|insurtech).*(funding|financing|seed|series|raised|secured)|(funding|financing|seed|series|raised|secured).*(ai|artificial intelligence|diagnostic|healthtech|medtech|biotech|cancer|disease|treatment|medical|insurtech)/.test(articleHay)) {
    return {
      contentHook: hook,
      commercialImplication: "Funding like that usually turns product momentum into a push across new markets, customers, and operating processes.",
      buyerPain: "The hard part is keeping commercial operations simple while the business model and customer base are still changing.",
      diqFocus: "where growth is most likely to create operational drag for {{company}}",
    };
  }

  return {
    contentHook: hook,
    commercialImplication: "It creates a concrete reason to revisit how customers move through payment and onboarding flows.",
    buyerPain: "Teams need to improve conversion without adding operational complexity behind the scenes.",
    diqFocus: "where payment or onboarding still creates the most friction for {{company}} today",
  };
}

function validateDraftAngle(angle: DraftAngle, article: any): string | null {
  const values = [angle.contentHook, angle.commercialImplication, angle.buyerPain, angle.diqFocus];
  if (values.some((value) => !value)) return "Angle extraction missing a required field";

  const joined = values.join("\n");
  if (/Finextra|The Fintech Times|SiliconCanals|Silicon Canals|Sifted|TechCrunch|Reuters|Bloomberg/i.test(joined)) {
    return "Angle mentions the publisher instead of the article content";
  }

  if (/\b(article|piece|story|report)\s+(covered|highlighted|noted|reported|said)\b/i.test(joined)) {
    return "Angle is source-led instead of content-led";
  }

  if (/\b(points to more providers|everyday money movement|niche flows|that gets more interesting|balancing speed, reach, and customer trust|add another layer to manage)\b/i.test(joined)) {
    return "Angle contains reusable fallback language";
  }

  if (hasTemplateOrProductyAngleLanguage(joined)) {
    return "Angle contains corporate/template or product-adjacent language";
  }

  if (!sentenceReferencesArticleContent(angle.contentHook, article)) {
    return "Angle hook does not reference concrete article content";
  }

  return null;
}

function buildAnglePrompt(article: any): string {
  const products = Array.isArray(article.stripe_products)
    ? article.stripe_products.filter(Boolean).join(", ")
    : "";

  const industries = Array.isArray(article.target_industries)
    ? article.target_industries.filter(Boolean).join(", ")
    : "";

  return `Extract a specific outreach angle from this fintech article for a Stripe SDR.

Return exactly four labeled lines, no markdown, no JSON:
CONTENT_HOOK: <one sentence with the article's actual fact: named company + action/product/metric/regulation>
COMMERCIAL_IMPLICATION: <one sentence explaining why that specific fact could matter commercially>
BUYER_PAIN: <one concise prospect pain tied to that article fact>
DIQ_FOCUS: <one concise open-ended question angle tied to that pain>

ARTICLE
Title: ${article.title}
Source: ${article.source ?? "Unknown"}
Summary: ${article.summary ?? article.spoken_summary ?? ""}
URL: ${article.url ?? ""}

STRIPE PLAY CONTEXT
${article.stripe_play ?? ""}

TARGET INDUSTRIES
${industries || "Not specified"}

INTERNAL PRODUCT CONTEXT — use only to understand the commercial angle; do not name these products:
${products || "Not specified"}

Rules:
- Lead with the article content, not the publisher. Do not mention the source name.
- Do not say article, piece, story, report, covered, highlighted, noted, or reported.
- Preserve important article nouns like stablecoin, tokenised deposits, Wero, Luxembourg, BNPL, fraud, open banking, treasury, payouts, settlement, or cross-border if present.
- Be specific to this article. Do not use generic phrases like everyday money movement, niche flows, balancing speed/reach/trust, or add another layer to manage.
- Do not mention Stripe product names. Use softer external wording like onboarding checks or verification, not identity verification. Avoid producty/corporate words like robust, solution, streamline, financial infrastructure, and compliant global expansion.
- Do not invent facts not present in the title/summary/context.`;
}

async function generateDraftAngle(article: any): Promise<DraftAngle> {
  const prompt = buildAnglePrompt(article);
  let lastError = "";

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const raw = await callGemini(
      attempt === 0
        ? prompt
        : `${prompt}\n\nThe previous angle failed validation: ${lastError}. Rewrite it with a concrete article-specific hook and no reusable template language.`,
    );
    const angle = completeDraftAngle(parseDraftAngle(raw), article);
    const validationError = validateDraftAngle(angle, article);
    if (!validationError) return angle;
    lastError = validationError;
  }

  const backupAngle = buildArticleSpecificBackupAngle(article);
  const backupValidationError = validateDraftAngle(backupAngle, article);
  if (!backupValidationError) return backupAngle;

  throw new Error(`Could not extract an article-specific outreach angle: ${lastError || backupValidationError}`);
}

function wordCount(value: string): number {
  return value.trim().split(/\s+/).filter(Boolean).length;
}

function sentenceWithPeriod(value: string): string {
  const cleaned = value.trim().replace(/[.!?]+$/g, "");
  return `${cleaned}.`;
}

function normalizeDiqFocus(value: string): string {
  return value
    .replace(/[?]+$/g, "")
    .replace(/^how\s+are\s+you\s+thinking\s+about\s+/i, "")
    .replace(/^how\s+do\s+you\s+think\s+about\s+/i, "")
    .replace(/^how\s+/i, "")
    .replace(/^are\s+you\s+(planning\s+to|thinking\s+about|looking\s+at|considering)\s+/i, "")
    .replace(/^do\s+you\s+(plan\s+to|think\s+about|see)\s+/i, "")
    .replace(/^what\s+are\s+you\s+(planning\s+to|thinking\s+about|seeing)\s+/i, "")
    .replace(/^where\s+are\s+you\s+(seeing|finding)\s+/i, "where ")
    .replace(/\s+/g, " ")
    .trim();
}

function buildDraftFromAngle(article: any, angle: DraftAngle): string {
  const backup = buildArticleSpecificBackupAngle(article);
  const stableAngle = {
    contentHook: isUsableAngleField(angle.contentHook, 6) && !isAwkwardArticleHook(angle.contentHook) ? angle.contentHook : backup.contentHook,
    commercialImplication: isUsableAngleField(angle.commercialImplication, 8) ? angle.commercialImplication : backup.commercialImplication,
    buyerPain: isUsableAngleField(angle.buyerPain, 8) ? angle.buyerPain : backup.buyerPain,
    diqFocus: isUsableAngleField(angle.diqFocus, 6) ? angle.diqFocus : backup.diqFocus,
  };

  const diqFocus = normalizeDiqFocus(stableAngle.diqFocus);

  const body = `Hey {{first_name}},

${sentenceWithPeriod(stableAngle.contentHook)} ${sentenceWithPeriod(stableAngle.commercialImplication)}

${sentenceWithPeriod(stableAngle.buyerPain)}

How are you thinking about ${diqFocus}?

${CTA}

${SIGN_OFF}`;

  const validationError = validateDraftBody(body, article);
  if (validationError) {
    throw new Error(`Article-specific backup draft failed validation: ${validationError}: ${body.slice(0, 220)}`);
  }

  return body;
}

async function generateCompleteDraftBody(article: any): Promise<string> {
  const angle = await generateDraftAngle(article);
  const prompt = buildPrompt(article, angle);
  let lastError = "";

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const raw = await callGemini(
        attempt === 0
          ? prompt
          : `${prompt}\n\nThe previous email failed validation: ${lastError}. Rewrite it using the provided article angle. Make the hook, implication, pain, and DIQ specific to this article. Do not use reusable template language.`,
      );
      return normalizeDraftBody(raw, article);
    } catch (error) {
      lastError = (error as Error).message;
      console.warn("Gemini draft rejected", lastError);
    }
  }

  console.warn("Gemini email generation failed; using article-specific angle backup", lastError);
  return buildDraftFromAngle(article, angle);
}

function buildPrompt(article: any, angle: DraftAngle): string {
  const products = Array.isArray(article.stripe_products)
    ? article.stripe_products.filter(Boolean).join(", ")
    : "";

  const industries = Array.isArray(article.target_industries)
    ? article.target_industries.filter(Boolean).join(", ")
    : "";

  return `You write highly personalised, research-first cold outreach emails for Stripe SDRs, following Stripe's prospecting-email-writer style.

Generate one plain-text email body using this article as the hook, the Stripe Play as the commercial angle, and the proof point as light social proof.

The email should feel like a sharp SDR turned the article's actual content into a concrete outreach hook. It should not feel like analyst copy, product marketing, or a generic AI template.

ARTICLE
Title: ${article.title}
Source: ${article.source ?? "Unknown"}
Summary: ${article.summary ?? article.spoken_summary ?? ""}
URL: ${article.url ?? ""}

ARTICLE-SPECIFIC OUTREACH ANGLE — use this, do not replace it with a generic template:
CONTENT_HOOK: ${angle.contentHook}
COMMERCIAL_IMPLICATION: ${angle.commercialImplication}
BUYER_PAIN: ${angle.buyerPain}
DIQ_FOCUS: ${angle.diqFocus}

STRIPE PLAY
${article.stripe_play}

TARGET INDUSTRIES
${industries || "Not specified"}

INTERNAL PRODUCT CONTEXT — do not mention these names in the email body:
${products || "Not specified"}

PROOF POINT
${article.proof_point_text ?? ""}

Output rules:
- Return ONLY the email body as plain text.
- Do not return JSON.
- Do not use markdown.
- Do not wrap the answer in code fences.
- Do not include the subject line.

Hard rules:
- The email body must start exactly with: Hey {{first_name}},
- Use {{company}} as the prospect company merge tag where useful. Do not invent a specific prospect company.
- Opening sentence must be based on CONTENT_HOOK and must reference the actual content of the article, not the publisher/source.
- Do not mention the publisher/source name anywhere in the email.
- Do not say "A Finextra piece...", "A The Fintech Times article...", "A recent article...", "The article covered...", or similar source-led phrasing.
- Do not say "I saw", "I read", "I noticed", "you may have seen", or anything that assumes the recipient has seen the article.
- Good opener pattern: "MoonPay just launched a stablecoin infrastructure suite for businesses." or "Klarna and Affirm earnings put BNPL profitability back in focus." For NRI/wealth articles, prefer "built around wealth management for Non-Resident Indians" over awkward wording like "fragmented cross-border wealth".
- Opening sentence must reference the specific news event from CONTENT_HOOK: company, product, launch, metric, regulation, partnership, funding event, or trend from the article. No vague openers.
- Do not copy the headline verbatim.
- Do not lowercase a proper-noun headline into the sentence.
- Do not truncate the headline. Never use "..." or "…".
- Let the observation breathe for a full sentence before connecting to pain. Do not pivot immediately.
- Body must be exactly 3 short paragraphs before the CTA: paragraph 1 = CONTENT_HOOK, paragraph 2 = COMMERCIAL_IMPLICATION + BUYER_PAIN, paragraph 3 = one DIQ using DIQ_FOCUS.
- Connect the commercial implication to the buyer pain, but make it sound like spoken thought. Do not output the labels CONTENT_HOOK, COMMERCIAL_IMPLICATION, BUYER_PAIN, or DIQ_FOCUS. Do not expose scaffolding like "useful data point", "the real question is whether", or partial labels like COMMERCIAL_.
- Weave the proof point naturally. Paraphrase it; do not quote it verbatim.
- Build toward one DIQ using DIQ_FOCUS.
- DIQ must be one open-ended question addressed to the recipient, not phrased as "where {{company}} sees..." and not starting with a second question stem like "are you planning to". It must be genuinely curious, not yes/no, not a pitch, no Stripe product names, and connected to the pain.
- After those 3 paragraphs, include a blank line and then the CTA exactly: Would you be open to a quick 15 minutes to explore if there's a fit?
- After the CTA, include a blank line and then the sign-off exactly:
Talk soon,
{{sender_name}}
- Total length must be 80-100 words excluding the sign-off.
- Tone: conversational, warm, peer-like, and specific. Short sentences. Natural rhythm.
- Use human phrasing from the prospecting-email-writer style: "The flip side is...", "That gets harder when...", "Which is impressive, and also where...", "But the more X, the messier Y tends to get".
- Avoid sentence fragments like "Ensuring compliant..." as standalone paragraphs.
- Avoid analyst/internal language such as "market signal", "useful data point", "strategic advantage", "growth engine", "as you scale", "positions them", "operational efficiency", "digital transformation", "evolving landscape", "serious milestone", "practical business infrastructure", "core payment flow", "everyday money movement", "niche flows", "balancing speed, reach, and customer trust", "add another layer to manage", or "messy middle".
- Avoid corporate phrases like "seamless", "at scale", "leveraging", "robust", "innovative", "optimise", "enhance", "streamline", "accelerate growth and development", and "solution" unless they are unavoidable. Avoid awkward article-hook phrases like "fragmented cross-border wealth".
- Do not sound like this could be sent to any company. If it feels templated, rewrite it.
- No filler.
- No em dashes as sentence connectors.
- Do not mention Stripe product names in the body.
- Do not mention internal labels like “Stripe Play”, “proof point”, “target industries”, CONTENT_HOOK, COMMERCIAL_IMPLICATION, BUYER_PAIN, DIQ_FOCUS, or partial labels like COMMERCIAL_.

Required output skeleton, with your own article-specific wording in the first 3 paragraphs:
Hey {{first_name}},

<CONTENT_HOOK in natural language.>

<COMMERCIAL_IMPLICATION connected to BUYER_PAIN.>

<One open-ended DIQ using DIQ_FOCUS and {{company}}.>

Would you be open to a quick 15 minutes to explore if there's a fit?

Talk soon,
{{sender_name}}`;
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  try {
    const { article_id } = await req.json();

    if (!article_id) {
      return new Response(JSON.stringify({ error: "article_id is required" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { data: cached, error: cacheErr } = await supabase
      .from("article_email_drafts")
      .select("id, article_id, prompt_version, subject, body, created_at")
      .eq("article_id", article_id)
      .eq("prompt_version", PROMPT_VERSION)
      .maybeSingle();

    if (cacheErr) throw cacheErr;

    if (cached) {
      return new Response(JSON.stringify({ draft: cached, cached: true }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { data: article, error: articleErr } = await supabase
      .from("articles")
      .select("id,title,source,url,summary,spoken_summary,region,stripe_play,stripe_products,target_industries,proof_point_text")
      .eq("id", article_id)
      .maybeSingle();

    if (articleErr) throw articleErr;

    if (!article) {
      return new Response(JSON.stringify({ error: "Article not found" }), {
        status: 404,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (!article.stripe_play) {
      return new Response(JSON.stringify({ error: "Article has no Stripe Play" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const body = await generateCompleteDraftBody(article);

    const { data: inserted, error: insertErr } = await supabase
      .from("article_email_drafts")
      .insert({
        article_id,
        prompt_version: PROMPT_VERSION,
        subject: "From Stripe",
        body,
      })
      .select("id, article_id, prompt_version, subject, body, created_at")
      .single();

    if (insertErr) throw insertErr;

    return new Response(JSON.stringify({ draft: inserted, cached: false }), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (error) {
    console.error("draft-prospecting-email failed", error);

    return new Response(JSON.stringify({ error: (error as Error).message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
