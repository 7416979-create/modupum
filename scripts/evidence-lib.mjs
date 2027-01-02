// 근거 검문(12-25): 장애인 전용·분리 모집 근거가 확인된 공고만 게시한다. 근거가 없거나 애매하면 보류(기본값 = 게시 안 함).
// 인정: ① 제목의 분명한 표현 ② 원문에서 뽑은 근거 문장의 분명한 표현 ③ 근거 장부(scripts/evidence.json: 코드가 원문 대조했거나 대표님이 승인).
// 인정 안 함: 우대·가점, 증빙서류 안내, 고용공단 자동 태그 '[장애인만 채용]'(본문), 이전·다음 게시물 제목, 서식의 '예)' 문장, AI 의견.
import { readFileSync } from 'node:fs'

const KEAD_TAG = /\[\s*(?:여성|남성)?\s*장애인\s*만?\s*채용\s*\]/g
const NAV = /(?:이전|다음)\s*게시물\s*-\s*[^\n]*/g
const STRONG = new RegExp([
  '장애(?:인)?\\s*(?:특별\\s*|제한\\s*|구분\\s*|별도\\s*)?전형',
  '장애인\\s*전용',
  '장애(?:인)?\\s*(?:제한\\s*(?:경쟁|채용|모집)|특별\\s*(?:채용|모집)|구분\\s*모집|별도\\s*(?:채용|모집))',
  '제한\\s*(?:경쟁|채용|모집)[^.\\n]{0,15}장애',
  '장애인\\s*제한(?=\\s*[)\\]）]|$)',
  '장애인만\\s*(?:응시|지원|채용|모집|가능)',
  '장애인에게만',
  '장애인(?:으로|에)\\s*(?:응시\\s*)?(?:자격을?\\s*)?한정',
  '장애인인\\s*자(?![가-힣])',
  '(?:국가\\s*)?등록\\s*장애인\\s*(?:해당자|에\\s*해당하는\\s*자)',
  '장애인에\\s*한(?:함|하여|해|정)',
  '장애인을?\\s*대상으로\\s*(?:한\\s*)?(?:채용|모집)',
  '\\d+\\s*명\\s*(?:\\([^)]*)?장애인\\s*(?:채용|모집)',
  '(?:지원|응시)\\s*자격\\s*[:：][^.\\n]{0,60}장애인',
  '[(\\[（]\\s*(?:중증\\s*|경증\\s*)?장애(?:인)?\\s*[)\\]）/,·]',
  '[가-힣A-Za-z0-9]\\s*[-–_]\\s*(?:중증\\s*|경증\\s*)?장애인\\s*(?=[)\\]）/,·\\s]|$)',
].join('|'))
// 제목에서만 인정하는 표현. 장애인을 '돕는' 일자리(활동지원사·콜택시·전담인력)는 제외한다.
const TITLE_ONLY = /장애인\s*(?:채용|근로자|(?:청년|체험형)?\s*인턴|(?:체육)?선수|일자리\s*참여)|[-–_]\s*장애인\s*(?=[(（]|$)/
const HELPER = /전담\s*인력|지원사|담당자|도우미|보조인|활동\s*지원|콜택시|이동\s*지원|비장애인/
const PREFERENCE = /우대|가점|가산/

export const textEvidence = (value) => {
  const lines = String(value ?? '').normalize('NFKC').replace(NAV, ' ').replace(KEAD_TAG, ' ').split(/\n+/)
  for (const raw of lines) {
    const line = raw.replace(/\s+/g, ' ').trim()
    if (!line || /^[-·•※○▸\s]*예\s*[)）:]/.test(line)) continue
    if (!STRONG.test(line)) continue
    if (PREFERENCE.test(line) && !/제한\s*(?:경쟁|채용|모집)|장애인만/.test(line)) continue
    return line.slice(0, 120)
  }
  return ''
}

export const titleEvidence = (title) => {
  const t = String(title ?? '').normalize('NFKC').replace(/비장애인/g, ' ')
  if (PREFERENCE.test(t) || HELPER.test(t)) return ''
  return STRONG.test(t) || TITLE_ONLY.test(t) ? t.slice(0, 120) : ''
}

// 게시해도 되는 근거를 돌려준다. 없으면 null.
export const evidenceFor = (job, ledger = {}) => {
  const entry = ledger[job.id]
  if (entry?.by === 'user') return { from: '대표님 승인', quote: entry.quote || '' }
  if (entry?.quote && textEvidence(entry.quote)) return { from: '근거 장부', quote: entry.quote }
  if (titleEvidence(job.title)) return { from: '제목', quote: titleEvidence(job.title) }
  // 손으로 넣는 공고(manual-)의 저장 문장은 원문 대조를 거치지 않았으므로 장부에 있어야 한다.
  for (const key of String(job.id).startsWith('manual-') ? [] : ['disabledEvidence', 'mixedEvidence']) {
    const hit = textEvidence(job[key])
    if (hit) return { from: '원문 근거', quote: hit }
  }
  return null
}

// 화면에 보여 줄 근거 한 줄. 확인한 날짜는 기록이 없는 공고가 많아 쓰지 않는다.
export const basisText = (job, ledger = {}) => {
  const e = evidenceFor(job, ledger)
  if (!e) return ''
  if (e.from === '제목') return '공고 제목에 장애인 대상이라고 적혀 있어요.'
  const quote = String(e.quote).replace(/[\w.+-]+@[\w.-]+/g, '').replace(/★[^★]*★/g, '').replace(/^[\s\-·•※○❍▸]+/, '').replace(/\s+/g, ' ').trim()
  return quote ? `공고에 적힌 글: "${quote}"` : ''
}

// 청소·미화 직종은 올리지 않는다(대표님 결정 12-25). 직무 이름을 적는 칸만 보고, 다른 직무가 함께 있으면 남긴다.
const CLEANING = /청소(?!년)|미화|환경\s*정비|환경\s*관리원|환경\s*공무(?:관|직)/
const OTHER_WORK = /사무|행정|서무|민원|회계|안내|경비|당직|조리|급식|운전|상담|도서|사서|체육|전산|포장|배송|연구|기술|기계|전기|간호|의료|복지/
const cleaningOnly = (s) => CLEANING.test(s) && !OTHER_WORK.test(s)
// 규칙을 만들기 전에 이미 올라가 있던 예외 중 대표님이 제외 확정한 환경정비(cleaneye-2027-2021000007-000001)와 광주고등법원 환경관리원(kead-218521)은 제외한다(12-31, 01-02).
const CLEANING_EXEMPT = new Set(['manual-guriyouth-2026-149', 'gojobs-402468', 'gojobs-402427', 'gojobs-402203'])

export const isCleaningJob = (job) => {
  if (CLEANING_EXEMPT.has(job?.id)) return false
  const fields = Array.isArray(job?.mixedFields) ? job.mixedFields.filter(Boolean) : []
  if (fields.length) return fields.every((f) => cleaningOnly(String(f)))
  return [job?.title, job?.easy?.무슨일고용, job?.disabledEvidence, job?.mixedEvidence].some((s) => s && cleaningOnly(String(s)))
}

// 장애인표준사업장(일반·자회사형·컨소시엄형·지분투자형)은 올리지 않는다(대표님 결정 12-30).
// 단, 공공기관 구매담당 직무 설명의 '표준사업장 생산품 우선구매' 같은 업무 문구는 오탐하지 않는다.
// 명단이 사라졌을 때 차단을 조용히 해제하지 않는다. 기존 배포본을 유지한다.
const STD_DATA = JSON.parse(readFileSync(new URL('./standard-workplaces.json', import.meta.url), 'utf8'))
const STD_NAMES = new Set(STD_DATA.names)
const STD_EXACT_CORP = new Set(STD_DATA.exactCorpNames)
if (!STD_NAMES.size || !STD_EXACT_CORP.size) throw new Error('표준사업장 인증 명단을 확인하세요.')
const STD_BOILERPLATE = /(?:장애인\s*)?표준\s*사업장\s*(?:생산품|물품|제품|우선\s*구매|구매\s*실적|지원\s*사업|현황)/g
const STD_WORKPLACE_RE = /(?:장애인\s*)?표준\s*사업장|(?:자회사|컨소시엄|지분\s*투자)형\s*(?:장애인\s*)?표준/
const CORP_WORDS_RE = /주식회사|유한책임회사|유한회사|사단법인|재단법인|사회적협동조합|협동조합|농업회사법인|영농조합법인|의료법인|사회복지법인|합자회사|합명회사|㈜|\(주\)|\(사\)|\(재\)|\(유\)|\(의\)|\(복\)/g
const PUBLIC_GUARD_RE = /(?:공사|공단|연구원|진흥원|시청|군청|구청|도청|교육청|대학교|대학병원|의료원|보건소|우체국|경찰|법원|검찰|도서관|박물관|과학관|위원회|관리원|개발원|요양원|적십자사)$/

const stripTrailingAlias = (s) => String(s ?? '').trim().replace(/\([A-Za-z0-9&\s.,\-]+\)$/, '').trim()
const normStdBase = (s) => stripTrailingAlias(s).replace(CORP_WORDS_RE, ' ').replace(/[^0-9a-zA-Z가-힣]/g, '').toLowerCase()
const normStdExact = (s) =>
  stripTrailingAlias(s)
    .replace(/㈜|\(주\)/g, '주식회사')
    .replace(/\(사\)/g, '사단법인')
    .replace(/\(재\)/g, '재단법인')
    .replace(/\(유\)/g, '유한회사')
    .replace(/[^0-9a-zA-Z가-힣]/g, '')
    .toLowerCase()

const matchesStdOrgToken = (raw) => {
  const s = String(raw ?? '').trim()
  if (!s || (PUBLIC_GUARD_RE.test(s) && !/(?:표준\s*사업장|주식회사|\(주\)|㈜)/.test(s))) return false
  const base = normStdBase(s)
  if (base.length >= 3 && STD_NAMES.has(base)) return true
  const exact = normStdExact(s)
  return exact.length >= 4 && STD_EXACT_CORP.has(exact)
}

export const isStandardWorkplaceJob = (job) => {
  const texts = [
    job?.org,
    job?.title,
    job?.easy?.어디서,
    job?.easy?.무슨일고용,
    job?.policyQuote,
    job?.disabledEvidence,
    job?.mixedEvidence,
    ...(Array.isArray(job?.notes) ? job.notes : []),
  ].filter(Boolean)
  for (const raw of texts) {
    const cleaned = String(raw).replace(STD_BOILERPLATE, ' ')
    if (STD_WORKPLACE_RE.test(cleaned)) return true
  }
  if (['국가기관', '지자체', '교육청'].includes(job?.orgType)) return false
  const org = String(job?.org ?? '').trim()
  if (org && org !== '한국장애인고용공단' && matchesStdOrgToken(org)) return true
  if (!org || org === '한국장애인고용공단') {
    const strippedTitle = String(job?.title ?? '').replace(/^\s*(?:\[[^\]]+\]\s*)+/, '').trim()
    const leadMatch = /^((?:주식회사|\(주\)|㈜)\s*\S+|\S+\s*(?:주식회사|\(주\)|㈜)|\S+)/.exec(strippedTitle)
    if (leadMatch) {
      const lead = leadMatch[1].replace(/\s*지사$/, '')
      if (matchesStdOrgToken(lead)) return true
    }
  }
  return false
}

// 협회 이름과 조사 직무가 모두 명시된 경우만 제외한다('편의시설 조사원'뿐 아니라 축약형 '편의조사원' 포함). 협회의 다른 채용과 편의시설 안내는 유지한다.
const compact = (s) => String(s ?? '').normalize('NFKC').replace(/\s+/g, '')
const isAssociation = (j) => [j?.org, j?.title, j?.easy?.어디서, j?.policyQuote].some((s) => compact(s).includes('지체장애인협회'))
const SURVEY = /(?:편의시설|편의증진|장애인편의|편의)(?:설치|이용|접근성|실태|현황|전수|표본|현장|기초|적합성|정보|사전|실측|[·ㆍ-])*(?:조사(?:요원|인력|원|단|자|업무|담당|참여자|사업참여자|근로자|직|채용|모집|$)|모니터링(?:단|요원|원)?|모니터요원)/
const OTHER_ROLE = /사무|행정(?!복지)|회계|인사담당|사회복지사|운전|상담|급식|조리|주차(?:구역|장)|전산|기술직|기술요원|설계|건축사|행사보조|전담인력|홍보|교육담당/
const surveyOnly = (s) => SURVEY.test(compact(s)) && !OTHER_ROLE.test(compact(s))

export const isAssociationSurveyJob = (job) => {
  if (!isAssociation(job)) return false
  const fields = Array.isArray(job?.mixedFields) ? job.mixedFields.filter(Boolean) : []
  if (fields.length) return fields.every(surveyOnly)
  const roles = [job?.title, job?.easy?.무슨일고용, job?.easy?.무슨일, job?.mixedEvidence, job?.disabledEvidence, job?.policyQuote]
  return roles.some(surveyOnly) && !roles.some((s) => OTHER_ROLE.test(compact(s)))
}

// 혼합 공고는 구조화된 직무 단위로만 걸러 낸다. 원래 공고 제목과 근거 문장은 변형하지 않는다.
export const selectAssociationRoles = (job) => {
  if (!isAssociation(job) || !Array.isArray(job?.mixedFields)) return job
  const kept = job.mixedFields.filter((f) => !surveyOnly(f))
  if (!kept.length || kept.length === job.mixedFields.length) return job
  // 남은 직무의 인원을 확인하지 않고 원래 총인원을 사용하지 않는다.
  const easy = job.easy && { ...job.easy, 무슨일고용: kept.join(', '), 무슨일: kept.join(', '), 몇명: '직무별 모집 인원은 원문을 확인해 주세요.' }
  return { ...job, mixedFields: kept, hires: null, ...(easy ? { easy } : {}) }
}

// 운영자가 공고 전체를 내린 오산시지회 2차 모집만 원 공고 번호로도 판별한다.
// 다른 수집처에서 같은 공고에 새 ID를 붙여도 차단하되 이후 회차는 유지한다.
const isOsanSecondNotice = (job) => {
  if (job?.id === 'jobaba-93942') return true
  for (const link of [job?.url, job?.reviewed?.evidenceUrl, job?.evidenceUrl]) {
    if (!link || !String(link).includes('53696')) continue
    try {
      const u = new URL(link)
      if (/(^|\.)osan\.go\.kr$/i.test(u.hostname) && u.searchParams.get('notAncmtMgtNo') === '53696') return true
    } catch { /* 원문 URL이 없는 공고는 ID로 판별 */ }
  }
  return false
}

export const isExcludedRecruitment = (job) => isOsanSecondNotice(job) || isStandardWorkplaceJob(job) || isAssociationSurveyJob(job)
export const isPolicyExcludedJob = (job) => isCleaningJob(job) || isExcludedRecruitment(job)

export const activeCrossHoldIds = (crossHolds = {}, today = '') => {
  const raw = crossHolds?.items && typeof crossHolds.items === 'object' ? crossHolds.items : crossHolds
  const out = new Set()
  for (const [id, entry] of Object.entries(raw ?? {})) {
    if (!id || !entry || typeof entry !== 'object') continue
    if (today && entry.end && String(entry.end) < today) continue
    out.add(id)
  }
  return out
}

const byEnd = (a, b) => String(a?.end ?? '').localeCompare(String(b?.end ?? ''))

// 현재 목록 + 이전에 보류한 공고를 다시 판단한다. 근거가 생긴 보류 공고는 요약까지 그대로 돌아온다.
// 원문 교차검수에서 모순·오분류로 보류된 공고(crossHoldIds)는 정정공고 확인 전까지 노출·복귀를 차단한다.
export const gateByEvidence = (all, { ledger = {}, held: heldAll = [], hideIds = new Set(), crossHoldIds = new Set(), today = '' } = {}) => {
  // 제외 직종·기관(청소·미화·표준사업장·협회 편의시설 조사원)은 승인이나 근거와 상관없이 빼고, 확인 요청(보류)도 하지 않는다.
  const excluded = all.filter(isPolicyExcludedJob)
  const crossHeld = all.filter((j) => !isPolicyExcludedJob(j) && crossHoldIds.has(j?.id))
  const items = all.filter((j) => !isPolicyExcludedJob(j) && !crossHoldIds.has(j?.id)).map(selectAssociationRoles)
  const held = heldAll.filter((j) => !isPolicyExcludedJob(j) && !crossHoldIds.has(j?.id)).map(selectAssociationRoles)
  const current = new Set(items.map((j) => j.id))
  const back = held.filter((j) => !current.has(j.id) && !hideIds.has(j.id) && !crossHoldIds.has(j.id) && (!j.end || j.end >= today) && evidenceFor(j, ledger))
  const published = []
  const rejected = []
  for (const j of items) (evidenceFor(j, ledger) ? published : rejected).push(j)
  const restored = back.map((j) => j.id)
  const map = new Map(held.map((j) => [j.id, j]))
  for (const j of rejected) map.set(j.id, j)
  for (const j of [...published, ...back]) map.delete(j.id)
  const nextHeld = [...map.values()].filter((j) => !hideIds.has(j.id) && !crossHoldIds.has(j.id) && (!j.end || j.end >= today)).sort(byEnd)
  return { items: [...published, ...back], held: nextHeld, rejected, restored, excluded, crossHeld }
}
