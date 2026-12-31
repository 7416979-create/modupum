// 제목에 "장애"가 없어도 모집분야 중 일부가 장애인 제한경쟁인 공고(mixed)를 가려내는 규칙.
// 판정은 키워드 규칙만 쓰고(AI 키 불필요), 근거 문장을 데이터에 남긴다. 애매하면 숨긴다.
// 우대·가점만 있는 공고, 비장애인 문구, 결격사유·법령 문구만 있는 공고는 통과시키지 않는다.
import { toJob } from './jobs-lib.mjs'
import { dedupeJobs } from './dedupe-lib.mjs'
import { contextOf } from './gpt-judge.mjs'

// 공백·기호를 모두 지운 글자로 비교한다(표 안에서 글자가 갈라져도 잡기 위해).
export const squash = (s) => String(s ?? '').normalize('NFKC').replace(/[\s​|·・ㆍ,，、:：;；]+/g, '')

export const MIXED_RULE_VER = 3

// 첨부파일 역할 분류: 핵심 공고문(core) vs 압축묶음(zip) vs 부속 양식(aux) vs 일반 첨부(other).
// '채용공고문 및 입사지원서.hwp' 처럼 핵심어와 양식어가 함께 있으면 반드시 core 로 분류한다.
const CORE_ATTACH_RE = /공고(?:문)?|모집\s*(?:요강|안내|공고|계획)|채용\s*(?:계획|요강|안내|공고)|시험\s*(?:계획|공고|안내)|임용\s*(?:계획|공고)|직무\s*(?:기술서|설명서|소개서|명세서)|선발\s*(?:계획|요강|공고)/i
const AUX_ATTACH_RE = /(?:입사\s*)?지원서|응시\s*원서|이력서|자기\s*소개서|자소서|개인\s*정보|동의서|서약서|위임장|추천서|확인서\s*서식|자격\s*요건\s*검증|결격\s*사유|채용\s*서류\s*반환|반환\s*청구|(?:별지|붙임)?\s*(?:제?\d+호\s*)?(?:양식|서식)/i

export const attachNameOf = (f) =>
  String(f?.atchFileNm || f?.originalFilename || f?.name || f?.label || f?.uploadFilename || '').trim()

export const classifyAttachRole = (name) => {
  const n = String(name ?? '').normalize('NFKC').trim()
  if (!n) return 'other'
  if (/\.zip$/i.test(n)) return 'zip'
  if (CORE_ATTACH_RE.test(n)) return 'core'
  if (AUX_ATTACH_RE.test(n)) return 'aux'
  return 'other'
}

const extPriority = (name) => {
  const lower = String(name ?? '').toLowerCase()
  if (lower.endsWith('.zip') || lower.endsWith('.pdf')) return 0
  if (lower.endsWith('.hwpx')) return 1
  if (lower.endsWith('.hwp')) return 2
  if (lower.endsWith('.docx')) return 3
  return 4
}

// 핵심 공고문·ZIP·미분류 첨부가 부속 양식(지원서·동의서 등)이나 개수 상한 때문에 잘리지 않도록 우선 정렬·선별한다.
export const selectAttachFiles = (files, maxFiles = 6) => {
  const arr = Array.isArray(files) ? files : []
  const decorated = arr.map((file, idx) => {
    const name = attachNameOf(file)
    const role = classifyAttachRole(name)
    const roleScore = role === 'core' || role === 'zip' ? 0 : role === 'other' ? 1 : 2
    return { file, idx, name, role, roleScore, extScore: extPriority(name) }
  })
  decorated.sort((a, b) => a.roleScore - b.roleScore || a.extScore - b.extScore || a.idx - b.idx)
  const mustKeepCount = decorated.filter((d) => d.role === 'core' || d.role === 'zip' || d.role === 'other').length
  const limit = Math.min(12, Math.max(maxFiles, mustKeepCount))
  return decorated.slice(0, limit).map((d) => d.file)
}

export const isReadFailureState = (state) => state === 'noText' || state === 'partialNoText' || state === 'auxOnly'

// 정정공고·원문 변경 감지용 행+첨부 지문(fingerprint).
export const buildSourceFingerprint = ({ title = '', end = '', hires = '', qual = '', files = [] } = {}) => {
  const fileSig = (Array.isArray(files) ? files : [])
    .map((f) => `${attachNameOf(f)}:${f?.recrutAtchFileNo || f?.uploadFilename || f?.uuid || f?.size || ''}`)
    .filter((s) => s !== ':')
    .sort()
    .join('|')
  return [
    String(title ?? '').replace(/\s+/g, ' ').trim(),
    String(end ?? '').trim(),
    String(hires ?? '').trim(),
    String(qual ?? '').replace(/\s+/g, ' ').trim().slice(0, 240),
    fileSig,
  ].join('§')
}

// 장애인 전용을 뜻하는 표현(공백 제거 후). 우대·가점·법령 이름은 여기에 없다.
const DEDICATED = [
  // '전형별'은 '장애인, 전형별 점수'처럼 쉼표가 지워져 붙은 말이라 제외(11-21 나노기술원 오탐).
  // '전용' 뒤에 시설·공간 문구(주차·화장실 등)가 오면 채용 전용이 아니므로 제외(11-28 건설기술교육원 307308 재발 방지).
  /장애인(제한경쟁|제한채용|제한전형|제한|구분모집|구분채용|전용(?!주차|화장실|승강기|엘리베이터|출입구|좌석|통로|경사로|편의시설|시설)|전형(?!별)|별도채용|별도모집|특별채용|특별전형|단독채용)/,
  /(제한경쟁|구분모집|전용)[(\[<（]?장애인/,
  /장애인에한(함|하여|정)/,
  /장애인만(지원|응시|채용)/,
  /(?:국가)?등록장애인해당자/,
]

// 원문 줄 단위(공백·하이픈 보존)에서 모집분야 꼬리표('-장애인)', '_장애인)')로 쓰이는 전용 표현(308233 게임물관리위원회 재발 방지).
const RAW_DEDICATED_FIELD = /[가-힣A-Za-z0-9]\s*[-–_]\s*(?:중증\s*|경증\s*)?장애인\s*[)\]）]/

// 분명히 전용이 아닌 부정 표현(법령명·괄호는 별도 분리해 의심 후보 구제에 활용).
const HARD_NEGATIVE = ['비장애인', '동점', '우대', '가점', '가산', '결격', '취업제한', '의무고용', '해당없음', '제한없', '구분없', '불문', '미해당', '미적용', '적용안', '제외', '%']
const LAW_QUOTE_TOKENS = ['고용촉진', '직업재활', '장애인복지법', '「', '」', '『', '』']

// 근거 주변에 이런 말이 있으면 즉시 확정(yes)은 하지 않는다.
const NEGATIVE = [...HARD_NEGATIVE, ...LAW_QUOTE_TOKENS]

// 지원서·동의서의 '장애사항 : 장애인에 한함'은 장애인만 그 칸을 적으라는 안내다. 채용 대상 제한이 아니므로 버린다(12-21 강릉·목포·진안의료원 6건 오분류).
const FORM_FIELD = /장애(인)?(사항|여부|유형|정도|등급|종류|내용|대상)(은|는|란)?[-()\[\]]*$/
const FACILITY_RE = /주차|화장실|승강기|엘리베이터|출입구|좌석|통로|경사로|편의시설/
const HELPER_RE = /전담\s*인력|지원사|담당자|도우미|보조인|활동\s*지원|콜택시|이동\s*지원/
const RECRUIT_CTX_RE = /\d+\s*명|채용|모집|선발|기간제|계약직|공무직|무기계약|청년인턴|체험형|인턴|일반행정|사무|직급/

// 약한 장애 채용 신호(확정은 아니지만 탈락시키지 않고 하이드로젠 원문 검수 대기열로 넘길 의심 후보).
const SUSPECT_RAW = [
  /\d+\s*명\s*[(（\[]?[^)\]\n]{0,25}장애인\s*(?:채용|모집)/,
  /장애인\s*(?:별도|분리)\s*(?:모집|채용|선발)/,
  /(?:응시|지원)\s*자격\s*[:：|]?\s*[^\n]{0,40}(?:국가\s*)?등록\s*장애인/,
  /^[§○❍•\-*\s]*(?:국가\s*)?등록\s*장애인\s*(?:해당자|소지자|인\s*자)(?![가-힣])/,
]

const WINDOW = 16
const clipLine = (line) => (line.length > 140 ? `${line.slice(0, 140)}…` : line)

// 글 전체에서 분명한 전용 근거가 되는 줄을 찾는다. 반환: { evidence } 또는 null
export const findDedicated = (text) => {
  const lines = String(text ?? '').split(/\r?\n|(?<=[.。])\s/)
  for (const raw of lines) {
    const line = raw.replace(/\s+/g, ' ').trim()
    if (!line || /^[-·•※○▸\s]*예\s*[)）:]/.test(line)) continue
    const sq = squash(line)
    if (RAW_DEDICATED_FIELD.test(line) && !HARD_NEGATIVE.some((w) => sq.includes(w)) && !FACILITY_RE.test(line) && !HELPER_RE.test(line)) {
      return { evidence: clipLine(line) }
    }
    for (const re of DEDICATED) {
      const g = new RegExp(re.source, 'g')
      for (const m of sq.matchAll(g)) {
        const around = sq.slice(Math.max(0, m.index - WINDOW), m.index + m[0].length + WINDOW)
        if (NEGATIVE.some((w) => around.includes(w))) continue
        if (/^장애인(에한|만)/.test(m[0]) && FORM_FIELD.test(sq.slice(0, m.index))) continue
        return { evidence: clipLine(line) }
      }
    }
  }
  return null
}

// 전용 확정(findDedicated)에는 못 미치지만, 법령 병기 때문에 탈락했거나 모집분야 괄호·자격 표기가 있는 '의심 후보'를 찾는다.
// 반환된 후보는 바로 게시하지 않고 하이드로젠 사전 컨펌 대기열(hydrogen-pending.json)로 넘긴다.
export const findSuspect = (text) => {
  const lines = String(text ?? '').split(/\r?\n|(?<=[.。])\s/)
  for (const raw of lines) {
    const line = raw.replace(/\s+/g, ' ').trim()
    if (!line || !line.includes('장애') || /^[-·•※○▸\s]*예\s*[)）:]/.test(line)) continue
    if (FACILITY_RE.test(line) || HELPER_RE.test(line)) continue
    const sq = squash(line)
    if (HARD_NEGATIVE.some((w) => sq.includes(w))) continue
    if (FORM_FIELD.test(sq) || /장애(?:사항|여부|유형|정도|등급|종류|대상)/.test(sq)) continue

    // 1) 분명한 전용 표현(DEDICATED)이 있으나 같은 줄에 「장애인복지법」 등 법령명이 함께 적혀 NEGATIVE 에 걸렸던 경우 구제
    for (const re of DEDICATED) {
      const g = new RegExp(re.source, 'g')
      for (const m of sq.matchAll(g)) {
        const around = sq.slice(Math.max(0, m.index - WINDOW), m.index + m[0].length + WINDOW)
        if (HARD_NEGATIVE.some((w) => around.includes(w))) continue
        if (/^장애인(에한|만)/.test(m[0]) && FORM_FIELD.test(sq.slice(0, m.index))) continue
        return { evidence: clipLine(line) }
      }
    }

    // 2) 모집인원·직무 문맥과 함께 쓰인 '(장애인)' / '[장애인]' 표기
    if (/[(\[（]\s*(?:중증\s*|경증\s*)?장애(?:인)?\s*[)\]）]/.test(line) && RECRUIT_CTX_RE.test(line)) {
      return { evidence: clipLine(line) }
    }

    // 3) '1명 장애인 채용', '장애인 별도 모집', '응시자격: 등록장애인' 등 약한 신호
    if (SUSPECT_RAW.some((re) => re.test(line))) {
      return { evidence: clipLine(line) }
    }
  }
  return null
}

const stepTitles = (it) => (Array.isArray(it.steps) ? it.steps.map((s) => s?.recrutPbancTtl).filter(Boolean) : [])

// 공고 API 행 자체에 들어 있는 글(제목·자격·전형·모집단계 이름). 우대(prefCn·prefCondCn)와 결격사유는 일부러 뺀다.
export const rowText = (it) =>
  [it.recrutPbancTtl, it.recrutSeNm, it.hireTypeNmLst, it.aplyQlfcCn, it.scrnprcdrMthdExpln, it.nonatchRsn, ...stepTitles(it)]
    .filter(Boolean)
    .join('\n')

export const hasRowDisWord = (it) =>
  /장애/.test(JSON.stringify([it?.prefCn, it?.prefCondCn, it?.aplyQlfcCn, it?.scrnprcdrMthdExpln, it?.recrutPbancTtl, ...stepTitles(it ?? {})]))

// 제외할 제목: 우대 공고, 합격자 발표 같은 지원할 수 없는 글
const BAD_TITLE = ['우선채용', '우대', '합격자', '최종합격', '결과', '발표']
export const titleOk = (title) => !BAD_TITLE.some((w) => String(title ?? '').includes(w))

// 1단계: 행 글자로 판정. 반환 { state: 'yes'|'suspect', evidence, source, ruleVer, hasDisWord }
export const judgeRow = (it) => {
  const rt = rowText(it)
  const hit = findDedicated(rt)
  if (hit) return { state: 'yes', evidence: hit.evidence, source: '공고 정보', ruleVer: MIXED_RULE_VER, hasDisWord: true }
  const sus = findSuspect(rt)
  if (sus) return { state: 'suspect', evidence: sus.evidence, source: '공고 정보', ruleVer: MIXED_RULE_VER, hasDisWord: true }
  return null
}

// 2단계: 첨부 글자로 판정. text 가 비었거나 너무 짧으면 'noText'(이미지 공고 등), 있는데 근거가 없으면 'no'
export const judgeAttachText = (text, source) => {
  const raw = String(text ?? '')
  if (raw.replace(/\s+/g, '').length < 80) return { state: 'noText', ruleVer: MIXED_RULE_VER }
  const hasDisWord = /장애/.test(raw)
  const hit = findDedicated(raw)
  if (hit) return { state: 'yes', evidence: hit.evidence, source, context: contextOf(raw, hit.evidence), ruleVer: MIXED_RULE_VER, hasDisWord: true }
  const sus = findSuspect(raw)
  if (sus) return { state: 'suspect', evidence: sus.evidence, source, context: contextOf(raw, sus.evidence), ruleVer: MIXED_RULE_VER, hasDisWord: true }
  return { state: 'no', ruleVer: MIXED_RULE_VER, hasDisWord }
}

export const toMixedJob = (it, verdict) => ({
  ...toJob(it),
  totalHires: it.recrutNope ?? null,
  totalRegion: it.workRgnNmLst ?? '',
  // 혼합공고는 장애인 전형 인원이 확정되기 전까지 전체 모집인원(recrutNope)을 hires 로 대신 표시하지 않는다.
  hires: null,
  mixed: true,
  mixedEvidence: verdict.evidence,
  mixedSource: verdict.source,
  ...(verdict.state === 'suspect' ? { suspect: true } : {}),
})

export const MAX_TRIES = 3

// 판정 결과 저장소(cache) 갱신용: 이미 판정한 공고는 다시 받지 않는다. 판독 실패(noText·partialNoText·auxOnly)는 최대 MAX_TRIES 번까지 다시 본다.
// 원문·첨부·마감·자격 지문(currentFingerprint)이 바뀌면(정정공고 등) 운영자 지정 제외를 빼고 기존 'no' 및 하이드로젠 '아님'도 재검증한다.
// recheckStale=true 일 때는 규칙 버전(ruleVer)이 올라간 과거 'no' 캐시 중 장애 단어·부분판독 위험이 있는 항목을 재검증한다.
export const needsFetch = (entry, { recheckStale = false, ruleVer = MIXED_RULE_VER, rowHasDisWord = false, currentRowFingerprint = '' } = {}) => {
  if (!entry) return true
  if (entry.excludeKind === 'operator_excluded') return false
  if (currentRowFingerprint && entry.rowFingerprint && entry.rowFingerprint !== currentRowFingerprint) {
    if (entry.excludeKind === 'policy_excluded' || entry.hydrogen === '제외') return false
    return true
  }
  if (isReadFailureState(entry.state)) return (entry.tries ?? 0) < MAX_TRIES || (recheckStale && (entry.ruleVer ?? 1) < ruleVer && !entry.noTextReview)
  if (recheckStale && entry.state === 'no' && entry.hydrogen !== '아님' && entry.hydrogen !== '제외' && (entry.ruleVer ?? 1) < ruleVer) {
    if (entry.hadPartialRisk === true) return true
    if (entry.hasDisWord === true) return true
    if (entry.hasDisWord === undefined && rowHasDisWord) return true
  }
  return false
}

// 오늘 이후 마감이고 모두품이 이미 올리는 공고가 아닌 후보를 고른다. 장애 언급이 있는 공고를 먼저, 그다음 최신순.
export const pickCandidates = (rows, { today, excludeIds = new Set() }) => {
  const mention = (it) => /장애/.test(JSON.stringify([it.prefCn, it.prefCondCn, it.aplyQlfcCn, it.scrnprcdrMthdExpln, it.recrutPbancTtl]))
  return rows
    .filter((it) => it?.recrutPblntSn && it.recrutPbancTtl && it.pbancEndYmd && titleOk(it.recrutPbancTtl))
    .filter((it) => !excludeIds.has(String(it.recrutPblntSn)))
    .filter((it) => {
      const e = String(it.pbancEndYmd).replace(/\D/g, '')
      return e.length === 8 && `${e.slice(0, 4)}-${e.slice(4, 6)}-${e.slice(6, 8)}` >= today
    })
    .sort((a, b) => Number(mention(b)) - Number(mention(a)) || Number(b.recrutPblntSn) - Number(a.recrutPblntSn))
}

// 캐시에서 오늘 이후 마감인 것만 남긴다.
export const pruneCache = (cache, today) =>
  Object.fromEntries(Object.entries(cache ?? {}).filter(([, v]) => v?.end && v.end >= today))

// 공식 출처에서 직접 확인한 수동 확정 공고(scripts/mixed-manual.json)를 목록에 넣는다. 마감 전이고 근거가 있는 것만, 같은 공고가 이미 있으면 하나만 남긴다.
export const applyManual = (items, manual, today) => {
  const live = (Array.isArray(manual) ? manual : []).filter((j) => j?.id && j.title && ((j.mixed === true && j.mixedEvidence) || (j.disabledOnly === true && j.disabledEvidence)) && j.end >= today)
  if (!live.length) return { items, added: 0 }
  const merged = dedupeJobs([...items, ...live]).items.sort((a, b) => (a.end < b.end ? -1 : a.end > b.end ? 1 : 0))
  return { items: merged, added: merged.length - items.length }
}
