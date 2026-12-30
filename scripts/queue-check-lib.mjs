// 대기열(review-queue.json) 점검 규칙(12-21). 애매한 공고가 확인 없이 쌓이던 문제(10-29부터 17건 방치)의 재발 방지.
// 기관이 쓴 글(공단 본문·첨부 공고문·정책브리핑 채용정보)에서 자격 문구가 확인될 때만 올린다. AI 를 쓰지 않는다. 모르면 '확인 필요'로 남긴다.
import { findDedicated } from './mixed-lib.mjs'
import { normOrg, normTitle } from './dedupe-lib.mjs'

export const KOREA = 'https://www.korea.kr'
const flat = (s) => String(s ?? '').replace(/\s+/g, ' ').trim()
const cut = (s, n = 140) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

// 공단이 붙이는 '[장애인만 채용]' 표시는 기관이 쓴 응시자격이 아니다(11-21 검단구 사례).
const KEAD_TAG = /\[\s*(중증|경증)?\s*장애인\s*만?\s*채용\s*\]/g
// 자격 칸 안에서 장애인 요건을 적은 문장
const ELIGIBLE = /(?:응시\s*자격|지원\s*자격|자격\s*요건|응시\s*요건)(?:(?!우대|가점|가산).){0,90}?장애인\s*고용\s*촉진(?:(?!우대|가점|가산).){0,60}?(?:따른|의한|의거한?|상의?|해당하는|해당되는|해당인)\s*(?:등록\s*)?장애인(?!\s*고용)(?:에\s*해당하는\s*(?:자|사람|분))?/
// '환경미화 (장애인) 2명' 처럼 모집 인원 옆에 적힌 분야(12-21 구리시청소년재단 사례)
const ROLE = /[가-힣]{2,12}\s*[(（]\s*장애인\s*(?:제한)?\s*[)）]\s*(?:총\s*)?\d+\s*명/
const PREF = /우대|가점|가산|만점|비장애인|취약계층/

export const roleEvidence = (text) => {
  const s = flat(text).replace(KEAD_TAG, ' ')
  const m = ROLE.exec(s)
  if (!m) return ''
  return PREF.test(s.slice(Math.max(0, m.index - 12), m.index + m[0].length + 12)) ? '' : m[0]
}

// 반환: { state: 'yes', evidence } | { state: 'no' } | { state: 'unsure' }
export const judgeText = (text) => {
  const s = flat(text).replace(KEAD_TAG, ' ')
  const el = ELIGIBLE.exec(s)
  if (el && !/^[^※○□]{0,12}(우대|가점|가산)/.test(s.slice(el.index + el[0].length))) return { state: 'yes', evidence: cut(el[0]) }
  const ded = findDedicated(s.replace(/([□○◦ㅇ※•▪])/g, '\n$1'))
  if (ded) return { state: 'yes', evidence: ded.evidence }
  const role = roleEvidence(s)
  if (role) return { state: 'yes', evidence: role, mixed: true }
  // 공고문 전체를 읽었고(자격 칸 있음) 장애인이 우대·가점으로만 나오면 일반 채용이다.
  const hits = [...s.matchAll(/장애인/g)]
  if (s.length >= 800 && /자격/.test(s) && hits.length && hits.every((h) => PREF.test(s.slice(Math.max(0, h.index - 70), h.index + 90)))) return { state: 'no' }
  return { state: 'unsure' }
}

// 여러 글(본문·첨부들)을 합쳐 판정: 하나라도 yes 면 yes, 첨부에서 no 가 나오고 yes 가 없으면 no.
export const judgeAll = (texts) => {
  const r = texts.filter((t) => flat(t)).map(judgeText)
  return r.find((x) => x.state === 'yes') ?? r.find((x) => x.state === 'no') ?? { state: 'unsure' }
}

// 제목이 얼마나 비슷한지(두 글자 묶음 겹침, 0~1)
const similar = (a, b) => {
  const g = (s) => new Set([...normTitle(s)].slice(0, -1).map((c, i, l) => c + (l[i + 1] ?? normTitle(s).at(-1))))
  const x = g(a)
  const y = g(b)
  return x.size && y.size ? (2 * [...x].filter((v) => y.has(v)).length) / (x.size + y.size) : 0
}

// 이미 사이트에 있는 공고인지. 대기열의 기관명은 공단으로 적힌 경우가 많아 제목에 든 기관 이름으로도 본다.
export const alreadyOnSite = (q, jobs) =>
  jobs.find((j) => {
    if (j.id === q.id) return true
    const sn = /gojobs\.go\.kr\/.*empmnsn=(\d+)/.exec(q.url ?? '')?.[1]
    if (sn && j.id === `gojobs-${sn}`) return true
    if (j.end !== q.end) return false
    if (normTitle(j.title) === normTitle(q.title) && normTitle(q.title).length >= 12) return true
    const jo = normOrg(String(j.org ?? '').replace(/재단법인|사단법인|\(재\)|\(사\)/g, ''))
    if (jo.length < 3) return false
    // 같은 기관이 같은 날 마감하는 다른 공고를 내기도 하므로 제목도 비슷해야 한다.
    if (normOrg(q.org) === jo && q.source !== 'KEAD') return similar(j.title, q.title) >= 0.6
    if (normOrg(q.org) === jo) return j.source !== q.source || normTitle(j.title) === normTitle(q.title)
    // 공단 글끼리는 글마다 다른 공고다(종로문화재단 두 분야 사례). 다른 출처와만 비교한다.
    return q.source === 'KEAD' && j.source !== 'KEAD' && jo.length >= 4 && normOrg(q.title).includes(jo)
  }) ?? null

const NOT_OPEN = /합격|결과|발표|일정|취소|면접/
// '장애인복지과장'이나 '장애인전용주차구역'처럼 직무·시설 이름에 든 말은 빼고, 채용 대상으로 적힌 것만 후보로 본다.
export const isKoreaCandidate = (title) =>
  /채용|모집|시험/.test(title) && !NOT_OPEN.test(title) &&
  /장애인?\s*[-·,]?\s*(제한|특별|별도|전형|구분|우선|전용(?!\s*(?:주차|화장실|승강기|엘리베이터|편의시설|시설))|만)|[(（[_\-,]\s*(중증)?장애인?\s*[)）\]]/.test(title)

const text = (h) => flat(String(h ?? '').replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;|&#039;/g, "'").replace(/&quot;/g, '"'))
const day = (s) => flat(s).replace(/^(\d{4})\.(\d{2})\.(\d{2})$/, '$1-$2-$3')

// 정책브리핑 채용정보 목록. 열 순서: 제목, 기관, 등록일, 마감일
export const parseKorea = (html) =>
  [...String(html ?? '').matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].flatMap((m) => {
    const id = /recruitInfoView\.do\?dataId=(\d+)/.exec(m[1])?.[1]
    const td = [...m[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((t) => text(t[1]))
    if (!id || td.length < 4 || !/^\d{4}-\d{2}-\d{2}$/.test(day(td[3]))) return []
    return [{ id: `korea-${id}`, title: td[0], org: td[1], start: day(td[2]), end: day(td[3]), url: `${KOREA}/archive/recruitInfoView.do?dataId=${id}`, source: '정책브리핑' }]
  })

export const koreaBody = (html) => {
  const s = String(html ?? '')
  const i = s.indexOf('view_cont')
  return i < 0 ? '' : text(s.slice(i, i + 20000).replace(/^[^>]*>/, '')).split('공공누리')[0]
}

// 화면 제목: 검수에서 막는 '(장애인우선채용)' 꼬리표만 뗀다. 자격이 장애인으로 확인된 공고에만 쓴다.
export const siteTitle = (t) => flat(String(t).replace(/[[(（]\s*장애인\s*우선\s*채용\s*[\])）]/g, ' '))

// 알림 대상: 확인이 안 끝났는데 이틀 넘게 묵었거나 마감이 5일 안으로 남은 것
export const needsAlert = (q, now = Date.now()) => {
  if (q.status !== 'pending' && q.status !== 'needs-haiku') return false
  return now - Date.parse(q.addedAt) >= 2 * 86400000 || Date.parse(`${q.end}T23:59:59+09:00`) - now <= 5 * 86400000
}

// 경기도 잡아바 공공채용('장애' 검색). 장애인 채용관은 대부분 민간이라 쓰지 않는다. 상시(2999년) 공고는 뺀다.
export const JOBABA = 'https://job.gg.go.kr'
export const isJobabaCandidate = (title) =>
  !NOT_OPEN.test(title) && !/직무지도원|전담인력/.test(title) &&
  (isKoreaCandidate(title) || /장애인\s*(복지|특화형?|맞춤형)?\s*일자리/.test(title) || /[-(（[]\s*(중증|경증)?\s*장애인?\s*([),(（）\]]|제한|전형)/.test(title) || /중증\s*장애인/.test(title))

export const parseJobaba = (json) =>
  (json?.PUBLIC_JOB_LIST ?? []).flatMap((x) => {
    const url = String(x.dtlUrl ?? '')
    if (!x.seq || !x.title || !/^\d{4}-\d{2}-\d{2}$/.test(x.endDt ?? '') || !/^https?:\/\//.test(url)) return []
    return [{ id: `jobaba-${x.seq}`, title: flat(String(x.title).normalize('NFKC').replace(/^\[[가-힣]+[시군]\]\s*/, '')), org: flat(x.instNm), start: x.bgnDt ?? '', end: x.endDt, url, source: '경기도 잡아바' }]
  })
