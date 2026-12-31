// 클린아이(job.cleaneye.go.kr) 모집 중 공고 가운데 제목으로 장애인 전용이 드러난 것만 읽어 public/data/jobs.json 에 합친다. 키 불필요.
// 정중한 수집: 식별되는 User-Agent, 요청 사이 3초 쉼, 목록은 모집 중 전체(쪽 상한 80), 상세는 새 후보만(이미 저장된 공고는 다시 읽지 않는다).
// 실행: node scripts/collect-cleaneye.mjs
// 드라이런: CLEANEYE_OUT=<임시 파일 경로> 로 실행하면 jobs.json 을 건드리지 않고 임시 파일에만 쓴다.
// 어떤 오류가 나도 기존 jobs.json 은 건드리지 않고 정상 종료한다(전체 수집·배포를 막지 않는다).

import { readFile, writeFile } from 'node:fs/promises'
import { loadHideIds, filterHidden } from './ai-review-lib.mjs'
import { applyHydrogenGate } from './hydrogen-gate.mjs'
import { loadHolidays, jobCollectDecision, isForced } from './workday-lib.mjs'
import { writeCopy, cleanupCopies, copyUrl, COPY_DIR } from './cleaneye-copy-lib.mjs'
import { enqueueSave } from './review-lib.mjs'
import { normOrg, normTitle } from './dedupe-lib.mjs'
import { findDedicated, findSuspect, needsFetch, pruneCache, isReadFailureState, buildSourceFingerprint, MIXED_RULE_VER, MAX_TRIES } from './mixed-lib.mjs'
import { judgeAttachFiles, fallbackExternalUrl } from './mixed-run.mjs'
import { contextOf } from './gpt-judge.mjs'
import {
  BASE, LIST_PATH, CODE_PATH, FILE_DOWNLOAD_PATH, CLEANEYE_SOURCE,
  listForm, codeForm, attachForm, parseList, parseAttachLinks, codeMapOf, detailOf, codesOf, detailTextForJudge,
  viewUrl, isCandidateTitle, isMixedAttachCandidate, classifyTitle, buildCleaneyeJob, buildCleaneyeMixedJob, mergeCleaneye,
} from './cleaneye-lib.mjs'

const UA = 'modupum-bot (+https://modupum.kr)'
const WAIT = Number(process.env.CLEANEYE_WAIT_MS ?? 3000)
const MAX_PAGES = 80
const MAX_DETAIL = Number(process.env.CLEANEYE_DETAIL_MAX || 40) // 실행당 상세 조회 상한
const MAX_MIXED_SCAN = Number(process.env.CLEANEYE_MIXED_MAX ?? 12) // 실행당 첨부 판정 상한(클린아이 속도 제한 회피)
const MIXED_BUDGET_MS = Number(process.env.CLEANEYE_MIXED_BUDGET_MIN ?? 5) * 60 * 1000
const PRIORITY_IDS = new Set(String(process.env.CLEANEYE_PRIORITY_IDS || '').split(',').map((s) => s.trim()).filter(Boolean))
const MAX_ATTACH_BYTES = 15 * 1024 * 1024
const MIXED_CACHE_FILE = process.env.CLEANEYE_MIXED_CACHE_FILE || new URL('./cleaneye-mixed-cache.json', import.meta.url)
const DRY_OUT = process.env.CLEANEYE_OUT || ''
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const rules = JSON.parse(await readFile(new URL('./keywords.json', import.meta.url), 'utf8'))
const kstNow = new Date(Date.now() + 9 * 3600 * 1000)
const today = kstNow.toISOString().slice(0, 10)
const jobsUrl = new URL('../public/data/jobs.json', import.meta.url)
const COPY_ROOT = new URL(`../public/${COPY_DIR}/`, import.meta.url) // 공고 사본(마감 후 자동 삭제)
let copied = 0
let copyable = 0

const baseHeaders = { 'User-Agent': UA, Referer: `${BASE}/user/ypRecruitment.do`, 'X-Requested-With': 'XMLHttpRequest' }

const fetchRetry = async (url, options = {}) => {
  let last
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const res = await fetch(url, { ...options, headers: { ...baseHeaders, ...(options.headers ?? {}) }, signal: AbortSignal.timeout(30000) })
      if (res.ok) return res
      last = new Error(`HTTP ${res.status}`)
      if (res.status < 500) break
    } catch (e) {
      last = e
    }
    if (attempt < 3) await sleep(attempt * 5000)
  }
  throw last
}

const FORM = { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' }

// 모집 중 공고를 쪽 단위로 모두 읽는다(목록이 빌 때까지, 쪽 상한 80).
const fetchAllRows = async () => {
  const rows = []
  let total = Infinity
  for (let page = 1; rows.length < total && page <= MAX_PAGES; page += 1) {
    const res = await fetchRetry(`${BASE}${LIST_PATH}`, { method: 'POST', body: listForm(page), headers: FORM })
    const json = await res.json()
    total = Number(json?.cnt ?? 0)
    if (!Array.isArray(json?.list) || json.list.length === 0) break
    rows.push(...parseList(json))
    await sleep(WAIT)
  }
  return { rows, total }
}

// 표시용 코드표(근무지·보수·채용구분). 실패하면 빈 표로 두고 이름만 비운다.
const fetchNames = async () => {
  const names = {}
  for (const [key, dtlCd] of [['workPlace', 'P000005'], ['yearincome', 'P000007'], ['employGb', 'P000004']]) {
    try {
      const res = await fetchRetry(`${BASE}${CODE_PATH}`, { method: 'POST', body: codeForm(dtlCd), headers: FORM })
      names[key] = codeMapOf(await res.json())
    } catch (e) {
      console.error(`클린아이 코드표 ${dtlCd} 읽기 실패(이름 없이 진행): ${e.message}`)
      names[key] = {}
    }
    await sleep(1500)
  }
  return names
}

// 사본: 상세를 읽은 공고는 사본을 만들고 사본 주소를 url 로 쓴다(원문 주소는 originalUrl). 드라이런·쓰기 실패 시 원문 주소를 그대로 쓴다.
const attachArchiveCopy = async (row, job, html) => {
  job.originalUrl = viewUrl(row)
  if (html && job.disabledOnly && !DRY_OUT) {
    try {
      await writeCopy(COPY_ROOT, job, html)
      job.url = copyUrl(job.id)
      copied += 1
    } catch (e) {
      console.error(`클린아이 ${job.id}: 사본 저장 실패(원문 주소 사용): ${e.message}`)
    }
  } else if (html && job.disabledOnly) {
    copyable += 1
  }
}

const readMixedCache = async () => {
  try {
    const c = JSON.parse(await readFile(MIXED_CACHE_FILE, 'utf8'))
    return c && typeof c === 'object' && c.items && typeof c.items === 'object' ? c.items : {}
  } catch {
    return {}
  }
}

const fetchCleaneyeAttach = async (att) => {
  try {
    const res = await fetchRetry(`${BASE}${FILE_DOWNLOAD_PATH}`, {
      method: 'POST',
      body: attachForm(att),
      headers: FORM,
    })
    if (Number(res.headers.get('content-length') || 0) > MAX_ATTACH_BYTES) return { error: '첨부가 너무 큼' }
    const buf = Buffer.from(await res.arrayBuffer())
    if (buf.length > MAX_ATTACH_BYTES) return { error: '첨부가 너무 큼' }
    return { buf, name: att.name }
  } catch (e) {
    const msg = String(e?.message ?? e)
    if (/\b429\b/.test(msg)) return { error: msg, halt: true }
    return { error: msg }
  }
}

async function main() {
  const data = JSON.parse(await readFile(jobsUrl, 'utf8'))
  const existing = Array.isArray(data.items) ? data.items : []
  const known = new Map(existing.filter((j) => j?.source === CLEANEYE_SOURCE).map((j) => [j.id, j]))

  if (!DRY_OUT) {
    const removed = await cleanupCopies(COPY_ROOT, today)
    if (removed.length) console.log(`클린아이 사본: 마감 지난 ${removed.length}건 삭제`)
  }
  const { rows, total } = await fetchAllRows()
  if (rows.length === 0) throw new Error('목록에서 공고를 읽지 못했습니다(화면 구조가 바뀌었을 수 있음)')
  const live = rows.filter((r) => r.end >= today)
  const candidates = live.filter((r) => isCandidateTitle(r.title, rules))
  console.log(`클린아이 목록: 모집 중 ${total}건 중 ${rows.length}건 읽음, 마감 전 ${live.length}건, 장애인 전용 제목 후보 ${candidates.length}건`)

  const built = []
  let detail = 0
  let skipped = 0
  let names = null
  const mixed = []
  for (const row of candidates) {
    // 혼합 후보(제목 애매): 우선 목록에 모아 두고, 아래 첨부 규칙 판정에서 먼저 본다.
    if (classifyTitle(row.title, rules) === 'mixed') {
      mixed.push({ id: row.id, title: row.title, org: row.org, url: viewUrl(row), start: row.start, end: row.end, source: CLEANEYE_SOURCE, disabledOnly: false })
      continue
    }
    const prev = known.get(row.id)
    if (prev && prev.end >= today) {
      built.push(prev)
      continue
    }
    if (detail >= MAX_DETAIL) {
      skipped += 1
      continue
    }
    detail += 1
    let d = {}
    let codes = {}
    let html = ''
    try {
      const res = await fetchRetry(viewUrl(row))
      html = await res.text()
      d = detailOf(html)
      codes = codesOf(html)
    } catch (e) {
      console.error(`클린아이 ${row.id}: 상세 읽기 실패(${e.message}). 목록 정보만으로 올립니다`)
    }
    await sleep(WAIT)
    if (!names) names = await fetchNames()
    const job = buildCleaneyeJob(row, { detail: d, codes, names: names ?? {} }, rules)
    await attachArchiveCopy(row, job, html)
    built.push(job)
  }
  if (skipped) console.log(`클린아이: 상세 상한(${MAX_DETAIL}건) 때문에 ${skipped}건은 다음 실행에서 읽습니다`)

  // 토큰 없는 첨부 판정: 제목에 장애인 전형이 없어도 본문·첨부(PDF·HWP·HWPX)에서 장애인 제한경쟁·전형을 찾는다.
  const mixedCache = pruneCache(await readMixedCache(), today)
  const mixedCands = live
    .filter((r) => isMixedAttachCandidate(r, existing, rules, today))
    .sort((a, b) => {
      const pa = PRIORITY_IDS.has(a.id) ? 1 : 0
      const pb = PRIORITY_IDS.has(b.id) ? 1 : 0
      if (pa !== pb) return pb - pa
      const ca = mixedCache[a.id]?.state === 'yes' ? 1 : 0
      const cb = mixedCache[b.id]?.state === 'yes' ? 1 : 0
      if (ca !== cb) return cb - ca
      const ma = classifyTitle(a.title, rules) === 'mixed' ? 1 : 0
      const mb = classifyTitle(b.title, rules) === 'mixed' ? 1 : 0
      if (ma !== mb) return mb - ma
      return (b.start || '').localeCompare(a.start || '') || b.id.localeCompare(a.id)
    })
  const mixedStats = { 후보: mixedCands.length, 확정: 0, 첨부확인: 0, 근거없음: 0, 글자없음: 0, 부분판독실패: 0, 미확인대기: 0, 검토대기: 0 }
  const mixedStarted = Date.now()
  let mixedFetched = 0
  let mixedFails = 0
  let mixedHalted = false
  for (const row of mixedCands) {
    const prev = known.get(row.id)
    if (prev && prev.end >= today && prev.mixed === true) {
      built.push(prev)
      if (!mixedCache[row.id]) {
        mixedCache[row.id] = { state: 'yes', evidence: prev.mixedEvidence, source: prev.mixedSource || '클린아이 첨부', end: row.end, tries: 0, checkedAt: today }
      }
      mixedStats.확정 += 1
      continue
    }
    let ce = mixedCache[row.id]
    const rowFp = buildSourceFingerprint({ title: row.title, end: row.end })
    const needConfirm = ce?.state === 'yes' || ce?.state === 'gptWait' || needsFetch(ce, { recheckStale: true, ruleVer: MIXED_RULE_VER, rowHasDisWord: /장애/.test(row.title), currentRowFingerprint: rowFp })
    if (needConfirm) {
      if (mixedHalted || mixedFetched >= MAX_MIXED_SCAN || Date.now() - mixedStarted > MIXED_BUDGET_MS) {
        mixedStats.미확인대기 += 1
        continue
      }
      let html = ''
      let d = {}
      let codes = {}
      try {
        const res = await fetchRetry(viewUrl(row))
        html = await res.text()
        d = detailOf(html)
        codes = codesOf(html)
      } catch (e) {
        const msg = String(e?.message ?? e)
        console.error(`클린아이 첨부 후보 ${row.id}: 상세 읽기 실패(${msg})`)
        mixedStats.미확인대기 += 1
        if (/\b429\b/.test(msg)) {
          mixedHalted = true
          console.error('클린아이 첨부 확인: 속도 제한(HTTP 429)으로 이번 실행의 새 확인을 멈춥니다')
          continue
        }
        mixedFails += 1
        if (mixedFails >= 3 && !mixedHalted) {
          mixedHalted = true
          console.error('클린아이 첨부 확인: 연속 실패로 이번 실행의 새 확인을 멈춥니다')
        }
        continue
      }
      mixedFails = 0
      mixedFetched += 1
      await sleep(WAIT)
      let verdict
      const detailText = detailTextForJudge(d)
      const attachLinks = parseAttachLinks(html)
      const fullFp = buildSourceFingerprint({ title: row.title, end: row.end, hires: d.채용인원, qual: detailText, files: attachLinks })
      const fpChanged = Boolean(ce?.fingerprint && ce.fingerprint !== fullFp && ce.excludeKind !== 'operator_excluded' && ce.excludeKind !== 'policy_excluded' && ce.hydrogen !== '제외')
      if (!fpChanged && ce?.state === 'yes' && (ce.gpt === '전용' || ce.hydrogen === '전용')) {
        verdict = { state: 'yes', evidence: ce.evidence, source: ce.source || '클린아이 첨부', ...(ce.gpt ? { gpt: ce.gpt } : {}), ...(ce.hydrogen ? { hydrogen: ce.hydrogen } : {}) }
      } else {
        const hit = findDedicated(detailText) ?? findSuspect(detailText)
        verdict = hit
          ? { state: 'yes', evidence: hit.evidence, source: '클린아이 공고 정보', context: contextOf(Object.entries(d).map(([k, v]) => `${k}: ${v}`).join('\n'), hit.evidence), ruleVer: MIXED_RULE_VER, hasDisWord: true }
          : await judgeAttachFiles(attachLinks, fetchCleaneyeAttach, { sleepMs: WAIT })
        if (verdict.state === 'halt') {
          mixedHalted = true
          mixedStats.미확인대기 += 1
          console.error(`클린아이 첨부 확인: 속도 제한(${verdict.why})으로 이번 실행의 새 확인을 멈춥니다`)
          continue
        }
        // 첨부가 없거나 글자 추출이 안 됐을 때 접수방법 칸 등에 적힌 외부 채용 주소 본문으로 폴백 판정(단, 실제 첨부가 판독 실패한 경우 외부 단순 'no'로 덮어쓰지 않음)
        if (isReadFailureState(verdict.state)) {
          const extUrlMatch = /https?:\/\/[^\s"'<>)\]）]+/.exec(detailText)
          if (extUrlMatch) {
            const extV = await fallbackExternalUrl(extUrlMatch[0])
            if (extV && (extV.state === 'yes' || extV.state === 'suspect' || attachLinks.length === 0)) {
              const { context: _c, ...restExt } = extV
              verdict = { ...restExt, ...(verdict.attachResults ? { attachResults: verdict.attachResults } : {}) }
            }
          }
        }
        mixedStats.첨부확인 += 1
      }
      const prevTries = fpChanged ? 0 : (ce?.tries ?? 0)
      const nextTries = isReadFailureState(verdict.state) ? prevTries + 1 : 0
      const disHint = Boolean(verdict.hasDisWord || /장애/.test(row.title) || /장애/.test(detailText) || classifyTitle(row.title, rules) === 'mixed')
      // 전체 판독 실패(noText)·핵심 첨부 부분 판독 실패(partialNoText)·부속서류만 판독(auxOnly) 시 조용히 버리지 않고 하이드로젠 시각 검수로 넘긴다.
      if (isReadFailureState(verdict.state) && nextTries >= MAX_TRIES && (attachLinks.length > 0 || disHint)) {
        const failKind = verdict.state
        verdict = {
          state: 'review',
          noTextReview: true,
          readFailureKind: failKind,
          evidence: `[첨부 판독 필요(${verdict.why || failKind}) — 하이드로젠 원문 직접 확인]`,
          source: verdict.why || '클린아이 첨부 판독 필요',
          title: row.title,
          why: `첨부 텍스트 추출 불가(${failKind}) — 하이드로젠 시각 검수 대기`,
          ruleVer: MIXED_RULE_VER,
          hasDisWord: true,
          ...(verdict.attachResults ? { attachResults: verdict.attachResults } : {}),
          ...(verdict.failedFiles ? { failedFiles: verdict.failedFiles } : {}),
        }
        console.log(`[하이드로젠 판독대기:${failKind}] ${row.id} ${row.title}`)
      }
      // 제목에는 없고 본문·첨부에서만 근거(또는 의심 후보)를 찾은 공고는 바로 올리지 않고 하이드로젠 검토 대기로 보낸다(GPT 미사용).
      if ((verdict.state === 'yes' || verdict.state === 'suspect') && !verdict.gpt && !verdict.hydrogen) {
        verdict = {
          state: 'review',
          evidence: verdict.evidence,
          source: verdict.source || '클린아이 첨부',
          title: row.title,
          why: '일일 하이드로젠 검토 대기',
          ruleVer: MIXED_RULE_VER,
          hasDisWord: true,
          ...(verdict.attachResults ? { attachResults: verdict.attachResults } : {}),
        }
        console.log(`[하이드로젠 대기] ${row.id} ${row.title}: ${verdict.evidence.slice(0, 60)}`)
      }
      ce = {
        ...verdict,
        ruleVer: MIXED_RULE_VER,
        hasDisWord: Boolean(disHint || verdict.state === 'review'),
        end: row.end,
        tries: isReadFailureState(verdict.state) ? nextTries : 0,
        checkedAt: today,
        rowFingerprint: rowFp,
        fingerprint: fullFp,
      }
      mixedCache[row.id] = ce
      if (ce.state === 'yes') {
        if (!names) names = await fetchNames()
        const job = buildCleaneyeMixedJob(row, { detail: d, codes, names: names ?? {} }, ce, rules)
        await attachArchiveCopy(row, job, html)
        built.push(job)
        mixedStats.확정 += 1
      } else if (ce.state === 'review') {
        mixedStats.검토대기 += 1
      } else if (ce.state === 'no') {
        mixedStats.근거없음 += 1
      } else if (ce.state === 'partialNoText' || ce.state === 'auxOnly') {
        mixedStats.부분판독실패 += 1
        mixedStats.글자없음 += 1
      } else {
        mixedStats.글자없음 += 1
      }
    } else if (ce?.state === 'review') {
      mixedStats.검토대기 += 1
    } else if (ce?.state === 'no') {
      mixedStats.근거없음 += 1
    } else if (ce?.state === 'partialNoText' || ce?.state === 'auxOnly') {
      mixedStats.부분판독실패 += 1
      mixedStats.글자없음 += 1
    } else {
      mixedStats.글자없음 += 1
    }
  }
  console.log(`클린아이 첨부 판정(토큰 없음): ${JSON.stringify(mixedStats)}`)
  if (!DRY_OUT || process.env.CLEANEYE_MIXED_CACHE_FILE) {
    await writeFile(MIXED_CACHE_FILE, `${JSON.stringify({ updatedAt: today, items: mixedCache }, null, 1)}\n`)
  }

  // 혼합 후보 중복: 같은 기관·정규화 제목·마감일이 이미 jobs.json 에 있거나 첨부 규칙에서 확정/제외 판정이 끝난 공고는 대기열에 넣지 않는다.
  const mixedDup = mixed.filter((m) => existing.some((e) => e?.source !== CLEANEYE_SOURCE && normOrg(e.org) === normOrg(m.org) && normTitle(e.title) === normTitle(m.title) && e.end === m.end))
  const mixedResolved = mixed.filter((m) => ['yes', 'no', 'review', 'gptWait'].includes(mixedCache[m.id]?.state))
  const mixedNew = mixed.filter((m) => !mixedDup.includes(m) && !mixedResolved.includes(m))
  if (!DRY_OUT && mixedNew.length) {
    try {
      const queued = await enqueueSave(mixedNew, today, rules)
      console.log(`클린아이 혼합 후보: 판정 대기열에 ${queued}건 추가(노출 안 함)`)
    } catch (e) {
      console.error(`클린아이 대기열 기록 실패(무시하고 계속): ${e.message}`)
    }
  }
  console.log(`클린아이 혼합 후보: ${mixed.length}건(중복 ${mixedDup.length}건·첨부판정 완료 ${mixedResolved.length}건 제외, 대기열 대상 ${mixedNew.length}건)`)

  const shown = built.filter((j) => j.disabledOnly === true && j.end >= today)
  const r = mergeCleaneye(existing, built, today)
  console.log(`클린아이: 상세 조회 ${detail}건 → 장애인 전용 ${shown.length}건 → 기존 공고와 중복 ${r.duplicates}건 제외 → 새로 추가 ${r.added}건`)
  console.log(DRY_OUT ? `클린아이 사본 가능(드라이런, 저장 안 함): ${copyable}건` : `클린아이 사본 저장: ${copied}건`)

  if (DRY_OUT) {
    const out = { sample: false, updatedAt: kstNow.toISOString().slice(0, 16).replace('T', ' '), items: r.items }
    await writeFile(DRY_OUT, `${JSON.stringify(out, null, 2)}\n`)
    console.log('드라이런: 임시 파일에만 저장했습니다(jobs.json 변경 없음)')
    return
  }

  const stamp = kstNow.toISOString().slice(0, 16).replace('T', ' ')
  const gated = await applyHydrogenGate(filterHidden(r.items, await loadHideIds()), { today })
  const out = { ...data, updatedAt: stamp, cleaneyeCheckedAt: stamp, items: gated.published }
  await writeFile(jobsUrl, `${JSON.stringify(out, null, 2)}\n`)
  console.log(`클린아이: 저장 완료(${r.added}건 중 즉시 반영, 하이드로젠 대기 ${gated.newlyHeld}건)`)
}

const decision = jobCollectDecision(today, await loadHolidays(), { force: isForced() })
if (!decision.collect && !DRY_OUT) {
  console.log(`클린아이 수집 건너뜀: ${today} ${decision.reason}. 기존 jobs.json 을 유지합니다`)
  process.exit(0)
}
console.log(`클린아이 수집: ${today} ${decision.reason}`)
try {
  await main()
} catch (e) {
  console.error(`클린아이 수집 실패(기존 데이터 유지): ${e.message}`)
}
