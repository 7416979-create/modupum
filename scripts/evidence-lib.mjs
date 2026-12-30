// 근거 검문(12-25): 장애인 전용·분리 모집 근거가 확인된 공고만 게시한다. 근거가 없거나 애매하면 보류(기본값 = 게시 안 함).
// 인정: ① 제목의 분명한 표현 ② 원문에서 뽑은 근거 문장의 분명한 표현 ③ 근거 장부(scripts/evidence.json: 코드가 원문 대조했거나 대표님이 승인).
// 인정 안 함: 우대·가점, 증빙서류 안내, 고용공단 자동 태그 '[장애인만 채용]'(본문), 이전·다음 게시물 제목, 서식의 '예)' 문장, AI 의견.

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
const OTHER_WORK = /사무|행정|안내|경비|당직|조리|급식|운전|상담|도서|체육|전산|포장|배송/
const cleaningOnly = (s) => CLEANING.test(s) && !OTHER_WORK.test(s)
// 규칙을 만들기 전에 이미 올라가 있던 6건은 마감까지 그대로 둔다(대표님 결정 12-25).
const CLEANING_EXEMPT = new Set(['manual-guriyouth-2026-149', 'gojobs-402468', 'gojobs-402427', 'gojobs-402203', 'cleaneye-2027-2021000007-000001', 'kead-218521'])

export const isCleaningJob = (job) => {
  if (CLEANING_EXEMPT.has(job?.id)) return false
  const fields = Array.isArray(job?.mixedFields) ? job.mixedFields.filter(Boolean) : []
  if (fields.length) return fields.every((f) => cleaningOnly(String(f)))
  return [job?.title, job?.easy?.무슨일고용, job?.disabledEvidence, job?.mixedEvidence].some((s) => s && cleaningOnly(String(s)))
}

const byEnd = (a, b) => String(a?.end ?? '').localeCompare(String(b?.end ?? ''))

// 현재 목록 + 이전에 보류한 공고를 다시 판단한다. 근거가 생긴 보류 공고는 요약까지 그대로 돌아온다.
export const gateByEvidence = (all, { ledger = {}, held: heldAll = [], hideIds = new Set(), today = '' } = {}) => {
  // 제외 직종은 승인이나 근거와 상관없이 빼고, 확인 요청(보류)도 하지 않는다.
  const excluded = all.filter(isCleaningJob)
  const items = all.filter((j) => !isCleaningJob(j))
  const held = heldAll.filter((j) => !isCleaningJob(j))
  const current = new Set(items.map((j) => j.id))
  const back = held.filter((j) => !current.has(j.id) && !hideIds.has(j.id) && (!j.end || j.end >= today) && evidenceFor(j, ledger))
  const published = []
  const rejected = []
  for (const j of items) (evidenceFor(j, ledger) ? published : rejected).push(j)
  const restored = back.map((j) => j.id)
  const map = new Map(held.map((j) => [j.id, j]))
  for (const j of rejected) map.set(j.id, j)
  for (const j of [...published, ...back]) map.delete(j.id)
  const nextHeld = [...map.values()].filter((j) => !hideIds.has(j.id) && (!j.end || j.end >= today)).sort(byEnd)
  return { items: [...published, ...back], held: nextHeld, rejected, restored, excluded }
}
