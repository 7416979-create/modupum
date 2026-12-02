// 클린아이(job.cleaneye.go.kr, 공공기관 채용정보 Cleaneye Job+)의 모집 중 공고를 화면용 데이터로 바꾼다. 키 불필요.
// 목록: POST /user/selectYpRecruitment.do (status=709001 은 모집 중). 상세: GET /user/ypCareersData.do (원문 링크로도 쓴다).
// 장애인 전용 판정은 '제목' 기준이다. 클린아이 상세에는 장애인 제한을 나타내는 항목이 없다(모집분야 코드는 직무 분야,
// 지역제한은 지역 조건, 공고문 본문은 첨부 파일에만 있다). 제목에 장애인 전용 표현이 있을 때만 노출하고,
// 우대·가점 문구만 있는 제목과 제목에 장애 표기가 없는 혼합 공고는 노출하지 않는다(혼합 공고는 공공데이터(잡알리오) 쪽 판정이 담당).
// 상세와 코드표는 표시용(근무지·보수·채용인원)에만 쓴다.

import { findDedicated, titleOk } from './mixed-lib.mjs'
import { dedupeJobs, normOrg, normTitle } from './dedupe-lib.mjs'

export const CLEANEYE_SOURCE = '클린아이'
export const CLEANEYE_SOURCE_LABEL = '클린아이(공공기관 채용정보)'
export const BASE = 'https://job.cleaneye.go.kr'
export const OPEN_STATUS = '709001' // 목록 검색의 '모집 중' 값(2026-12-02 확인: 491건)
export const LIST_PATH = '/user/selectYpRecruitment.do'
export const VIEW_PATH = '/user/ypCareersData.do'
export const CODE_PATH = '/common/selectAdminCode.do'

// 목록 한 쪽은 10건. 화면과 같은 조건 값을 모두 보낸다(빈 값).
export const listForm = (pageIndex) =>
  new URLSearchParams({
    pageIndex: String(pageIndex),
    status: OPEN_STATUS,
    entRecruitList: '',
    localYnList: '',
    specialItemList: '',
    jobTypeList: '',
    employGbList: '',
    workPlaceList: '',
    officeHoursList: '',
    reManYnList: '',
    entGbList: '',
    entKindList: '',
    yearincome: '',
    pubDate: '',
    pubEndDate: '',
    entName: '',
  })

// 코드표 요청(근무지 P000005, 보수 P000007, 채용구분 P000004)
export const codeForm = (dtlCd) =>
  new URLSearchParams({ gubun: '2', dtlCd, all: '', remark1: '', remark2: '', remark3: '', remark4: '', remark5: '', remark6: '' })

export const viewUrl = (row) =>
  `${BASE}${VIEW_PATH}?empyear=${encodeURIComponent(row.empyear)}&ypEntId=${encodeURIComponent(row.ypEntId)}&entSeq=${encodeURIComponent(row.entSeq)}`

const ymd = /^\d{4}-\d{2}-\d{2}$/

// 목록 응답(JSON) → 행. 마감일이 없거나 형식이 다르면 버린다.
export const parseList = (json) => {
  const list = Array.isArray(json?.list) ? json.list : []
  const rows = []
  for (const r of list) {
    if (!r?.ypEntId || !r.entSeq || !r.empyear || !r.entTitle) continue
    const end = String(r.pubEndDate ?? '')
    if (!ymd.test(end)) continue
    // 원자료 오타(예: 2024년 공고의 마감 2400-03-19)를 거른다. 마감 연도는 채용연도 다음 해를 넘지 않는다.
    if (Number(end.slice(0, 4)) > Number(r.empyear) + 1) continue
    rows.push({
      id: `cleaneye-${r.empyear}-${r.ypEntId}-${r.entSeq}`,
      empyear: String(r.empyear),
      ypEntId: String(r.ypEntId),
      entSeq: String(r.entSeq),
      org: String(r.entName ?? '').trim(),
      title: String(r.entTitle).replace(/\s+/g, ' ').trim(),
      start: ymd.test(String(r.pubDate ?? '')) ? String(r.pubDate) : '',
      end,
    })
  }
  return rows
}

// 코드표 응답 → { 코드: 이름 }
export const codeMapOf = (json) => {
  const list = Array.isArray(json) ? json : Array.isArray(json?.data) ? json.data : Array.isArray(json?.list) ? json.list : []
  return Object.fromEntries(list.filter((x) => x?.code).map((x) => [String(x.code), String(x.codenm ?? '')]))
}

const ENT = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&nbsp;': ' ' }
const decode = (s) => String(s ?? '').replace(/&[a-z#0-9]+;/gi, (e) => ENT[e.toLowerCase()] ?? ' ')
const clean = (s) => decode(String(s ?? '').replace(/<!--[\s\S]*?-->/g, ' ').replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim()

// 상세 화면의 '항목명 → 값' 쌍(dt/dd 에 글이 적힌 것만: 채용인원 등). 같은 항목이 여러 번 나오면 처음 값만 쓴다.
export const detailOf = (html) => {
  const out = {}
  for (const m of String(html ?? '').matchAll(/<dt[^>]*>([\s\S]*?)<\/dt>\s*<dd[^>]*>([\s\S]*?)<\/dd>/g)) {
    const label = clean(m[1]).replace(/\s+/g, '')
    if (!label || out[label] !== undefined) continue
    out[label] = clean(m[2])
  }
  return out
}

// 상세 화면 스크립트가 넣는 코드 값(예: var workPlace = '704011';). 이름은 코드표로 바꾼다.
export const codesOf = (html) => {
  const out = {}
  for (const m of String(html ?? '').matchAll(/var\s+(workPlace|yearincome|employGb)\s*=\s*'([^']*)'/g)) {
    if (out[m[1]] === undefined) out[m[1]] = m[2]
  }
  return out
}

const TITLE_DISABLED = (title, rules) =>
  (rules.제목_필수 ?? []).every((w) => title.includes(w)) && !(rules.제목_제외 ?? []).some((w) => title.includes(w))

// 제목만으로 장애인 전용인지 본다. 우대·가점 문구는 findDedicated 가 빼고, 전용 표현은 keywords.json 목록도 쓴다.
export const isDisabledTitle = (title, rules) => {
  if (!TITLE_DISABLED(title, rules) || !titleOk(title)) return false
  if ((rules.전용으로_보는_표현 ?? []).some((w) => title.includes(w))) return true
  return Boolean(findDedicated(title))
}

// 제목 기준 분류. none: 장애 표기 없음 / skip: 우대·합격 글, 장애인 시설·직무(복지관 사회복지사, 장애인체육 선수 등) /
// disabled: 장애인 대상이 제목에 드러남(제한·전용·구분·전형, 장애인 계약직·청년인턴·일자리 등) / mixed: 애매함(슬래시·괄호 표기, 장애인 단독 표기 등) → 판정 대기열로 보내고 노출 안 함.
const DISABLED_EXTRA = /장애인\s*(계약직|청년인턴|일자리|무기계약|체험형|공무직)|장애인\s*(체육\s*)?([가-힣]+\s*)?선수/
const FACILITY_JOB = /장애인\s*(복지관|종합복지관|체육|복지시설|거주시설|직업재활시설|주간이용시설|시설)/
export const classifyTitle = (title, rules) => {
  const t = String(title ?? '')
  if (!/장애/.test(t)) return 'none'
  if (!titleOk(t)) return 'skip'
  if (isDisabledTitle(t, rules) || DISABLED_EXTRA.test(t)) return 'disabled'
  if (FACILITY_JOB.test(t)) return 'skip'
  return 'mixed'
}

// 제목 후보: 장애 표기가 있고 제외가 아닌 공고(전용 또는 혼합 후보). 상세는 전용 후보에만 읽는다.
export const isCandidateTitle = (title, rules) => ['disabled', 'mixed'].includes(classifyTitle(title, rules))

// 근무지 이름('충청북도 청주시 …') → 시·도 + 시·군·구
export const regionOf = (workPlace) => String(workPlace ?? '').split(' ').filter(Boolean).slice(0, 2).join(' ').slice(0, 30)

// 채용인원('3명', '2명 이내') → 숫자. 없으면 null.
export const hiresOf = (text) => {
  const m = /\d+/.exec(String(text ?? '').replace(/,/g, ''))
  return m ? Number(m[0]) : null
}

// 공고 1건을 jobs.json 스키마로 만든다. detail(dt/dd 값), codes(코드값), names(코드표 {근무지, 보수, 채용구분}) 는 없어도 된다.
export const buildCleaneyeJob = (row, { detail = {}, codes = {}, names = {} } = {}, rules) => {
  const disabledOnly = classifyTitle(row.title, rules) === 'disabled'
  const hit = disabledOnly ? findDedicated(row.title) : null
  return {
    id: row.id,
    title: row.title,
    org: row.org,
    region: regionOf(names.workPlace?.[codes.workPlace]),
    hires: hiresOf(detail.채용인원),
    start: row.start,
    end: row.end,
    url: viewUrl(row),
    disabledOnly,
    disabledEvidence: disabledOnly ? (hit?.evidence || row.title.slice(0, 60)) : '',
    orgType: '공공기관',
    source: CLEANEYE_SOURCE,
    sourceLabel: CLEANEYE_SOURCE_LABEL,
    pay: names.yearincome?.[codes.yearincome] || '',
    employType: names.employGb?.[codes.employGb] || '',
    notes: [],
  }
}

// 클린아이 목록을 jobs.json 에 합친다. 나라일터·공공데이터(잡알리오) 공고와 같은 공고(기관+정규화 제목+마감일, 같은 원문 주소)는 이미 있는 쪽을 남긴다.
export const mergeCleaneye = (existing, cleaneyeJobs, today) => {
  const base = existing.filter((j) => j?.source !== CLEANEYE_SOURCE)
  const shown = cleaneyeJobs.filter((j) => j.end && j.end >= today && j.disabledOnly === true)
  const keyOf = (j) => `${normOrg(j.org)}|${normTitle(j.title)}|${j.end ?? ''}`
  const baseKeys = new Set(base.map(keyOf))
  const baseUrls = new Set(base.filter((j) => j.url).map((j) => String(j.url).trim()))
  const notDup = shown.filter((j) => !baseKeys.has(keyOf(j)) && !baseUrls.has(String(j.url).trim()))
  // 클린아이 안에서도 같은 공고가 두 번 오면 하나만 남긴다.
  const { items: added } = dedupeJobs(notDup)
  const merged = [...base, ...added].sort((a, b) => (a.end < b.end ? -1 : a.end > b.end ? 1 : 0))
  return { items: merged, added: added.length, duplicates: shown.length - added.length }
}
