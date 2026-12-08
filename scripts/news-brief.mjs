// 모두품 '소식' AI 선별·쉬운 3줄 브리핑 실행기 (로컬·수동 실행용).
// - 입력/출력: public/data/news.json (기존 항목 유지, 검증 통과 항목만 보강)
// - 저작권 안전선: 공공누리 제1유형이 본문 HTML에서 확인된 자료만 Gemini Flash 호출.
// - 비밀값 규칙: API 키는 코드·로그·오류 메시지에 절대 출력하지 않고 x-goog-api-key 헤더로만 전달.
// 사용 예:
//   node scripts/news-brief.mjs              (미처리 항목 전체 보강)
//   node scripts/news-brief.mjs --limit 20   (AI 호출 최대 20건)
//   node scripts/news-brief.mjs --dry-run    (저장 없이 결과만 확인)
//   node scripts/news-brief.mjs --force      (이미 처리한 항목도 재판정)

import { readFile, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { validateNews } from './news-lib.mjs'
import {
  isKogl1Candidate,
  isQuotaExceededError,
  extractArticleBody,
  detectKogl,
  classifyRuleOnly,
  SYSTEM_PROMPT,
  buildBriefPrompt,
  parseModelJson,
  verifyBrief,
  markDuplicates,
} from './news-brief-lib.mjs'

const NEWS_URL = new URL('../public/data/news.json', import.meta.url)
const GEMINI_MODEL = process.env.NEWS_BRIEF_GEMINI_MODEL || process.env.AUTOSUM_GEMINI_MODEL || 'gemini-3.5-flash'
const AI_DELAY_MS = Number(process.env.NEWS_BRIEF_DELAY_MS ?? 6500)
const MAX_CONSECUTIVE_QUOTA_ERRORS = 2
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const readWindowsUserEnv = (name) => {
  if (process.platform !== 'win32') return ''
  try {
    const out = execFileSync('reg', ['query', 'HKCU\\Environment', '/v', name], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    })
    const m = new RegExp(`^\\s*${name}\\s+REG_\\w+\\s+(.+)$`, 'mi').exec(out)
    return m ? m[1].trim() : ''
  } catch {
    return ''
  }
}

const readEnvOrUserEnv = (name) => {
  const direct = (process.env[name] || '').trim()
  if (direct) return direct
  return readWindowsUserEnv(name)
}

// 모두품 -> 개인 -> 뼝이(마지막) 순으로 429 할당량 초과 시 자동 교대(중복값 제거)
const resolveGeminiKeys = () => {
  const order = [
    ['MODUPUM', 'GEMINI_API_KEY_MODUPUM'],
    ['DEFAULT', 'GEMINI_API_KEY'],
    ['PERSONAL', 'GEMINI_API_KEY_PERSONAL'],
    ['KEY_2', 'GEMINI_API_KEY_2'],
    ['GOOGLE', 'GOOGLE_API_KEY'],
    ['PPYEONG', 'GEMINI_API_KEY_PPYEONG'],
  ]
  const out = []
  const seen = new Set()
  for (const [label, envName] of order) {
    const val = readEnvOrUserEnv(envName)
    if (val && !seen.has(val)) {
      seen.add(val)
      out.push({ label, key: val })
    }
  }
  return out
}

async function callGemini(prompt, apiKey) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(GEMINI_MODEL)}:generateContent`
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.1,
          responseMimeType: 'application/json',
        },
      }),
      signal: AbortSignal.timeout(90000),
    })
    if (!res.ok) {
      const err = (await res.text().catch(() => ''))
        .slice(0, 200)
        .replace(/(?:AIza[0-9A-Za-z_-]{20,}|AQ\.[0-9A-Za-z._-]{15,})/g, '[REDACTED]')
      return { error: `HTTP ${res.status}: ${err.replace(/\s+/g, ' ')}` }
    }
    const data = await res.json()
    const out = (data?.candidates?.[0]?.content?.parts || []).map((p) => p?.text || '').join('')
    return parseModelJson(out)
  } catch (e) {
    const msg = String(e?.message || e).replace(/(?:AIza[0-9A-Za-z_-]{20,}|AQ\.[0-9A-Za-z._-]{15,})/g, '[REDACTED]')
    return { error: `Gemini 호출 실패: ${msg.slice(0, 160)}` }
  }
}

const args = process.argv.slice(2)
const dryRun = args.includes('--dry-run')
const force = args.includes('--force')
const limitIdx = args.indexOf('--limit')
const aiLimit = limitIdx >= 0 ? Number(args[limitIdx + 1]) || Infinity : Infinity

const todayKst = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10)
const raw = JSON.parse(await readFile(NEWS_URL, 'utf8'))
const prevItems = Array.isArray(raw.items) ? raw.items : []
const apiKeys = resolveGeminiKeys()
let activeKeyIdx = 0
if (apiKeys.length > 0) {
  console.log(`[GEMINI_KEYS] 사용 가능 키 ${apiKeys.length}개 (${apiKeys.map((k) => k.label).join(' -> ')})`)
}

let aiCalls = 0
let aiVerified = 0
let aiFailed = 0
let ruleCount = 0
let skipped = 0
let checkedAdded = 0
let consecutiveQuotaErrors = 0
let quotaAborted = false

const nextItems = []
for (const item of prevItems) {
  if (quotaAborted) {
    nextItems.push(item)
    continue
  }
  if (!force && item.briefCheckedAt) {
    skipped += 1
    nextItems.push(item)
    continue
  }

  // 공공누리 제4유형 등: AI 절대 미호출, 규칙 기반 분류만 부여
  if (!isKogl1Candidate(item)) {
    const rule = classifyRuleOnly(item)
    ruleCount += 1
    checkedAdded += 1
    nextItems.push({
      ...item,
      license: 'KOGL_4_LINK_ONLY',
      category: rule.category,
      relevance: rule.relevance,
      subTag: rule.subTag,
      ...(rule.excludeReason ? { excludeReason: rule.excludeReason } : {}),
      briefCheckedAt: todayKst,
    })
    continue
  }

  // AI 호출 상한 초과 시 규칙 분류로 임시 보류하지 않고 미처리 상태로 둔다(다음 실행에서 처리)
  if (aiCalls >= aiLimit) {
    nextItems.push(item)
    continue
  }

  let html = ''
  try {
    const res = await fetch(item.url, {
      headers: { 'User-Agent': 'modupum-bot (+https://modupum.kr)' },
      signal: AbortSignal.timeout(15000),
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    html = await res.text()
  } catch (e) {
    console.error(`[FETCH_FAIL] ${item.id}: ${e.message}`)
    const rule = classifyRuleOnly(item)
    nextItems.push({
      ...item,
      license: 'FETCH_FAIL',
      category: rule.category,
      relevance: rule.relevance,
      subTag: rule.subTag,
      ...(rule.excludeReason ? { excludeReason: rule.excludeReason } : {}),
    })
    continue
  }

  const kogl = detectKogl(html)
  const bodyText = extractArticleBody(item.url, html)

  // 보수적 저작권 가드: 페이지에서 공공누리 1유형이 직접 확인되지 않으면 AI 요약 금지!
  if (kogl !== 'TYPE_1' || bodyText.length < 150) {
    const rule = classifyRuleOnly(item)
    ruleCount += 1
    checkedAdded += 1
    nextItems.push({
      ...item,
      license: kogl === 'NO_MODIFY' ? 'KOGL_NO_MODIFY_BLOCKED' : 'KOGL_UNVERIFIED_LINK_ONLY',
      category: rule.category,
      relevance: rule.relevance,
      subTag: rule.subTag,
      ...(rule.excludeReason ? { excludeReason: rule.excludeReason } : {}),
      briefCheckedAt: todayKst,
    })
    console.log(`[GUARD:${kogl}] ${item.id} -> ${rule.relevance} (${rule.category})`)
    continue
  }

  if (apiKeys.length === 0) {
    console.error('GEMINI_API_KEY_MODUPUM / GEMINI_API_KEY 가 없어 공공누리 1유형 AI 브리핑을 건너뜁니다.')
    nextItems.push(item)
    continue
  }

  if (aiCalls > 0 && AI_DELAY_MS > 0) await sleep(AI_DELAY_MS)
  aiCalls += 1
  let aiRes = await callGemini(buildBriefPrompt(item, bodyText), apiKeys[activeKeyIdx].key)
  // 429 할당량 초과 시 다음 예비 키가 있으면 즉시 전환하여 재시도
  while (aiRes.error && isQuotaExceededError(aiRes.error) && activeKeyIdx + 1 < apiKeys.length) {
    const prevLbl = apiKeys[activeKeyIdx].label
    activeKeyIdx += 1
    const nextLbl = apiKeys[activeKeyIdx].label
    consecutiveQuotaErrors = 0
    console.log(`[KEY_SWITCH] ${prevLbl} 할당량 초과 -> ${nextLbl} 키로 자동 전환 재시도`)
    aiRes = await callGemini(buildBriefPrompt(item, bodyText), apiKeys[activeKeyIdx].key)
  }
  // 일시적 429/503에서는 1회 15초 대기 후 재시도(이미 직전 항목이 최종 키 쿼터 초과였으면 즉시 중단 판정)
  if (
    aiRes.error &&
    /HTTP 429|HTTP 503/.test(aiRes.error) &&
    !(consecutiveQuotaErrors >= 1 && isQuotaExceededError(aiRes.error))
  ) {
    await sleep(15000)
    aiRes = await callGemini(buildBriefPrompt(item, bodyText), apiKeys[activeKeyIdx].key)
  }
  if (aiRes.error) {
    aiFailed += 1
    console.error(`[AI_ERR] ${item.id}: ${aiRes.error}`)
    if (isQuotaExceededError(aiRes.error)) {
      consecutiveQuotaErrors += 1
      // 쿼터 초과 항목은 briefCheckedAt 미기입·원본 유지해 다음 실행에서 이어서 처리
      nextItems.push(item)
      if (consecutiveQuotaErrors >= MAX_CONSECUTIVE_QUOTA_ERRORS) {
        quotaAborted = true
        console.error(
          `[QUOTA_ABORT] 일일/할당량 초과 429가 연속 ${consecutiveQuotaErrors}회 발생해 나머지 처리를 즉시 중단합니다.`
        )
      }
      continue
    }
    consecutiveQuotaErrors = 0
    const rule = classifyRuleOnly(item)
    nextItems.push({
      ...item,
      license: 'KOGL_1_VERIFIED',
      category: rule.category,
      relevance: rule.relevance,
      subTag: rule.subTag,
    })
    continue
  }
  consecutiveQuotaErrors = 0

  const v = verifyBrief(aiRes.json, bodyText)
  if (v.ok) {
    aiVerified += 1
    checkedAdded += 1
    const base = {
      ...item,
      license: 'KOGL_1_VERIFIED',
      category: aiRes.json.category,
      relevance: aiRes.json.relevance,
      briefCheckedAt: todayKst,
    }
    if (aiRes.json.excludeReason) base.excludeReason = aiRes.json.excludeReason
    else delete base.excludeReason

    if (aiRes.json.relevance !== '제외' && aiRes.json.brief) {
      base.brief = {
        easyTitle: aiRes.json.brief.easyTitle.trim(),
        who: aiRes.json.brief.who.trim(),
        what: aiRes.json.brief.what.trim(),
        when: aiRes.json.brief.when.trim(),
      }
      base.briefVerified = true
    } else {
      delete base.brief
      delete base.briefVerified
    }
    nextItems.push(base)
    console.log(`[AI_OK] ${item.id} -> ${base.relevance} | ${base.category} | ${base.brief?.easyTitle || base.title.slice(0, 32)}`)
  } else {
    aiFailed += 1
    checkedAdded += 1
    console.error(`[VERIFY_FAIL] ${item.id}: ${v.reasons.join('; ')}`)
    const rule = classifyRuleOnly(item)
    nextItems.push({
      ...item,
      license: 'KOGL_1_VERIFIED',
      category: aiRes.json.category && ['의료·재활', '돌봄·활동지원', '주거·청약', '일자리·고용', '수당·생활지원', '정책·권익'].includes(aiRes.json.category) ? aiRes.json.category : rule.category,
      relevance: ['핵심생활', '정책동향', '제외'].includes(aiRes.json.relevance) ? aiRes.json.relevance : rule.relevance,
      ...(aiRes.json.excludeReason ? { excludeReason: aiRes.json.excludeReason } : {}),
      briefVerified: false,
      briefCheckedAt: todayKst,
    })
  }
}

const finalItems = markDuplicates(nextItems)
const errors = validateNews(finalItems)
if (errors.length) {
  console.error('validateNews 오류로 저장 중단:', errors.join('; '))
  process.exit(1)
}
if (finalItems.length !== prevItems.length) {
  console.error(`건수 불일치(${prevItems.length} -> ${finalItems.length})로 저장 중단`)
  process.exit(1)
}

const stats = { 핵심생활: 0, 정책동향: 0, 참고소식: 0, 제외: 0, 미분류: 0, AI브리핑: 0, 중복: 0 }
for (const it of finalItems) {
  stats[it.relevance || '미분류'] = (stats[it.relevance || '미분류'] || 0) + 1
  if (it.briefVerified === true && it.brief) stats.AI브리핑 += 1
  if (it.duplicateOf) stats.중복 += 1
}

const saved = !dryRun && checkedAdded > 0
if (saved) {
  await writeFile(NEWS_URL, `${JSON.stringify({ ...raw, briefUpdatedAt: todayKst, items: finalItems }, null, 2)}\n`, 'utf8')
} else if (!dryRun && checkedAdded === 0) {
  console.log('[SKIP_SAVE] 신규 처리 완료 0건으로 news.json 저장을 생략합니다.')
}

const statusLabel = dryRun ? 'DRY-RUN' : saved ? 'SAVED' : 'NO_CHANGES'
console.log(
  `\n완료(${statusLabel}${quotaAborted ? '/QUOTA_ABORT' : ''}) | 전체 ${finalItems.length}건 | 신규완료 ${checkedAdded} | AI호출 ${aiCalls}(통과 ${aiVerified}, 실패 ${aiFailed}) | 규칙 ${ruleCount} | 건너뜀 ${skipped}`
)
console.log('집계:', JSON.stringify(stats))
