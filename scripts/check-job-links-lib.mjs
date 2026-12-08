// 공고 원문 링크 PC·모바일(iPhone) 자동 검증 순수 함수.
// 실제 프런트엔드(src/jobLink.js)의 resolveJobUrl 을 그대로 써서 사용자가 클릭하는 최종 주소를 검사한다.
import { resolveJobUrl, alioUrls } from '../src/jobLink.js'

export const PC_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'
export const MOBILE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1'

const DETAIL_PATH_RE = /(?:recruitview|recruitView|view|detail|board|notice|jobs\/\d+|gojobs\/\d+|cleaneye-copy\/)/i
const LANDING_REDIRECT_RE = /\/(?:home\.do|main\.do|index\.do|index\.html?|login(?:\.do)?|error(?:\.do)?)(?:[?#].*)?$/i
const MOBILE_JS_BOUNCE_RE =
  /mobileCheck[\s\S]{0,600}(?:window\.)?location\.href\s*=\s*["'][^"']*(?:home\.do|main\.do|index|mobile2021\/home)[^"']*["']/i
const GENERIC_JS_MOBILE_RE =
  /navigator\.userAgent\.match\([^)]*(?:iPhone|Android|Mobile)[^)]*\)[\s\S]{0,300}location\.href\s*=\s*["']([^"']+)["']/i
const DEAD_PAGE_RE =
  /(?:삭제된\s*(?:공고|게시물|글)|존재하지\s*않는\s*(?:공고|게시물|페이지)|페이지를\s*찾을\s*수\s*없|잘못된\s*접근입니다|404\s*Not\s*Found|권한이\s*없습니다)/i
const CLOUD_GEO_ERR_RE =
  /UND_ERR_CONNECT_TIMEOUT|TimeoutError|ETIMEDOUT|ECONNRESET|ECONNREFUSED|ABORT_ERR|UND_ERR_SOCKET/i

export function targetUrlsForJob(job) {
  const raw = String(job?.url || '').trim()
  return {
    raw,
    pc: resolveJobUrl(raw, PC_UA),
    mobile: resolveJobUrl(raw, MOBILE_UA),
    isAlio: Boolean(alioUrls(raw)),
  }
}

export function stripHtml(html) {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

// URL·응답 상태·최종 URL·HTML 본문을 받아 이상 여부(ok / warn / fail)를 판정한다.
export function evaluateResponse({ mode, requestedUrl, finalUrl, status, html, error, job, cloudMode = false }) {
  if (error) {
    const errStr = String(error)
    if (cloudMode && sourceOfJob(job) === '기관직접' && CLOUD_GEO_ERR_RE.test(errStr)) {
      return { level: 'warn', code: 'CLOUD_GEO_TIMEOUT', detail: `해외 IP 연결 지연/차단 (${errStr})` }
    }
    return { level: 'fail', code: 'NETWORK_ERROR', detail: errStr }
  }
  if (status >= 400 || status === 0) {
    return { level: 'fail', code: `HTTP_${status}`, detail: `HTTP ${status} 오류` }
  }

  const req = String(requestedUrl || '')
  const fin = String(finalUrl || req)

  // 1) 상세 URL 요청인데 메인/로그인/오류 페이지로 HTTP 리다이렉트된 경우
  try {
    const reqPath = new URL(req).pathname
    const finPath = new URL(fin).pathname
    if (DETAIL_PATH_RE.test(reqPath) && reqPath !== finPath && LANDING_REDIRECT_RE.test(finPath)) {
      return { level: 'fail', code: 'REDIRECT_TO_HOME', detail: `상세→메인 리다이렉트 (${finPath})` }
    }
  } catch {}

  const rawHtml = String(html || '')

  // 2) 모바일 요청인데 JS 로 메인/홈 강제 튕김 스크립트가 들어있는 경우
  if (mode === 'mobile') {
    if (MOBILE_JS_BOUNCE_RE.test(rawHtml)) {
      return { level: 'fail', code: 'MOBILE_JS_REDIRECT', detail: '모바일 접속 시 홈 화면으로 강제 이동하는 JS 감지' }
    }
    const m = rawHtml.match(GENERIC_JS_MOBILE_RE)
    if (m && LANDING_REDIRECT_RE.test(m[1])) {
      return { level: 'fail', code: 'MOBILE_JS_REDIRECT', detail: `모바일 JS 강제 이동 감지 (${m[1]})` }
    }
  }

  const text = stripHtml(rawHtml)
  const org = String(job?.org || '').replace(/\s+/g, '')
  const titleHead = String(job?.title || '')
    .replace(/\[[^\]]*\]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((w) => w.length >= 2)
    .slice(0, 3)
  const compactText = text.replace(/\s+/g, '')
  const hasOrgOrTitle =
    (org.length >= 2 && compactText.includes(org.slice(0, Math.min(org.length, 6)))) ||
    titleHead.some((w) => text.includes(w))

  // 3) 삭제·오류 안내 페이지 감지 (본문에 기관명/제목 근거가 없을 때)
  if (DEAD_PAGE_RE.test(text) && !hasOrgOrTitle) {
    const matched = text.match(DEAD_PAGE_RE)?.[0] || '오류 문구'
    return { level: 'fail', code: 'DEAD_PAGE', detail: `삭제/오류 페이지 감지 ("${matched}")` }
  }

  // 4) SPA 가 아닌 정적/공공 페이지인데 본문이 극도로 짧은 경우(경고)
  const isSpaShell = /<div\s+id=["'](?:root|app|__next)["']/i.test(rawHtml)
  if (text.length < 40 && !isSpaShell) {
    return { level: 'warn', code: 'THIN_BODY', detail: `본문 극소 (${text.length}자)` }
  }

  // 5) 잡알리오·사본 페이지는 반드시 기관명 또는 공고 제목 일부가 본문에 포함되어야 한다
  const isCopy = /modupum\.kr\/(?:gojobs|cleaneye-copy)\//i.test(req)
  if ((alioUrls(req) || isCopy) && !hasOrgOrTitle) {
    return { level: 'fail', code: 'CONTENT_MISMATCH', detail: '공고 기관명·제목이 응답 본문에 없음' }
  }

  return { level: 'ok', code: 'OK', detail: `HTTP ${status}` }
}

export function sourceOfJob(job) {
  const u = String(job?.url || '')
  if (alioUrls(u)) return '잡알리오'
  if (/modupum\.kr\/gojobs\//i.test(u)) return '나라일터(사본)'
  if (/modupum\.kr\/cleaneye-copy\//i.test(u)) return '클린아이(사본)'
  if (/cleaneye\.go\.kr/i.test(u)) return '클린아이(원문)'
  if (/kead\.or\.kr|worktogether/i.test(u)) return '장애인고용공단'
  return job?.sourceLabel || job?.source || '기관직접'
}

export function formatSummary(results) {
  const fails = results.filter((r) => r.pc.level === 'fail' || r.mobile.level === 'fail')
  const warns = results.filter(
    (r) => !fails.includes(r) && (r.pc.level === 'warn' || r.mobile.level === 'warn')
  )
  const bySource = {}
  for (const r of results) {
    const s = (bySource[r.source] ||= { total: 0, ok: 0, warn: 0, fail: 0 })
    s.total++
    if (r.pc.level === 'fail' || r.mobile.level === 'fail') s.fail++
    else if (r.pc.level === 'warn' || r.mobile.level === 'warn') s.warn++
    else s.ok++
  }
  return {
    total: results.length,
    ok: results.length - fails.length - warns.length,
    warn: warns.length,
    fail: fails.length,
    bySource,
    fails,
    warns,
  }
}
