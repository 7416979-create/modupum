// 모두품 수집·검증 파이프라인 독립 감사 및 일주일 저녁 8시 전수 재확인 스크립트 (토큰 0원, 유료 API 미사용)
// - 수집처별 상태 분리 집계(게시/검수대기/판독실패/정책제외/운영자제외/일반탈락)
// - 위험군 우선 + 저위험군(무키워드) 무작위 표본 추출 (Codex 일요일 19시 독립 점검 연동용 근거 저장)
// - 전수 무결성 검사: 보류 공고 실노출 여부, 혼합공고 인원 오염, 정책 제외 유입, 부분판독 오탈락 확인
// - 이상 발견 시에만 add-notice.mjs --phone 알림 발송 (정상 시 알림 없음)
// 사용: node scripts/audit-pipeline.mjs [--live] [--notify] [--json]
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { activeCrossHoldIds, isPolicyExcludedJob } from './evidence-lib.mjs'
import { isReadFailureState, MIXED_RULE_VER } from './mixed-lib.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const REPO = path.resolve(here, '..')
const REPORT_DIR = 'C:\\Users\\A\\Desktop\\프로젝트관리\\projects\\2_모두품-사이트\\reports'
const NOTICE_CLI = 'C:\\Users\\A\\my-scheduler\\add-notice.mjs'
const SITE = 'https://modupum.kr'

const readJson = async (p, fallback) => {
  try {
    return JSON.parse((await readFile(p, 'utf8')).replace(/^\uFEFF/, ''))
  } catch {
    return fallback
  }
}

const kstToday = () => new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10)
const kstHm = () => new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(11, 16)

function pickAuditSamples(cacheItems, today, { maxHigh = 10, minLowRatio = 0.1, minLowCount = 5 } = {}) {
  const openNo = Object.entries(cacheItems || {})
    .filter(([, v]) => v && v.state === 'no' && (!v.end || v.end >= today) && v.excludeKind !== 'operator_excluded' && v.excludeKind !== 'policy_excluded')
    .map(([id, v]) => ({ id, ...v }))

  const highRisk = openNo
    .filter((x) => x.hasDisWord === true || x.hadPartialRisk === true || (x.ruleVer ?? 1) < MIXED_RULE_VER)
    .sort((a, b) => String(a.end || '').localeCompare(String(b.end || '')))
    .slice(0, maxHigh)

  const lowPool = openNo.filter((x) => x.hasDisWord === false && !x.hadPartialRisk && (x.ruleVer ?? 1) >= MIXED_RULE_VER)
  const lowTarget = Math.min(lowPool.length, Math.max(minLowCount, Math.ceil(lowPool.length * minLowRatio)))
  // 날짜+id 해시 기반 결정적 표본 추출(재현 가능하되 매일 다른 저위험군 표본 포함)
  const lowSample = [...lowPool]
    .sort((a, b) => {
      const ha = [...`${today}:${a.id}`].reduce((acc, c) => (acc * 31 + c.charCodeAt(0)) >>> 0, 7)
      const hb = [...`${today}:${b.id}`].reduce((acc, c) => (acc * 31 + c.charCodeAt(0)) >>> 0, 7)
      return ha - hb
    })
    .slice(0, lowTarget)

  return {
    openNoCount: openNo.length,
    highRiskCount: openNo.filter((x) => x.hasDisWord === true || x.hadPartialRisk === true || (x.ruleVer ?? 1) < MIXED_RULE_VER).length,
    highRiskSample: highRisk.map((x) => ({ id: x.id, end: x.end, ruleVer: x.ruleVer ?? 1, hasDisWord: Boolean(x.hasDisWord), hydrogen: x.hydrogen || null })),
    lowRiskSample: lowSample.map((x) => ({ id: x.id, end: x.end, ruleVer: x.ruleVer ?? 1 })),
  }
}

function summarizeCache(items, today) {
  const counts = {
    totalOpen: 0,
    yes: 0,
    suspectOrReview: 0,
    noText: 0,
    partialNoText: 0,
    auxOnly: 0,
    policyExcluded: 0,
    operatorExcluded: 0,
    no: 0,
    staleRuleVer: 0,
  }
  for (const v of Object.values(items || {})) {
    if (!v || (v.end && v.end < today)) continue
    counts.totalOpen += 1
    if (v.excludeKind === 'operator_excluded') { counts.operatorExcluded += 1; continue }
    if (v.excludeKind === 'policy_excluded' || v.state === 'excluded' || v.hydrogen === '제외') { counts.policyExcluded += 1; continue }
    if (v.state === 'yes') counts.yes += 1
    else if (v.state === 'suspect' || v.state === 'review') counts.suspectOrReview += 1
    else if (v.state === 'partialNoText') counts.partialNoText += 1
    else if (v.state === 'auxOnly') counts.auxOnly += 1
    else if (v.state === 'noText') counts.noText += 1
    else if (v.state === 'no') {
      counts.no += 1
      if ((v.ruleVer ?? 1) < MIXED_RULE_VER) counts.staleRuleVer += 1
    }
  }
  return counts
}

export async function runAudit({ live = false } = {}) {
  const today = kstToday()
  const hm = kstHm()
  const [jobsDoc, alioCache, cleaneyeCache, pendingDoc, hideDoc, holdsDoc, heldDoc] = await Promise.all([
    readJson(path.join(REPO, 'public/data/jobs.json'), { items: [] }),
    readJson(path.join(REPO, 'scripts/mixed-cache.json'), { items: {} }),
    readJson(path.join(REPO, 'scripts/cleaneye-mixed-cache.json'), { items: {} }),
    readJson(path.join(REPO, 'scripts/hydrogen-pending.json'), { items: [] }),
    readJson(path.join(REPO, 'scripts/ai-review-hide.json'), { items: [] }),
    readJson(path.join(REPO, 'scripts/cross-review-holds.json'), { items: {} }),
    readJson(path.join(REPO, 'scripts/evidence-held.json'), { items: [] }),
  ])

  const jobs = Array.isArray(jobsDoc?.items) ? jobsDoc.items : []
  const crossHoldIds = activeCrossHoldIds(holdsDoc, today)
  const hideIds = new Set((hideDoc?.items || []).map((x) => x.id).filter(Boolean))
  const issues = []

  // 1. jobs.json 무결성 전수 검사
  for (const j of jobs) {
    if (crossHoldIds.has(j.id)) issues.push(`보류 공고 jobs.json 노출: ${j.id} (${j.org})`)
    if (hideIds.has(j.id)) issues.push(`숨김 공고 jobs.json 노출: ${j.id} (${j.org})`)
    if (isPolicyExcludedJob(j)) issues.push(`정책 제외 대상 jobs.json 노출: ${j.id} (${j.org} - ${j.title})`)
    if (j.mixed === true && j.disabledHires === undefined && !j.mixedSliced && typeof j.hires === 'number' && j.hires > 0) {
      issues.push(`혼합공고 전체인원 혼입 의심: ${j.id} (hires=${j.hires}, disabledHires 미분리)`)
    }
  }

  // 2. 부분 판독 실패가 'no'로 잘못 저장된 캐시 검사
  for (const [srcName, cacheObj] of [['alio', alioCache], ['cleaneye', cleaneyeCache]]) {
    for (const [id, v] of Object.entries(cacheObj?.items || {})) {
      if (!v || (v.end && v.end < today)) continue
      if (v.state === 'no' && Array.isArray(v.attachResults) && v.attachResults.length > 0) {
        const coreOk = v.attachResults.some((a) => a.ok && (a.role === 'core' || a.role === 'other'))
        const coreFail = v.attachResults.some((a) => !a.ok && (a.role === 'core' || a.role === 'other'))
        if (coreFail || !coreOk) {
          issues.push(`${srcName} 캐시 부분판독 오탈락 의심: ${id} (state=no이나 핵심첨부 미확인)`)
        }
      }
      if (isReadFailureState(v.state) && (v.tries ?? 0) >= 3 && !v.noTextReview && (v.ruleVer ?? 1) >= MIXED_RULE_VER && (v.hasDisWord || v.attachResults?.length)) {
        issues.push(`${srcName} 판독실패 미이관: ${id} (state=${v.state}, tries=${v.tries})`)
      }
    }
  }

  // 3. 실운영 사이트 URL 검증 (--live)
  const liveChecks = []
  if (live) {
    for (const hid of crossHoldIds) {
      if (hid.startsWith('gojobs-')) {
        const sn = hid.slice(7)
        const u = `${SITE}/gojobs/${sn}/`
        try {
          const r = await fetch(u, { signal: AbortSignal.timeout(10000) })
          liveChecks.push({ url: u, status: r.status })
          if (r.status === 200) issues.push(`실운영 보류 사본 200 노출: ${u}`)
        } catch (e) {
          liveChecks.push({ url: u, error: e.message })
        }
      }
    }
    try {
      const sr = await fetch(`${SITE}/sitemap.xml?t=${Date.now()}`, { signal: AbortSignal.timeout(10000) })
      if (sr.ok) {
        const xml = await sr.text()
        for (const hid of crossHoldIds) {
          const sn = hid.startsWith('gojobs-') ? hid.slice(7) : hid
          if (xml.includes(`/${sn}/`) || xml.includes(`/${hid}/`)) {
            issues.push(`실운영 sitemap.xml 에 보류 공고 포함: ${hid}`)
          }
        }
      }
    } catch (e) {
      liveChecks.push({ url: `${SITE}/sitemap.xml`, error: e.message })
    }
    try {
      const jr = await fetch(`${SITE}/data/jobs.json?t=${Date.now()}`, { signal: AbortSignal.timeout(10000) })
      if (jr.ok) {
        const jlive = await jr.json()
        const liveIds = new Set((jlive.items || []).map((x) => x.id))
        for (const hid of crossHoldIds) {
          if (liveIds.has(hid)) issues.push(`실운영 jobs.json 에 보류 공고 노출: ${hid}`)
        }
      }
    } catch (e) {
      liveChecks.push({ url: `${SITE}/data/jobs.json`, error: e.message })
    }
  }

  // 4. 수집처별 상태 분리 집계 및 독립 표본
  const alioSummary = summarizeCache(alioCache?.items, today)
  const cleaneyeSummary = summarizeCache(cleaneyeCache?.items, today)
  const alioSamples = pickAuditSamples(alioCache?.items, today)
  const cleaneyeSamples = pickAuditSamples(cleaneyeCache?.items, today)

  const report = {
    ok: issues.length === 0,
    date: today,
    hm,
    publishedCount: jobs.length,
    pendingCount: (pendingDoc?.items || []).length,
    evidenceHeldCount: (heldDoc?.items || []).length,
    crossHoldCount: crossHoldIds.size,
    alio: alioSummary,
    cleaneye: cleaneyeSummary,
    samples: { alio: alioSamples, cleaneye: cleaneyeSamples },
    liveChecks,
    issues,
    note: '보류 0건은 누락 0건이 아니며, 미검증(staleRuleVer·미확인대기·판독실패) 범위를 분리 집계합니다.',
  }
  return report
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const live = process.argv.includes('--live')
  const notify = process.argv.includes('--notify')
  const asJson = process.argv.includes('--json')
  const rep = await runAudit({ live })

  await mkdir(REPORT_DIR, { recursive: true })
  const mdPath = path.join(REPORT_DIR, `pipeline_audit_${rep.date}.md`)
  const md = [
    `# 모두품 파이프라인 독립 감사 보고 (${rep.date} ${rep.hm} KST)`,
    ``,
    `- **상태:** ${rep.ok ? '이상 없음 (정상)' : `이상 ${rep.issues.length}건 감지`}`,
    `- **공개 공고:** ${rep.publishedCount}건 | **하이드로젠 대기:** ${rep.pendingCount}건 | **근거 보류:** ${rep.evidenceHeldCount}건 | **교차검수 보류:** ${rep.crossHoldCount}건`,
    `- **ALIO 혼합 캐시(마감 전 ${rep.alio.totalOpen}건):** 확정 ${rep.alio.yes} / 의심 ${rep.alio.suspectOrReview} / 판독실패(noText=${rep.alio.noText}, partial=${rep.alio.partialNoText}, auxOnly=${rep.alio.auxOnly}) / 정책제외 ${rep.alio.policyExcluded} / 운영자제외 ${rep.alio.operatorExcluded} / 일반탈락 ${rep.alio.no} (구버전 대기 ${rep.alio.staleRuleVer})`,
    `- **클린아이 혼합 캐시(마감 전 ${rep.cleaneye.totalOpen}건):** 확정 ${rep.cleaneye.yes} / 검수대기 ${rep.cleaneye.suspectOrReview} / 판독실패(noText=${rep.cleaneye.noText}, partial=${rep.cleaneye.partialNoText}, auxOnly=${rep.cleaneye.auxOnly}) / 정책제외 ${rep.cleaneye.policyExcluded} / 일반탈락 ${rep.cleaneye.no} (구버전 대기 ${rep.cleaneye.staleRuleVer})`,
    `- **독립 검증 표본:** ALIO 위험군 ${rep.samples.alio.highRiskSample.length}건 + 저위험 표본 ${rep.samples.alio.lowRiskSample.length}건 / 클린아이 위험군 ${rep.samples.cleaneye.highRiskSample.length}건 + 저위험 표본 ${rep.samples.cleaneye.lowRiskSample.length}건`,
    ...(rep.issues.length ? ['', '## 감지된 이상 항목', ...rep.issues.map((x) => `- ${x}`)] : []),
    '',
    '```json',
    JSON.stringify(rep.samples, null, 2),
    '```',
    '',
  ].join('\n')
  await writeFile(mdPath, md, 'utf8')

  if (notify && !rep.ok && existsSync(NOTICE_CLI)) {
    const msg = `[모두품 20시 전수재확인 이상 ${rep.issues.length}건] ${rep.issues[0].slice(0, 120)}`
    try {
      execFileSync(process.execPath, [NOTICE_CLI, msg, '--phone'], { stdio: 'ignore', windowsHide: true, timeout: 15000 })
    } catch {}
  }

  if (asJson) console.log(JSON.stringify(rep, null, 2))
  else console.log(`[감사] ${rep.date} ${rep.hm} | 이상=${rep.issues.length}건 | 공개=${rep.publishedCount} | ALIO탈락=${rep.alio.no}(구버전=${rep.alio.staleRuleVer}) | 클린아이탈락=${rep.cleaneye.no}(구버전=${rep.cleaneye.staleRuleVer})`)
  if (!rep.ok) process.exitCode = 1
}
