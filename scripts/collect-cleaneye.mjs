// 클린아이(job.cleaneye.go.kr) 모집 중 공고 가운데 제목으로 장애인 전용이 드러난 것만 읽어 public/data/jobs.json 에 합친다. 키 불필요.
// 정중한 수집: 식별되는 User-Agent, 요청 사이 3초 쉼, 목록은 모집 중 전체(쪽 상한 80), 상세는 새 후보만(이미 저장된 공고는 다시 읽지 않는다).
// 실행: node scripts/collect-cleaneye.mjs
// 드라이런: CLEANEYE_OUT=<임시 파일 경로> 로 실행하면 jobs.json 을 건드리지 않고 임시 파일에만 쓴다.
// 어떤 오류가 나도 기존 jobs.json 은 건드리지 않고 정상 종료한다(전체 수집·배포를 막지 않는다).

import { readFile, writeFile } from 'node:fs/promises'
import { loadHideIds, filterHidden } from './ai-review-lib.mjs'
import { loadHolidays, jobCollectDecision, isForced } from './workday-lib.mjs'
import { writeCopy, cleanupCopies, copyUrl, COPY_DIR } from './cleaneye-copy-lib.mjs'
import { enqueueSave } from './review-lib.mjs'
import { normOrg, normTitle } from './dedupe-lib.mjs'
import {
  BASE, LIST_PATH, CODE_PATH, CLEANEYE_SOURCE,
  listForm, codeForm, parseList, codeMapOf, detailOf, codesOf, viewUrl, isCandidateTitle, classifyTitle, buildCleaneyeJob, mergeCleaneye,
} from './cleaneye-lib.mjs'

const UA = 'modupum-bot (+https://modupum.kr)'
const WAIT = 3000
const MAX_PAGES = 80
const MAX_DETAIL = Number(process.env.CLEANEYE_DETAIL_MAX || 40) // 실행당 상세 조회 상한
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
    // 혼합 후보(제목 애매): 상세를 읽지 않고 판정 대기열로 보낸다. 판정 전에는 노출하지 않는다.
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
    // 사본: 상세를 읽은 공고는 사본을 만들고 사본 주소를 url 로 쓴다(원문 주소는 originalUrl). 드라이런·쓰기 실패 시 원문 주소를 그대로 쓴다.
    job.originalUrl = viewUrl(row)
    if (html && job.disabledOnly && !DRY_OUT) {
      try {
        await writeCopy(COPY_ROOT, job, html)
        job.url = copyUrl(job.id)
        copied += 1
      } catch (e) {
        console.error(`클린아이 ${row.id}: 사본 저장 실패(원문 주소 사용): ${e.message}`)
      }
    } else if (html && job.disabledOnly) {
      copyable += 1
    }
    built.push(job)
  }
  if (skipped) console.log(`클린아이: 상세 상한(${MAX_DETAIL}건) 때문에 ${skipped}건은 다음 실행에서 읽습니다`)
  // 혼합 후보 중복: 같은 기관·정규화 제목·마감일이 이미 jobs.json 에 있으면 대기열에 넣지 않는다.
  const mixedDup = mixed.filter((m) => existing.some((e) => e?.source !== CLEANEYE_SOURCE && normOrg(e.org) === normOrg(m.org) && normTitle(e.title) === normTitle(m.title) && e.end === m.end))
  const mixedNew = mixed.filter((m) => !mixedDup.includes(m))
  if (!DRY_OUT && mixedNew.length) {
    try {
      const queued = await enqueueSave(mixedNew, today, rules)
      console.log(`클린아이 혼합 후보: 판정 대기열에 ${queued}건 추가(노출 안 함)`)
    } catch (e) {
      console.error(`클린아이 대기열 기록 실패(무시하고 계속): ${e.message}`)
    }
  }
  console.log(`클린아이 혼합 후보: ${mixed.length}건(기존과 중복 ${mixedDup.length}건 제외, 대기열 대상 ${mixedNew.length}건)`)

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
  const out = { ...data, updatedAt: stamp, cleaneyeCheckedAt: stamp, items: filterHidden(r.items, await loadHideIds()) }
  await writeFile(jobsUrl, `${JSON.stringify(out, null, 2)}\n`)
  console.log(`클린아이: 저장 완료(${r.added}건 추가)`)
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
