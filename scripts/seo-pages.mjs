// 검색엔진·AI 검색(GEO/AEO)용 정적 페이지 생성기
// vite build 뒤에 dist/ 아래에 4대 주제 허브(/chaeyong/, /bokji/, /guide/, /career/),
// 주간 채용 정리(/chaeyong/weekly/), 지역·공고별, 복지·가이드별, 희귀질환(/rare/),
// 신뢰 페이지 3종(/about/, /policy/, /disclaimer/)과 통합 sitemap.xml 을 만든다.
// 모든 사실은 public/data/*.json 공공 원문 데이터만 사용하며, 미확인 수치는 적지 않는다.
import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises'
import { alioUrls } from '../src/jobLink.js'

export const SITE = 'https://modupum.kr'
const DIST = new URL('../dist/', import.meta.url)
const todayKst = () => new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10)
const BASE_PUBLISHED = '2026-12-08'

// App.jsx 의 REGIONS·regionsOf 와 같은 기준(바꾸면 둘 다 바꾼다)
export const REGIONS = [
  ['seoul-gyeonggi', '서울·경기', /서울|인천|경기/],
  ['gangwon', '강원', /강원/],
  ['chungbuk', '충북', /충북|충청북/],
  ['chungnam-daejeon', '충남·대전', /충남|충청남|대전|세종/],
  ['jeonbuk', '전북', /전북|전라북/],
  ['jeonnam-gwangju', '전남·광주', /전남|전라남|광주/],
  ['gyeongbuk-daegu', '경북·대구', /경북|경상북|대구/],
  ['gyeongnam-busan-ulsan', '경남·부산·울산', /경남|경상남|부산|울산/],
  ['jeju', '제주', /제주/],
]

const displayHires = (j) => {
  if (j?.mixed) {
    if (typeof j.disabledHires === 'number' && j.disabledHires > 0) return j.disabledHires
    if (j.mixedSliced && typeof j.hires === 'number' && j.hires > 0) return j.hires
    return null
  }
  const n = j?.disabledHires ?? j?.hires
  return typeof n === 'number' && n > 0 ? n : null
}
const displayRegion = (j) => j?.disabledRegion || (j?.mixed && !j?.mixedSliced ? '' : j?.region) || ''

export const regionsOf = (i) => {
  const reg = displayRegion(i)
  const src = [reg, i.easy?.어디서, i.org].find((s) => s && REGIONS.some(([, , re]) => re.test(s))) || ''
  const txt = src.replace(/경기도?\s*광주/g, '경기')
  return REGIONS.filter(([, , re]) => re.test(txt)).map(([slug]) => slug)
}

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])

const DOW = '일월화수목금토'
export const md = (iso) => {
  if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return '원문 확인'
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
  return `${m}/${d}(${DOW[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]})`
}

const isoDate = (v, fallback) => {
  const m = String(v || '').match(/\d{4}-\d{2}-\d{2}/)
  return m ? m[0] : fallback
}

const one = (v) => (Array.isArray(v) ? v.join(' ') : v || '')
const role = (j) => (j.verified === true && j.easy?.무슨일고용) || ''

export const makeSlug = (idOrTitle, fallbackIdx = 1) => {
  const raw = String(idOrTitle || '').trim()
  if (/^[a-zA-Z0-9_-]+$/.test(raw)) return raw.toLowerCase()
  const cleaned = raw
    .replace(/[^\w가-힣-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48)
  return cleaned || `item-${fallbackIdx}`
}

const weekLabel = (iso) => {
  const [y, m, d] = iso.split('-').map(Number)
  const w = Math.ceil(d / 7)
  return `${y}년 ${m}월 ${w}주차`
}

const daysBetween = (fromIso, toIso) => Math.round((Date.parse(toIso) - Date.parse(fromIso)) / 86400000)

const AUTHOR_SCHEMA = {
  '@type': 'Person',
  name: '모두품 운영자',
  description: '사회생활을 직접 겪어 온 장애 당사자로서, 장애인 일자리·복지·생활 정보를 한눈에 보기 쉽게 풀어 나눕니다.',
  url: `${SITE}/about/`,
}

const PUBLISHER_SCHEMA = {
  '@type': 'Organization',
  name: '모두품',
  url: `${SITE}/`,
  logo: {
    '@type': 'ImageObject',
    url: `${SITE}/brand/app-icon-192.png`,
  },
}

export const buildArticleLd = ({ path, title, desc, publishedAt, modifiedAt, extraType }) => ({
  '@context': 'https://schema.org',
  '@type': extraType ? ['Article', extraType] : 'Article',
  headline: title,
  description: desc,
  inLanguage: 'ko',
  datePublished: publishedAt,
  dateModified: modifiedAt,
  author: AUTHOR_SCHEMA,
  publisher: PUBLISHER_SCHEMA,
  mainEntityOfPage: {
    '@type': 'WebPage',
    '@id': `${SITE}${path}`,
  },
})

export const buildFaqLd = (faqs) => {
  if (!faqs || !faqs.length) return null
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: faqs.map(({ q, a }) => ({
      '@type': 'Question',
      name: q,
      acceptedAnswer: {
        '@type': 'Answer',
        text: a,
      },
    })),
  }
}

const COMMON_CSS = `
body{margin:0;font-family:-apple-system,"Apple SD Gothic Neo","Pretendard","Noto Sans KR",sans-serif;color:#1d1d1f;background:#fff;line-height:1.68;word-break:keep-all}
main{max-width:780px;margin:0 auto;padding:24px 16px 56px}
a{color:#00602f}
header{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px;border-bottom:1px solid #e5e8e6;padding-bottom:12px}
header a.home{font-weight:800;text-decoration:none;font-size:1.15rem;color:#00602f}
nav.top-nav{display:flex;flex-wrap:wrap;gap:10px}
nav.top-nav a{font-size:.9rem;text-decoration:none;color:#333;font-weight:600}
nav.top-nav a.cur{color:#00602f;text-decoration:underline;text-underline-offset:4px}
h1{font-size:1.55rem;line-height:1.35;margin:22px 0 8px;letter-spacing:-0.02em}
h2{font-size:1.14rem;margin:30px 0 10px;color:#18241d}
h3{font-size:1rem;margin:18px 0 6px;color:#1d1d1f}
.meta-bar{font-size:.86rem;color:#555;margin:0 0 16px;padding:8px 12px;background:#f5f5f7;border-radius:8px}
.sub{color:#555;margin:0 0 16px;font-size:.96rem}
.summary-box{background:#f5faf7;border:1px solid #cfe2d6;border-radius:12px;padding:16px 18px;margin:16px 0 20px}
.summary-box .label{font-size:.82rem;font-weight:700;color:#00602f;margin:0 0 6px;letter-spacing:.02em}
.summary-box ul{margin:0;padding-left:18px;list-style:disc}
.summary-box li{border:none;padding:3px 0;font-size:.96rem}
.tbl-wrap{overflow-x:auto;margin:14px 0 20px;border:1px solid #e2e6e3;border-radius:10px}
table{width:100%;border-collapse:collapse;font-size:.92rem;background:#fff}
th,td{text-align:left;padding:10px 12px;border-bottom:1px solid #ebeeec;vertical-align:top}
th{background:#f5f7f6;font-weight:700;color:#1d1d1f;white-space:nowrap}
tr:last-child td{border-bottom:none}
ul.list{padding:0;list-style:none;margin:12px 0}
ul.list li{border-top:1px solid #e5e8e6;padding:12px 0}
.d{color:#00602f;font-weight:700}
.m{color:#555;font-size:.92rem;margin-top:3px}
nav.region-nav{display:flex;flex-wrap:wrap;gap:8px;margin:12px 0 16px}
nav.region-nav a{display:inline-block;padding:6px 11px;border:1px solid #d5dfd9;border-radius:9999px;font-size:.86rem;text-decoration:none;color:#1d1d1f;background:#fff}
nav.region-nav a.on{background:#00602f;color:#fff;border-color:#00602f}
.faq{margin-top:28px;border-top:1px solid #e5e8e6;padding-top:10px}
.faq-item{padding:12px 0;border-bottom:1px solid #eef0ef}
.faq-item h3{margin:0 0 6px;font-size:.98rem;color:#00602f}
.faq-item p{margin:0;font-size:.94rem;color:#2c2c2e}
.sources{background:#fafafa;border:1px solid #e5e5e5;border-radius:10px;padding:14px 16px;margin:22px 0}
.sources ul{margin:8px 0 0;padding-left:18px;list-style:disc}
.sources li{padding:3px 0;font-size:.91rem}
.changelog{font-size:.88rem;color:#555;margin:18px 0;padding:12px 14px;border-left:3px solid #00602f;background:#f8faf9}
.disclaimer{margin:24px 0 16px;padding:14px 16px;border:1px solid #e2dfd5;background:#fcfbf7;border-radius:10px;font-size:.9rem;color:#3d3a30}
.hub-links{display:flex;flex-wrap:wrap;gap:8px;margin:18px 0 0;padding-top:14px;border-top:1px solid #e5e8e6;font-size:.88rem}
.hub-links a{text-decoration:none;padding:5px 10px;border:1px solid #d8e2dc;border-radius:9999px;color:#00602f;background:#f7faf8}
.go{display:inline-block;margin:12px 8px 0 0;padding:11px 16px;background:#00602f;color:#fff;border-radius:10px;text-decoration:none;font-weight:700;font-size:.94rem}
.go.sec{background:#eef4f0;color:#00602f;border:1px solid #c5dcd0}
footer{color:#666;font-size:.84rem;margin-top:34px;border-top:1px solid #e5e8e6;padding-top:14px}
footer a{color:#444}
`

const renderSummary = (lines) => {
  if (!lines || !lines.length) return ''
  return `<section class="summary-box" aria-label="핵심 결론 3줄 요약">
<div class="label">핵심 결론 3줄 요약</div>
<ul>${lines.slice(0, 3).map((l) => `<li>${esc(l)}</li>`).join('')}</ul>
</section>`
}

const renderTable = (headers, rows) => {
  if (!rows || !rows.length) return ''
  const ths = headers.map((h) => `<th>${esc(h)}</th>`).join('')
  const trs = rows
    .map((r) => `<tr>${r.map((cell) => `<td>${cell && cell.__html ? cell.__html : esc(cell)}</td>`).join('')}</tr>`)
    .join('\n')
  return `<div class="tbl-wrap"><table><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table></div>`
}

const htmlCell = (html) => ({ __html: html })

const renderFaqs = (faqs) => {
  if (!faqs || !faqs.length) return ''
  return `<section class="faq" aria-label="자주 묻는 질문">
<h2>자주 묻는 질문 (FAQ)</h2>
${faqs.map(({ q, a }) => `<div class="faq-item"><h3>Q. ${esc(q)}</h3><p>${esc(a)}</p></div>`).join('\n')}
</section>`
}

const renderSources = (sources) => {
  if (!sources || !sources.length) return ''
  return `<section class="sources" aria-label="근거 원문 링크">
<strong>근거 법령·공고 원문 링크</strong>
<ul>${sources
    .filter((s) => s && s.url)
    .map((s) => `<li><a href="${esc(s.url)}" rel="noopener noreferrer">${esc(s.label || s.url)}</a>${s.note ? ` — ${esc(s.note)}` : ''}</li>`)
    .join('')}</ul>
</section>`
}

const renderChangelog = (entries) => {
  if (!entries || !entries.length) return ''
  return `<section class="changelog" aria-label="변경 내역">
<strong>갱신 및 변경 내역</strong>
<div>${entries.map((e) => `${esc(e.date)} · ${esc(e.note)}`).join('<br>')}</div>
</section>`
}

const NAV_ITEMS = [
  ['/chaeyong/', '채용공고'],
  ['/chaeyong/weekly/', '주간 정리'],
  ['/bokji/', '복지제도'],
  ['/guide/', '보조기기·생활'],
  ['/career/', '취업 실무'],
  ['/rare/', '희귀질환'],
  ['/about/', '소개'],
]

export const renderPage = ({
  path,
  title,
  desc,
  publishedAt,
  modifiedAt,
  sourceLabel,
  summaryLines,
  bodyHtml,
  faqs,
  sources,
  changelog,
  extraJsonLd = [],
  pageType,
}) => {
  const canonical = `${SITE}${path}`
  const ldList = [buildArticleLd({ path, title, desc, publishedAt, modifiedAt, extraType: pageType })]
  const faqLd = buildFaqLd(faqs)
  if (faqLd) ldList.push(faqLd)
  for (const extra of extraJsonLd) if (extra) ldList.push(extra)

  const ldTags = ldList.map((obj) => `<script type="application/ld+json">${JSON.stringify(obj)}</script>`).join('\n')
  const navHtml = NAV_ITEMS.map(
    ([href, label]) => `<a href="${href}"${path === href ? ' class="cur"' : ''}>${esc(label)}</a>`
  ).join('')

  return `<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${esc(canonical)}">
<meta property="og:type" content="article">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${esc(canonical)}">
<meta property="og:site_name" content="모두품">
<meta property="article:published_time" content="${esc(publishedAt)}">
<meta property="article:modified_time" content="${esc(modifiedAt)}">
${ldTags}
<style>${COMMON_CSS}</style></head><body><main>
<header>
  <a class="home" href="${SITE}/">모두품</a>
  <nav class="top-nav" aria-label="주제별 안내">${navHtml}</nav>
</header>
<article>
<p class="meta-bar">작성일: <time datetime="${esc(publishedAt)}">${esc(publishedAt)}</time> · 최종 확인일: <time datetime="${esc(modifiedAt)}">${esc(modifiedAt)}</time>${sourceLabel ? ` · 출처: ${esc(sourceLabel)}` : ''}</p>
${renderSummary(summaryLines)}
${bodyHtml}
${renderFaqs(faqs)}
${renderSources(sources)}
${renderChangelog(changelog)}
<aside class="disclaimer" aria-label="안내 및 면책">
<strong>개인 상황은 주민센터·공단에 확인하세요.</strong> 본 페이지는 공공기관 원문 자료를 바탕으로 정리한 참고 정보입니다. 지원 자격·금액·접수 기간·의료 및 법률 판단은 연도·지자체·기관에 따라 달라질 수 있으므로 반드시 관할 주민센터, 국민건강보험공단·국민연금공단·한국장애인고용공단 또는 원문 공고에서 최종 확인하세요. (<a href="/disclaimer/">면책 고지 전문 보기</a>)
</aside>
</article>
<nav class="hub-links" aria-label="모두품 주요 메뉴">
  <a href="/chaeyong/">일자리·채용 모음</a>
  <a href="/chaeyong/weekly/">장애인 채용공고 주간 정리</a>
  <a href="/bokji/">복지제도 모음</a>
  <a href="/guide/">보조기기·생활 안내</a>
  <a href="/career/">취업 준비(자소서·면접) 안내</a>
  <a href="/rare/">희귀질환 안내</a>
  <a href="/about/">저자 소개</a>
  <a href="/policy/">운영 원칙</a>
  <a href="/disclaimer/">면책 고지</a>
</nav>
<footer>모두품(modupum.kr)은 장애 당사자가 사회생활을 하며 겪은 경험을 바탕으로, 다른 장애인분들의 사회생활에 도움이 되도록 여러 정보를 한눈에 보기 쉽게 풀어 나누는 사이트입니다. 지원서 접수나 채용 알선은 수행하지 않습니다. · <a href="/about/">저자 소개</a> · <a href="/policy/">운영 원칙</a> · <a href="/disclaimer/">면책 고지</a></footer>
</main></body></html>
`
}

const jobRow = (j) => {
  const h = displayHires(j)
  const reg = displayRegion(j)
  return [
    htmlCell(`<span class="d">${esc(md(j.end))}</span>`),
    j.org || '원문 확인',
    htmlCell(`<a href="/chaeyong/job/${encodeURIComponent(j.id)}/"><strong>${esc(j.title)}</strong></a>`),
    reg || '원문 확인',
    h ? `${h}명` : '원문 확인',
    j.mixed ? '일부 장애인 대상' : '장애인 제한경쟁',
  ]
}

const regionNav = (counts, currentSlug = '') =>
  `<nav class="region-nav" aria-label="지역별 채용공고"><a href="/chaeyong/"${currentSlug === '' ? ' class="on"' : ''}>전국 전체</a>${REGIONS.filter(
    ([slug]) => counts[slug]
  )
    .map(
      ([slug, name]) =>
        `<a href="/chaeyong/${slug}/"${currentSlug === slug ? ' class="on"' : ''}>${esc(name)} ${counts[slug]}건</a>`
    )
    .join('')}</nav>`

const readJsonSafe = async (distUrl, rel, fallback) => {
  try {
    return JSON.parse(await readFile(new URL(rel, distUrl), 'utf8'))
  } catch {
    return fallback
  }
}

export const build = async (distDir = DIST) => {
  const today = todayKst()
  const write = async (path, html) => {
    const dir = new URL(`.${path}`, distDir)
    await mkdir(dir, { recursive: true })
    await writeFile(new URL('index.html', dir), html)
  }

  const [jobsDoc, welfareDoc, guidesDoc, rareDoc, calendarDoc, linksDoc, siteDoc] = await Promise.all([
    readJsonSafe(distDir, 'data/jobs.json', { items: [] }),
    readJsonSafe(distDir, 'data/welfare.json', { items: [] }),
    readJsonSafe(distDir, 'data/guides.json', { items: [] }),
    readJsonSafe(distDir, 'data/rare.json', { groups: [], institutions: [] }),
    readJsonSafe(distDir, 'data/calendar.json', { items: [] }),
    readJsonSafe(distDir, 'data/links.json', { jobs: [], welfare: [] }),
    readJsonSafe(distDir, 'data/site.json', {}),
  ])

  const jobsDate = isoDate(jobsDoc.updatedAt, today)
  const welfareDate = isoDate(welfareDoc.updatedAt, today)
  const guidesDate = isoDate(guidesDoc.checkedAt, BASE_PUBLISHED)
  const rareDate = isoDate(rareDoc.checkedAt, BASE_PUBLISHED)
  const calendarDate = isoDate(calendarDoc.checkedAt, BASE_PUBLISHED)
  const latestDataDate = [jobsDate, welfareDate, guidesDate, rareDate, calendarDate, BASE_PUBLISHED].sort().pop()

  const sitemapEntries = new Map()
  const addUrl = (path, lastmod) => {
    const clean = path.startsWith('/') ? path : `/${path}`
    sitemapEntries.set(clean, lastmod || latestDataDate)
  }
  addUrl('/', latestDataDate)

  // =========================================================================
  // 1. 일자리·채용공고 허브 (/chaeyong/), 주간 정리 (/chaeyong/weekly/), 지역별, 공고별
  // =========================================================================
  const jobs = (jobsDoc.items || [])
    .filter((j) => j.end && j.end >= today)
    .sort((a, b) => (a.end < b.end ? -1 : a.end > b.end ? 1 : 0))
  const counts = {}
  for (const j of jobs) for (const r of regionsOf(j)) counts[r] = (counts[r] || 0) + 1

  const jobSources = [
    ...(linksDoc.jobs || []).slice(0, 4).map((l) => ({ label: `${l.name} (${l.org})`, url: l.url, note: l.desc })),
  ]

  // 1-1. /chaeyong/ 허브
  addUrl('/chaeyong/', jobsDate)
  await write(
    '/chaeyong/',
    renderPage({
      path: '/chaeyong/',
      title: `지금 지원 가능한 공공기관 장애인 채용공고는? (${jobs.length}건 마감순) | 모두품`,
      desc: `${jobsDate} 기준 접수 중인 공공기관 장애인 제한경쟁·구분모집 채용공고 ${jobs.length}건을 마감일 순 표로 정리했습니다. 지역별 필터와 원문 링크를 제공합니다.`,
      publishedAt: BASE_PUBLISHED,
      modifiedAt: jobsDate,
      sourceLabel: '공공데이터포털(잡알리오)·한국장애인고용공단·나라일터·클린아이',
      summaryLines: [
        `${jobsDate} 기준 지금 접수 중인 공공기관 장애인 채용공고는 총 ${jobs.length}건입니다.`,
        '공고는 마감일이 가까운 순서대로 정리했으며, 각 공고를 누르면 지원 자격·급여·접수 방법과 원문 링크를 바로 볼 수 있습니다.',
        '세부 접수 마감 시각, 장애유형·정도 요건, 블라인드 기재 금지 항목은 반드시 해당 기관 원문 공고에서 확인하세요.',
      ],
      bodyHtml: `<h1>지금 지원 가능한 공공기관 장애인 채용공고는? (${jobs.length}건)</h1>
<p class="sub">공공기관·지자체에서 장애인을 대상으로 모집하는 제한경쟁·구분모집 공고를 마감 순서로 모았습니다. 매주 <a href="/chaeyong/weekly/">장애인 채용공고 주간 정리</a>도 함께 갱신합니다.</p>
${regionNav(counts)}
<h2>접수 중인 채용공고 한눈에 보기</h2>
${jobs.length ? renderTable(['마감일', '기관명', '공고명', '지역', '인원', '구분'], jobs.map(jobRow)) : '<p>현재 접수 중인 공고가 없습니다.</p>'}
<div>
  <a class="go" href="/chaeyong/weekly/">장애인 채용공고 주간 정리 보기</a>
  <a class="go sec" href="/career/">자소서·면접 취업 준비 안내</a>
  <a class="go sec" href="/#/jobs">모두품 앱에서 검색·필터</a>
</div>`,
      faqs: [
        {
          q: '장애인 제한경쟁과 구분모집은 무엇이 다른가요?',
          a: '제한경쟁은 등록장애인만 지원할 수 있도록 별도 전형으로 선발하는 방식이며, 구분모집은 전체 채용 안에서 장애인 모집 분야와 인원을 따로 배정해 선발하는 방식입니다. 구체적인 장애 정도·유형 기준은 공고별로 다릅니다.',
        },
        {
          q: '모두품의 채용공고는 얼마나 자주 갱신되나요?',
          a: '공공데이터포털(잡알리오), 한국장애인고용공단, 나라일터, 클린아이 원문을 기준으로 평일 하루 3회(오전 10시·오후 2시·오후 6시 전후) 수집·검증합니다.',
        },
        {
          q: '모두품에서 바로 입사지원서를 제출할 수 있나요?',
          a: '아니요. 모두품은 공공기관 원문 공고를 모아 정리하는 정보 안내 사이트이며 지원서 접수나 채용 알선은 하지 않습니다. 각 공고 상세 페이지의 원문 링크에서 직접 지원해야 합니다.',
        },
        {
          q: '지원 전에 가장 먼저 확인할 서류와 조건은 무엇인가요?',
          a: '장애인증명서 또는 장애인등록증(복지카드) 발급 기준일, 중증장애인 확인서 필요 여부, 블라인드 채용 금지 항목(이름·학교·장애유형 기재 제한 등), 시험·면접 편의제공 신청 기한을 원문 공고에서 먼저 확인하세요.',
        },
      ],
      sources: jobSources,
      changelog: [
        { date: jobsDate, note: `접수 중인 공공기관 장애인 채용공고 ${jobs.length}건 자동 반영` },
        { date: BASE_PUBLISHED, note: 'AI 검색 인용형 텍스트 표·FAQ·JSON-LD 구조화 데이터 적용' },
      ],
    })
  )

  // 1-2. 고정 시리즈: /chaeyong/weekly/ (장애인 채용공고 주간 정리)
  const thisWeekJobs = jobs.filter((j) => {
    const d = daysBetween(today, j.end)
    return d >= 0 && d <= 7
  })
  const nextWeekJobs = jobs.filter((j) => {
    const d = daysBetween(today, j.end)
    return d >= 8 && d <= 14
  })
  const recentPosted = [...jobs]
    .filter((j) => j.start)
    .sort((a, b) => (a.start > b.start ? -1 : a.start < b.start ? 1 : 0))
    .slice(0, 10)
  const wLabel = weekLabel(jobsDate)

  addUrl('/chaeyong/weekly/', jobsDate)
  await write(
    '/chaeyong/weekly/',
    renderPage({
      path: '/chaeyong/weekly/',
      title: `[장애인 채용공고 주간 정리] ${wLabel} 공공기관 채용 어디에 지원할까? | 모두품`,
      desc: `${wLabel}(${jobsDate} 기준) 이번 주 마감 ${thisWeekJobs.length}건, 다음 주 마감 ${nextWeekJobs.length}건 등 공공기관 장애인 채용공고 주간 정리.`,
      publishedAt: BASE_PUBLISHED,
      modifiedAt: jobsDate,
      sourceLabel: '공공데이터포털·한국장애인고용공단·나라일터·클린아이',
      summaryLines: [
        `${wLabel}(${jobsDate} 확인) 기준 지금 지원 가능한 공공기관 장애인 채용공고는 총 ${jobs.length}건입니다.`,
        `7일 이내 마감 공고는 ${thisWeekJobs.length}건, 8~14일 이내 마감 공고는 ${nextWeekJobs.length}건으로 마감 임박 공고부터 우선 확인하는 것이 안전합니다.`,
        '지원서 마감 시각은 자정이 아니라 오후 5시·6시인 기관이 많으므로 반드시 각 공고 원문에서 마감 시각과 제출 서류를 확인하세요.',
      ],
      bodyHtml: `<h1>[장애인 채용공고 주간 정리] ${esc(wLabel)} 공공기관 채용 어디에 지원할까?</h1>
<p class="sub">매주 갱신되는 모두품 고정 시리즈입니다. 새 글을 중복 발행하지 않고 이 주소에서 최신 주차 기준 공고 현황과 변경 내역을 계속 업데이트합니다.</p>
<h2>1. 이번 주 마감 공고 (7일 이내 · ${thisWeekJobs.length}건)</h2>
${thisWeekJobs.length ? renderTable(['마감일', '기관명', '공고명', '지역', '인원', '구분'], thisWeekJobs.map(jobRow)) : '<p>7일 이내 마감 예정 공고가 없습니다.</p>'}
<h2>2. 다음 주 마감 공고 (8~14일 이내 · ${nextWeekJobs.length}건)</h2>
${nextWeekJobs.length ? renderTable(['마감일', '기관명', '공고명', '지역', '인원', '구분'], nextWeekJobs.map(jobRow)) : '<p>8~14일 이내 마감 예정 공고가 없습니다.</p>'}
<h2>3. 최근 등록된 공고 (최대 10건)</h2>
${recentPosted.length ? renderTable(['마감일', '기관명', '공고명', '지역', '인원', '구분'], recentPosted.map(jobRow)) : '<p>최근 등록 공고 확인 필요.</p>'}
<h2>4. 지역별 접수 공고 분포</h2>
${renderTable(
  ['지역', '접수 건수', '바로가기'],
  REGIONS.filter(([slug]) => counts[slug]).map(([slug, name]) => [
    name,
    `${counts[slug]}건`,
    htmlCell(`<a href="/chaeyong/${slug}/">${esc(name)} 공고 보기</a>`),
  ])
)}
<div>
  <a class="go" href="/chaeyong/">전체 채용공고 ${jobs.length}건 보기</a>
  <a class="go sec" href="/career/">자소서·면접 준비 체크리스트</a>
</div>`,
      faqs: [
        {
          q: '장애인 채용공고 주간 정리는 언제 갱신되나요?',
          a: '모두품의 자동 수집 일정에 맞춰 평일 하루 3회 최신 공고가 반영되며, 주간 정리 페이지에서 이번 주·다음 주 마감 공고를 한눈에 확인할 수 있습니다.',
        },
        {
          q: '마감일 당일에도 지원서를 낼 수 있나요?',
          a: '기관마다 마감 시각이 다릅니다. 오후 12시, 오후 5시, 오후 6시에 닫히는 공고가 많고 우편 접수는 소인 기준인 경우도 있어 최소 하루 전에 원문 공고를 확인하는 것이 안전합니다.',
        },
        {
          q: '근무 지역이 비어 있거나 "원문 확인"으로 나오는 공고는 어떻게 확인하나요?',
          a: '공공기관 본사·지사가 여러 곳에 있거나 원문 공고 첨부파일에만 근무지가 적힌 경우입니다. 해당 공고 상세 페이지의 원문 링크에서 근무지를 직접 확인해 주세요.',
        },
      ],
      sources: jobSources,
      changelog: [
        { date: jobsDate, note: `${wLabel} 주간 스냅샷 갱신 (전체 ${jobs.length}건 · 이번 주 마감 ${thisWeekJobs.length}건 · 다음 주 마감 ${nextWeekJobs.length}건)` },
        { date: BASE_PUBLISHED, note: '장애인 채용공고 주간 정리 고정 시리즈 개설' },
      ],
    })
  )

  // 1-3. 지역별 페이지 (/chaeyong/<slug>/)
  for (const [slug, name] of REGIONS) {
    const list = jobs.filter((j) => regionsOf(j).includes(slug))
    if (!list.length) continue
    const path = `/chaeyong/${slug}/`
    addUrl(path, jobsDate)
    await write(
      path,
      renderPage({
        path,
        title: `${name} 지역 지금 지원 가능한 장애인 채용공고는? (${list.length}건) | 모두품`,
        desc: `${jobsDate} 기준 ${name} 지역 공공기관 장애인 제한경쟁·구분모집 채용공고 ${list.length}건을 마감 순 표로 정리했습니다.`,
        publishedAt: BASE_PUBLISHED,
        modifiedAt: jobsDate,
        sourceLabel: '공공데이터포털·한국장애인고용공단·나라일터',
        summaryLines: [
          `${jobsDate} 기준 ${name} 지역에서 접수 중인 공공기관 장애인 채용공고는 총 ${list.length}건입니다.`,
          `가장 빠른 마감 공고는 ${md(list[0].end)} 마감(${list[0].org})입니다.`,
          '근무지 세부 주소와 통근·재택·편의제공 여부는 각 공고 원문에서 반드시 확인하세요.',
        ],
        bodyHtml: `<h1>${esc(name)} 지역 지금 지원 가능한 장애인 채용공고는? (${list.length}건)</h1>
<p class="sub">${esc(name)} 지역에서 접수 중인 공공기관 장애인 채용공고를 마감 순서대로 정리했습니다.</p>
${regionNav(counts, slug)}
${renderTable(['마감일', '기관명', '공고명', '지역', '인원', '구분'], list.map(jobRow))}
<div>
  <a class="go" href="/chaeyong/">전국 전체 공고 ${jobs.length}건 보기</a>
  <a class="go sec" href="/career/">공공기관 취업 실무 안내</a>
</div>`,
        faqs: [
          {
            q: `${name} 지역 공고는 해당 지역 거주자만 지원할 수 있나요?`,
            a: '기관에 따라 거주지 제한이 없는 전국 단위 공고도 있고, 지자체·지방공기업처럼 주민등록지 요건이 있는 공고도 있습니다. 각 공고 상세의 원문에서 거주지 제한 여부를 확인하세요.',
          },
          {
            q: '표에 없는 인원·급여 정보는 어디서 확인하나요?',
            a: '각 공고명을 누르면 정리된 상세 조건을 볼 수 있으며, 원문 첨부파일에만 적힌 세부 항목은 원문 공고 링크에서 직접 확인해야 합니다.',
          },
          {
            q: '장애인 취업 상담이나 동행 지원은 어디에 문의할 수 있나요?',
            a: '한국장애인고용공단(1588-1519) 지역본부·지사 또는 관할 고용복지플러스센터에서 구직 상담과 취업 지원 제도를 안내받을 수 있습니다.',
          },
        ],
        sources: jobSources,
      })
    )
  }

  // 1-4. 개별 공고 상세 (/chaeyong/job/<id>/)
  for (const j of jobs) {
    const path = `/chaeyong/job/${encodeURIComponent(j.id)}/`
    const pubAt = isoDate(j.start, jobsDate)
    addUrl(path, jobsDate)
    const e = j.verified === true ? j.easy || {} : {}
    const alio = alioUrls(j.url)
    const origUrl = alio ? alio.pc : j.url
    const linkHtml = alio
      ? `<p><a id="orig-link" class="go" href="${esc(alio.pc)}" rel="nofollow noopener noreferrer">원문 공고 보기 (PC)</a> <a class="go sec" href="${esc(alio.mobile)}" rel="nofollow noopener noreferrer">모바일 화면으로 보기</a></p><script>if(/iPhone|iPod|Windows CE|Symbian|BlackBerry|Android/i.test(navigator.userAgent)){var a=document.getElementById('orig-link');if(a){a.href=${JSON.stringify(alio.mobile)};a.textContent='원문 공고 보기 (모바일)';}}</script>`
      : `<p><a class="go" href="${esc(j.url)}" rel="nofollow noopener noreferrer">원문 공고 보기</a></p>`

    const dh = displayHires(j)
    const dr = displayRegion(j)
    const condRows = [
      ['기관명', j.org || '원문 확인'],
      ['접수 마감일', e.언제까지 || `${j.end} (${md(j.end)}, 마감 시각은 원문 확인)`],
      ['모집 구분', j.mixed ? '일부 모집 분야만 장애인 대상(구분모집)' : '장애인 제한경쟁·전형'],
      ['근무 지역', one(e.어디서) || dr || '원문 확인 필요'],
      ['모집 인원', one(e.몇명) || (dh ? `${dh}명` : '원문 확인 필요')],
    ]
    const extraFields = [
      ['무슨일고용', '직무 · 고용 형태'],
      ['누가', '지원 자격'],
      ['무슨일', '담당 업무'],
      ['일하는시간', '근무 시간'],
      ['급여', '급여 기준'],
      ['접수', '접수 방법 · 일정'],
      ['문의', '문의처'],
    ]
    for (const [k, label] of extraFields) {
      if (one(e[k])) condRows.push([label, one(e[k])])
    }

    const jobLd = {
      '@context': 'https://schema.org',
      '@type': 'JobPosting',
      title: j.title,
      description: `${j.org} 채용 공고. ${one(e.무슨일) || j.title}. 세부 자격과 접수 방법은 원문 공고 기준.`,
      datePosted: pubAt,
      validThrough: `${j.end}T23:59:59+09:00`,
      hiringOrganization: { '@type': 'Organization', name: j.org },
      jobLocation: {
        '@type': 'Place',
        address: {
          '@type': 'PostalAddress',
          addressRegion: dr || '대한민국',
          addressCountry: 'KR',
        },
      },
      url: `${SITE}${path}`,
    }

    const regLinks = regionsOf(j)
      .map((s) => {
        const found = REGIONS.find(([slug]) => slug === s)
        return found ? `<a href="/chaeyong/${s}/">${esc(found[1])} 공고 더 보기</a>` : ''
      })
      .filter(Boolean)
      .join(' · ')

    await write(
      path,
      renderPage({
        path,
        title: `${j.org} 장애인 채용, 자격·마감일·접수 방법은? (${md(j.end)} 마감) | 모두품`,
        desc: `${j.title}. ${md(j.end)} 마감${dh ? `, ${dh}명` : ''}. ${one(e.무슨일).slice(0, 80) || '세부 조건은 원문 공고 확인.'}`,
        publishedAt: pubAt,
        modifiedAt: jobsDate,
        sourceLabel: `${j.org}${j.source ? ` · ${j.source}` : ''}`,
        summaryLines: [
          `${j.org}의 "${j.title}" 공고는 ${e.언제까지 ? (/[.!?요다]$/.test(e.언제까지.trim()) ? e.언제까지.trim() : `${e.언제까지.trim().replace(/까지$/, '')}까지 접수합니다.`) : `${j.end}(${md(j.end)})까지 접수합니다.`}`,
          `근무 지역은 ${dr || '원문 확인 필요'}, 모집 인원은 ${dh ? `${dh}명` : '원문 확인 필요'}${role(j) ? `, 고용·직무는 ${role(j)}` : ''}입니다.`,
          '정확한 장애유형·정도 자격, 제출 서류, 전형 일정은 반드시 아래 원문 공고에서 최종 확인하세요.',
        ],
        bodyHtml: `<h1>${esc(j.title)}</h1>
<p class="sub"><span class="d">${esc(md(j.end))} 마감</span> · ${esc(j.org)}${dr ? ` · ${esc(dr)}` : ''}${j.mixed ? ' · 일부 모집 분야만 장애인 대상' : ''}</p>${j.mixed ? '\n<p><strong>꼭 장애인 전형(장애인 모집분야)으로 지원하세요.</strong> 일반 분야로 내면 장애인 전형으로 심사받지 못할 수 있어요.</p>' : ''}
<h2>핵심 채용 조건 정리</h2>
${renderTable(['항목', '내용 (원문 기준)'], condRows)}
${linkHtml}
<p><a class="go sec" href="/#/jobs/${encodeURIComponent(j.id)}">모두품 앱 화면에서 보기</a>${regLinks ? ` · ${regLinks}` : ''}</p>`,
        faqs: [
          {
            q: `${j.org} 공고의 접수 마감일은 언제인가요?`,
            a: `${e.언제까지 || `${j.end}(${md(j.end)}) 마감으로 확인됩니다.`} 기관 사정에 따라 마감 시각이나 일정이 변경될 수 있으므로 원문 공고를 반드시 확인하세요.`,
          },
          {
            q: '지원 자격과 제출 서류는 어디서 확인하나요?',
            a: e.누가
              ? `원문 요약 기준 주요 자격은 "${one(e.누가).slice(0, 140)}"입니다. 전체 결격사유와 증빙서류 양식은 원문 공고 첨부파일에서 확인하세요.`
              : '장애인 등록 기준, 경력·자격 요건, 제출 서류 목록은 원문 공고문과 첨부파일에서 직접 확인해야 합니다.',
          },
          {
            q: '채용 조건이나 편의제공 문의는 어디로 하나요?',
            a: e.문의
              ? `공고상 문의처는 "${one(e.문의)}"입니다. 시험·면접 편의제공 여부는 접수 전에 미리 문의하는 것이 좋습니다.`
              : '해당 기관 채용 담당 부서(원문 공고 기재 연락처)로 직접 문의해 주세요.',
          },
        ],
        sources: [
          ...(origUrl ? [{ label: `${j.org} 채용 공고 원문`, url: origUrl }] : []),
          { label: '모두품 장애인 채용공고 전체 목록', url: `${SITE}/chaeyong/` },
        ],
        extraJsonLd: [jobLd],
      })
    )
  }

  // =========================================================================
  // 2. 복지제도 허브 (/bokji/) + 개별 복지 페이지 (/bokji/<slug>/)
  // =========================================================================
  const welfareItems = welfareDoc.items || []
  const usedWelfareSlugs = new Set()
  const welfareMapped = welfareItems.map((w, idx) => {
    let slug = makeSlug(w.id || w.servId || w.title, idx + 1)
    if (usedWelfareSlugs.has(slug)) slug = `${slug}-${idx + 1}`
    usedWelfareSlugs.add(slug)
    return { ...w, slug, path: `/bokji/${slug}/` }
  })
  const welfareById = new Map(welfareMapped.map((w) => [String(w.id || ''), w]))

  const calByName = new Map((calendarDoc.items || []).map((c) => [c.name, c]))
  const coreWelfareIds = [
    'WLF00003249', // 장애인연금
    'WLF00003265', // 장애수당
    'WLF00003260', // 장애인활동지원
    'WLF00001165', // 발달장애인 주간활동서비스
    'WLF00003195', // 발달재활서비스
    'WLF00003262', // 장애아가족양육지원
    'WLF00000026', // 장애인자립자금대여
    'WLF00004639', // 전기요금 복지할인
  ]
  const coreWelfareRows = coreWelfareIds
    .map((id) => welfareById.get(id))
    .filter(Boolean)
    .map((w) => {
      const cal = calByName.get(w.title)
      return [
        htmlCell(`<a href="${w.path}"><strong>${esc(w.title)}</strong></a>`),
        w.org || '보건복지부',
        w.target || '원문 확인',
        cal ? `${cal.when} 지급` : '연중 신청·원문 확인',
        String(w.summary || '').slice(0, 75),
      ]
    })

  // 2-1. /bokji/ 허브
  addUrl('/bokji/', welfareDate)
  await write(
    '/bokji/',
    renderPage({
      path: '/bokji/',
      title: `장애인 복지제도 어떤 것을 신청할 수 있을까? (${welfareMapped.length}건 총정리) | 모두품`,
      desc: `보건복지부 복지로 공식 원문 기준 장애인연금·장애수당·활동지원·발달장애인 돌봄 등 복지제도 ${welfareMapped.length}건을 표와 원문 링크로 정리했습니다.`,
      publishedAt: BASE_PUBLISHED,
      modifiedAt: welfareDate,
      sourceLabel: '보건복지부 복지로(한국사회보장정보원)',
      summaryLines: [
        `${welfareDate} 기준 모두품에 정리된 공공 복지제도는 총 ${welfareMapped.length}건이며, 모든 항목에 복지로 공식 원문 링크를 연결했습니다.`,
        '소득·돌봄·생활감면·주거·의료 등 대표 제도(장애인연금, 장애수당, 활동지원, 발달장애인 주간활동 등)를 먼저 표로 비교할 수 있습니다.',
        '소득인정액·장애정도·지자체별 세부 기준과 연도별 지원 금액은 해마다 달라지므로 신청 전 복지로 원문과 주소지 주민센터에 확인하세요.',
      ],
      bodyHtml: `<h1>장애인 복지제도 어떤 것을 신청할 수 있을까? (${welfareMapped.length}건)</h1>
<p class="sub">보건복지부 복지로 원문 데이터를 기준으로 장애인과 가족이 신청할 수 있는 공공 복지제도를 정리했습니다. 보조기기·바우처 신청 방법은 <a href="/guide/">보조기기·생활 안내</a>에서 따로 확인할 수 있습니다.</p>
<h2>1. 자주 찾는 핵심 장애인 복지제도 비교</h2>
${renderTable(['제도명', '주관 기관', '대상 구분', '지급·신청 시기', '핵심 내용'], coreWelfareRows)}
<h2>2. 전체 복지제도 목록 (${welfareMapped.length}건)</h2>
<ul class="list">${welfareMapped
        .map(
          (w) =>
            `<li><a href="${w.path}"><strong>${esc(w.title)}</strong></a>${w.org ? ` <span class="m">· ${esc(w.org)}${w.category ? ` (${esc(w.category)})` : ''}</span>` : ''}<div class="m">${esc(String(w.summary || '').slice(0, 110))}</div></li>`
        )
        .join('\n')}</ul>
<div>
  <a class="go" href="/#/welfare">모두품 앱에서 조건 검색</a>
  <a class="go sec" href="/guide/">보조기기·생활 바우처 안내</a>
  <a class="go sec" href="/chaeyong/">장애인 채용공고 모음</a>
</div>`,
      faqs: [
        {
          q: '장애인 복지제도는 어디에서 신청할 수 있나요?',
          a: '대부분의 중앙부처 복지제도는 주소지 읍·면·동 행정복지센터(주민센터) 방문 신청 또는 복지로(bokjiro.go.kr) 온라인 신청으로 접수합니다. 제도마다 대리 신청 가능 여부와 구비 서류가 다르므로 신청 전 확인이 필요합니다.',
        },
        {
          q: '장애인연금과 장애수당은 매월 언제 지급되나요?',
          a: `보건복지부 안내(${calendarDate} 확인) 기준으로 장애인연금·장애수당·장애아동수당은 매월 20일 지급이 원칙이며, 20일이 주말·공휴일이면 직전 평일에 지급됩니다.`,
        },
        {
          q: '지원 금액과 소득 기준이 표에 없는 이유는 무엇인가요?',
          a: '기준중위소득과 선정기준액, 급여액은 매년 고시로 변동됩니다. 모두품은 원문 미확인 숫자를 임의로 적지 않으며, 최신 금액은 각 제도의 복지로 공식 원문과 주민센터에서 확인하도록 연결합니다.',
        },
        {
          q: '보조기기 지원이나 바우처 신청 방법은 어디서 보나요?',
          a: '장애인보조기기 교부·건강보험 급여·정보통신보조기기·보조공학기기 및 스포츠·에너지·평생교육 바우처는 모두품 보조기기·생활 안내(/guide/)에 별도로 묶어 정리했습니다.',
        },
      ],
      sources: [
        ...(linksDoc.welfare || []).map((l) => ({ label: `${l.name} (${l.org})`, url: l.url, note: l.desc })),
        { label: '보건복지부 장애인연금·수당 안내', url: 'https://www.mohw.go.kr/menu.es?mid=a10710030100' },
      ],
      changelog: [
        { date: welfareDate, note: `복지로 기준 복지제도 ${welfareMapped.length}건 최신 데이터 동기화` },
        { date: BASE_PUBLISHED, note: '핵심 복지 비교 표·FAQ·JSON-LD 구조화 데이터 적용' },
      ],
    })
  )

  // 2-2. 개별 복지제도 페이지 (/bokji/<slug>/)
  for (const w of welfareMapped) {
    addUrl(w.path, welfareDate)
    const cal = calByName.get(w.title)
    const govLd = {
      '@context': 'https://schema.org',
      '@type': 'GovernmentService',
      name: w.title,
      description: w.summary || `${w.title} 지원 안내`,
      serviceType: w.category || '장애인 복지서비스',
      provider: { '@type': 'GovernmentOrganization', name: w.org || w.source || '보건복지부·지자체' },
      audience: { '@type': 'Audience', audienceType: w.target || '장애인 및 지원 대상 가구' },
      url: `${SITE}${w.path}`,
    }

    const wRows = [
      ['제도명', w.title],
      ['주관 기관', w.org || '원문 확인'],
      ['분야', w.category || '복지지원'],
      ['지원 대상', w.target || '세부 대상은 복지로 원문 확인 필요'],
      ['지원 내용 요약', w.summary || '상세 지원 내용은 공식 원문에서 확인해 주세요.'],
      ['지급·신청 시기', cal ? cal.when : '연중 신청 또는 공고 시기 확인 필요'],
      ['신청·문의처', '주소지 읍·면·동 주민센터, 복지로(bokjiro.go.kr), 보건복지상담센터 129'],
    ]

    await write(
      w.path,
      renderPage({
        path: w.path,
        title: `${w.title}, 누가 어떻게 신청할 수 있을까? | 모두품`,
        desc: `${w.title} (${w.org || '공공기관'}) 지원 대상, 핵심 내용, 신청 방법 및 복지로 공식 원문 안내.`,
        publishedAt: BASE_PUBLISHED,
        modifiedAt: welfareDate,
        sourceLabel: `${w.org || '공공기관'} · ${w.source || '복지로'}`,
        summaryLines: [
          `${w.title}은(는) ${w.org || '공공기관'}에서 주관하는 ${w.category || '복지'} 지원 제도입니다.`,
          String(w.summary || '세부 지원 내용은 복지로 공식 원문에서 확인할 수 있습니다.'),
          '정확한 소득·재산 기준, 지원 금액, 구비 서류는 개인 가구 상황에 따라 다르므로 복지로 원문과 관할 주민센터에 확인하세요.',
        ],
        bodyHtml: `<h1>${esc(w.title)}, 누가 어떻게 신청할 수 있을까?</h1>
<p class="sub">${esc(w.org || '공공 복지 제도')} · 출처: ${esc(w.source || '복지로')}</p>
<h2>제도 핵심 요약 표</h2>
${renderTable(['구분', '내용'], wRows)}
<div>
  ${w.url ? `<a class="go" href="${esc(w.url)}" rel="noopener noreferrer">복지로 공식 원문 안내 보기</a>` : ''}
  <a class="go sec" href="/bokji/">전체 복지제도 ${welfareMapped.length}건 보기</a>
  <a class="go sec" href="/guide/">보조기기·생활 안내</a>
</div>`,
        faqs: [
          {
            q: `${w.title}의 지원 대상은 누구인가요?`,
            a: w.target
              ? `복지로 분류 기준 대상은 "${w.target}"입니다. 나이·장애정도·소득인정액 등 세부 선정 기준은 복지로 원문에서 확인해야 합니다.`
              : '세부 선정 기준(장애정도, 소득·재산 요건 등)은 복지로 공식 원문과 관할 주민센터에서 확인해야 합니다.',
          },
          {
            q: `${w.title}은(는) 어디에서 신청하나요?`,
            a: '일반적으로 주소지 읍·면·동 행정복지센터(주민센터) 방문 또는 복지로 온라인으로 신청하며, 일부 고용·교육·지자체 제도는 해당 기관 누리집이나 지사에서 접수합니다. 정확한 신청 경로는 원문 링크를 확인하세요.',
          },
          {
            q: '지원 금액이나 중복 수급 가능 여부는 어떻게 알 수 있나요?',
            a: '유사 복지사업과의 중복 지원 제한 및 연도별 급여액은 가구 여건에 따라 다릅니다. 신청 전 보건복지상담센터(129) 또는 주소지 주민센터에서 본인 기준 적용 여부를 확인하세요.',
          },
        ],
        sources: [
          ...(w.url ? [{ label: `${w.title} 복지로 공식 원문`, url: w.url }] : []),
          { label: '모두품 장애인 복지제도 모음', url: `${SITE}/bokji/` },
        ],
        extraJsonLd: [govLd],
      })
    )
  }

  // =========================================================================
  // 3. 보조기기·생활 허브 (/guide/) + 개별 가이드 (/guide/<slug>/)
  // =========================================================================
  const guideItems = guidesDoc.items || []
  const assistiveIds = [
    'WLF00003211', // 장애인보조기기 교부
    'WLF00001136', // 보험급여(건강보험 장애인보조기기)
    'WLF00000067', // 의료급여 장애인보조기기 지원
    'WLF00001062', // 정보통신보조기기 보급
    'WLF00003231', // 보조공학기기지원
  ]
  const assistiveRows = assistiveIds
    .map((id) => welfareById.get(id))
    .filter(Boolean)
    .map((w) => [
      htmlCell(`<a href="${w.path}"><strong>${esc(w.title)}</strong></a>`),
      w.org || '원문 확인',
      w.target || '원문 확인',
      String(w.summary || '').slice(0, 80),
      htmlCell(w.url ? `<a href="${esc(w.url)}" rel="noopener noreferrer">복지로 원문</a>` : '원문 확인'),
    ])

  const guideMapped = guideItems.map((g, idx) => {
    const slug = makeSlug(g.id || g.key || g.name || g.title, idx + 1)
    return { ...g, slug, path: `/guide/${slug}/` }
  })

  const guideTableRows = guideMapped.map((g) => {
    const facts = Array.isArray(g.facts) ? g.facts : []
    const findFact = (kw) => {
      const f = facts.find((x) => Array.isArray(x) && String(x[0]).includes(kw))
      return f ? f[1] : '원문 확인'
    }
    return [
      htmlCell(`<a href="${g.path}"><strong>${esc(g.name || g.title)}</strong></a>`),
      findFact('대상'),
      findFact('시기'),
      findFact('신청'),
    ]
  })

  const calRows = (calendarDoc.items || []).slice(0, 10).map((c) => [
    c.name,
    c.when,
    c.target,
    htmlCell(c.source ? `<a href="${esc(c.source)}" rel="noopener noreferrer">${esc(c.sourceLabel || '원문')}</a>` : '원문 확인'),
  ])

  const guideHubDate = [welfareDate, guidesDate, calendarDate].sort().pop()
  addUrl('/guide/', guideHubDate)
  await write(
    '/guide/',
    renderPage({
      path: '/guide/',
      title: '장애인 보조기기·생활 바우처는 어떻게 신청할까? | 모두품',
      desc: '장애인보조기기 교부·건강보험·의료급여·정보통신보조기기·보조공학기기 5대 지원과 스포츠·에너지·평생교육·안마 바우처 신청 방법을 표로 정리했습니다.',
      publishedAt: BASE_PUBLISHED,
      modifiedAt: guideHubDate,
      sourceLabel: '복지로·국민체육진흥공단·에너지바우처·보건복지부·지자체 공고',
      summaryLines: [
        '장애인 보조기기는 목적(일상생활·의료·정보통신·직장근무)에 따라 보건복지부, 건강보험공단, 과기정통부, 고용노동부(공단) 등 신청 기관이 다릅니다.',
        '스포츠강좌이용권, 에너지바우처, 평생교육이용권, 시각장애인 안마서비스는 정해진 접수 기간이나 지자체 공고 일정에 맞춰 신청해야 합니다.',
        '품목별 지원 한도와 본인부담률, 지역별 접수 일정은 매년 바뀌므로 신청 전 공식 원문과 주민센터·공단에 확인하세요.',
      ],
      bodyHtml: `<h1>장애인 보조기기·생활 바우처는 어떻게 신청할까?</h1>
<p class="sub">일상생활에 필요한 보조기기 공공 지원 5종과 주요 생활 바우처·지급 일정을 원문 기준으로 한곳에 정리했습니다.</p>
<h2>1. 장애인 보조기기 공공 지원 5종 비교</h2>
${renderTable(['지원 제도', '주관 기관', '대상 구분', '지원 요약', '원문'], assistiveRows)}
<h2>2. 주요 생활 바우처·이용권 신청 안내 (${guideMapped.length}건)</h2>
${renderTable(['제도명', '대상 (확인 기준)', '접수 시기', '신청 방법'], guideTableRows)}
<h2>3. 매월·연간 주요 복지 지급·신청 달력 (${esc(calendarDate)} 확인)</h2>
${renderTable(['제도·일정', '시기', '대상', '근거 원문'], calRows)}
<div>
  <a class="go" href="/#/apply">모두품 신청 안내 탭 보기</a>
  <a class="go sec" href="/bokji/">전체 복지제도 ${welfareMapped.length}건</a>
  <a class="go sec" href="/rare/">희귀질환 의료비·돌봄 안내</a>
</div>`,
      faqs: [
        {
          q: '장애인 보조기기 지원 제도가 여러 개인데 어디부터 확인해야 하나요?',
          a: '기초생활수급자·차상위 일상 보조기기는 주민센터(장애인보조기기 교부), 건강보험 급여 품목(보청기·휠체어 등)은 국민건강보험공단, 화면낭독기 등 IT 기기는 정보통신보조기기 보급, 직장 업무용 기기는 한국장애인고용공단(보조공학기기지원)에서 확인합니다.',
        },
        {
          q: '생활 바우처는 연중 아무 때나 신청할 수 있나요?',
          a: '아니요. 장애인 스포츠강좌이용권이나 평생교육이용권처럼 연 1~2회 정해진 기간에만 접수하는 제도가 많습니다. 거주 지역 공고와 신청 누리집 일정을 미리 확인해야 합니다.',
        },
        {
          q: '시각장애인 안마서비스(안마바우처)는 시각장애인만 신청할 수 있나요?',
          a: '아니요. 이름과 달리 시각장애인 안마사가 서비스를 제공하는 지역사회서비스로, 지자체 기준에 맞는 근골격·신경·순환계 질환자나 지체·뇌병변 등록장애인 등이 신청 대상에 포함됩니다. 거주 지자체 공고를 확인하세요.',
        },
        {
          q: '장애인 전기요금 할인 등 생활요금 감면은 어디서 확인하나요?',
          a: '모두품 복지제도 모음(/bokji/)에서 전기요금 복지할인 등 감면 제도와 복지로 원문 링크를 확인할 수 있으며, 주민센터에서 요금 감면 일괄 신청 가능 여부도 안내받을 수 있습니다.',
        },
      ],
      sources: [
        { label: '복지로 장애인 복지서비스 검색', url: 'https://www.bokjiro.go.kr' },
        { label: '장애인 스포츠강좌이용권 누리집', url: 'https://dvoucher.kspo.or.kr/main.do' },
        { label: '에너지바우처 신청 안내', url: 'https://www.energyv.or.kr/info/apl_info.do' },
        { label: '한국장애인고용공단 (보조공학기기·근로지원)', url: 'https://www.kead.or.kr' },
      ],
      changelog: [
        { date: guideHubDate, note: '보조기기 5종(복지로 연동) · 생활 바우처 4종 · 지급 달력 표 통합 구성' },
        { date: guidesDate, note: '생활 바우처 4종 원문 공고 기준 확인' },
      ],
    })
  )

  // 3-2. 개별 가이드 페이지 (/guide/<slug>/)
  for (const g of guideMapped) {
    const nm = g.name || g.title || '신청 안내'
    const gDate = isoDate(g.checkedAt || guidesDoc.checkedAt, guidesDate)
    addUrl(g.path, gDate)
    const facts = Array.isArray(g.facts) ? g.facts : []
    const factRows = facts.map((f) => (Array.isArray(f) ? [f[0], f[1]] : ['확인 사항', String(f)]))
    const links = (Array.isArray(g.links) ? g.links : [])
      .map((l) => (typeof l === 'string' ? { label: '공식 신청 페이지', url: l } : { label: l.label || l.title || '공식 신청 페이지', url: l.url }))
      .filter((l) => l.url)

    await write(
      g.path,
      renderPage({
        path: g.path,
        title: `${nm}, 신청 대상과 방법은? | 모두품`,
        desc: `${nm}${g.aka ? `(${g.aka})` : ''} 신청 대상, 지원 내용, 접수 시기, 공식 신청 링크 정리 (${gDate} 확인).`,
        publishedAt: gDate,
        modifiedAt: gDate,
        sourceLabel: links[0]?.label || '공식 기관 공고',
        summaryLines: [
          g.summary || `${nm}의 신청 대상과 방법을 공식 공고 기준으로 정리했습니다.`,
          factRows[0] ? `${factRows[0][0]}: ${factRows[0][1]}` : '세부 대상 기준은 공식 원문에서 확인하세요.',
          `본 안내는 ${gDate} 확인 기준이며, 다음 회차 접수 기간과 지자체별 세부 기준은 반드시 공식 누리집·주민센터에서 확인하세요.`,
        ],
        bodyHtml: `<h1>${esc(nm)}, 신청 대상과 방법은?</h1>
${g.aka ? `<p class="sub">${esc(g.aka)}</p>` : ''}
<h2>핵심 조건 정리 표</h2>
${renderTable(['항목', '확인 내용'], factRows)}
<div>
  ${links.map((l) => `<a class="go" href="${esc(l.url)}" rel="noopener noreferrer">${esc(l.label)}</a>`).join('')}
  <a class="go sec" href="/guide/">보조기기·생활 안내로 돌아가기</a>
</div>`,
        faqs: [
          {
            q: `${nm}은(는) 누가 신청할 수 있나요?`,
            a: (factRows.find(([k]) => String(k).includes('대상')) || [, '세부 대상은 공식 공고를 확인하세요.'])[1],
          },
          {
            q: `${nm} 신청 방법과 접수 시기는 어떻게 되나요?`,
            a: [
              (factRows.find(([k]) => String(k).includes('신청')) || [])[1],
              (factRows.find(([k]) => String(k).includes('시기')) || [])[1],
            ]
              .filter(Boolean)
              .join(' ') || '공식 신청 누리집 또는 주소지 주민센터에서 확인하세요.',
          },
          {
            q: '지자체마다 기준이나 일정이 다를 수 있나요?',
            a: '네. 바우처·이용권 사업은 연도별 예산과 광역·기초자치단체 공고에 따라 모집 시기와 기준이 달라질 수 있으므로 거주지 공고를 최종 확인해야 합니다.',
          },
        ],
        sources: [...links, { label: '모두품 보조기기·생활 안내', url: `${SITE}/guide/` }],
      })
    )
  }

  // =========================================================================
  // 4. 취업 실무(자소서·면접) 허브 (/career/)
  // =========================================================================
  const careerSupportIds = [
    'WLF00004655', // 장애인취업성공패키지
    'WLF00004654', // 장애인인턴제
    'WLF00003259', // 중증장애인지원고용
    'WLF00006252', // 근로지원인 지원
    'WLF00003231', // 보조공학기기지원
    'WLF00001154', // 중증장애인근로자 출퇴근비용 지원 사업
    'WLF00000025', // 장애인일자리지원
  ]
  const careerSupportRows = careerSupportIds
    .map((id) => welfareById.get(id))
    .filter(Boolean)
    .map((w) => [
      htmlCell(`<a href="${w.path}"><strong>${esc(w.title)}</strong></a>`),
      w.org || '고용노동부',
      w.target || '원문 확인',
      String(w.summary || '').slice(0, 78),
    ])

  addUrl('/career/', welfareDate)
  await write(
    '/career/',
    renderPage({
      path: '/career/',
      title: '공공기관 장애인 제한경쟁 자소서·면접, 무엇을 먼저 준비할까? | 모두품',
      desc: '공공기관 장애인 채용 공고 점검표, 블라인드·증빙서류 확인, 직무기술서 기반 자소서·면접 준비 순서와 고용노동부·공단 취업지원 제도를 정리했습니다.',
      publishedAt: BASE_PUBLISHED,
      modifiedAt: welfareDate,
      sourceLabel: '한국장애인고용공단·잡알리오·나라일터·고용노동부(복지로)',
      summaryLines: [
        '공공기관 장애인 제한경쟁·구분모집 준비는 ① 공고 자격·증빙 점검 → ② 직무기술서 기준 자소서 작성 → ③ 블라인드 위반 및 편의제공 사전 확인 순서로 진행하는 것이 안전합니다.',
        '자기소개서와 면접에서는 추상적 각오보다 공고 직무기술서에 적힌 업무(행정·문서·민원·데이터 등)와 본인 경험을 구체적 사례로 연결하는 것이 핵심입니다.',
        '취업 준비와 입사 후 적응 과정에서는 장애인취업성공패키지, 장애인인턴제, 근로지원인, 보조공학기기, 출퇴근비용 지원 등 공공 고용지원 제도를 함께 활용할 수 있습니다.',
      ],
      bodyHtml: `<h1>공공기관 장애인 제한경쟁 자소서·면접, 무엇을 먼저 준비할까?</h1>
<p class="sub">장애 당사자 취업 준비 관점과 공공기관 채용 공고 실무 기준으로, 지원 전 점검표부터 자소서·면접 준비 포인트, 공식 취업지원 제도까지 한곳에 정리했습니다.</p>
<h2>1. 지원서 내기 전 공고에서 반드시 확인할 6가지</h2>
${renderTable(
  ['점검 항목', '확인할 내용', '놓치기 쉬운 포인트'],
  [
    ['지원 자격', '장애 유형·정도, 경력·자격증, 거주지·연령 제한', '중증장애인 한정 여부, 장애인등록증 발급 기준일'],
    ['증빙 서류', '장애인증명서, 복지카드, 중증장애인확인서, 경력증명서', '공고일 이후 발급본 요구 여부, 서류 제출 시점(접수 시 vs 면접 시)'],
    ['추천·전형', '한국장애인고용공단 추천 필요 여부, 제한경쟁/구분모집 구분', '공단 추천 마감일이 기관 접수 마감보다 빠른 경우 있음'],
    ['블라인드 기준', '성명·학교명·출신지·가족관계·장애유형 기재 금지 범위', '파일명·이메일 주소·자소서 본문 간접 기재 감점·불합격 주의'],
    ['근무 환경', '근무지 위치·접근성, 근무시간(전일/단시간), 수습·전환 조건', '계약직·체험형 인턴·무기계약직·정규직 구분 및 연장 가능 여부'],
    ['시험·면접 편의', '확대시험지, 시간 연장, 대필, 수어통역, 휠체어 접근 등', '대부분 원서 접수 기간 안에 별도 증빙과 함께 사전 신청 필요'],
  ]
)}
<h2>2. 공공기관 채용 용어 쉽게 보기</h2>
${renderTable(
  ['용어', '뜻'],
  [
    ['제한경쟁', '등록장애인 등 정해진 요건을 갖춘 지원자끼리만 경쟁하는 전형'],
    ['구분모집', '전체 채용 안에서 장애인 모집 분야와 선발 인원을 따로 배정해 뽑는 방식'],
    ['정규직 / 공무직(무기계약직)', '정해진 계약 종료일 없이 정년까지 계속 근무하는 형태(기관 규정 확인 필요)'],
    ['기간제 / 체험형 인턴', '정해진 계약 기간 동안 근무하는 형태(정규직 전환 여부·가점 여부는 공고별 상이)'],
    ['시보·수습 기간', '임용·입사 후 일정 기간(예: 3~6개월) 직무 적합성을 확인하는 기간'],
  ]
)}
<h2>3. 자기소개서·직무기술서·면접 실무 정리</h2>
<ul class="list">
  <li><strong>직무기술서 먼저 읽기</strong>: 공고 첨부파일의 직무수행내용·필요지식·필요기술을 체크하고, 자소서 문항마다 해당 직무와 맞닿은 경험(업무·교육·봉사·프로젝트)을 1~2개씩 배치합니다.</li>
  <li><strong>경험은 상황-역할-결과 순으로</strong>: 막연한 성실함 대신 "어떤 상황에서, 내가 맡은 구체적 역할이 무엇이었고, 어떤 방식·도구로 문제를 정리했는지" 사실 중심으로 적습니다.</li>
  <li><strong>블라인드 금지 항목 최종 점검</strong>: 제출 전 본문과 파일명에서 학교명, 출신 지역, 가족 직업, 특정 기관 실명 제한 사항이 빠졌는지 다시 읽습니다.</li>
  <li><strong>면접과 합리적 편의제공</strong>: 직무 수행 방식과 협업 방법을 차분히 설명할 수 있게 준비하고, 면접장 이동·의사소통에 필요한 편의제공은 공고 안내 기한 안에 미리 요청합니다.</li>
</ul>
<h2>4. 함께 활용할 수 있는 공공 취업지원 제도 (${careerSupportRows.length}종)</h2>
${renderTable(['제도명', '주관 기관', '대상 구분', '지원 요약'], careerSupportRows)}
<div>
  <a class="go" href="/chaeyong/">지금 접수 중인 장애인 채용공고 (${jobs.length}건)</a>
  <a class="go sec" href="/chaeyong/weekly/">장애인 채용공고 주간 정리</a>
  <a class="go sec" href="/guide/">보조기기·생활 안내</a>
</div>`,
      faqs: [
        {
          q: '공공기관 블라인드 채용에서 장애 사실은 자소서에 써도 되나요?',
          a: '기관마다 기준이 다릅니다. 장애인 제한경쟁 전형이라도 자소서 본문에 특정 장애유형이나 개인 신상을 유추할 수 있는 표현을 제한하는 공고가 있으므로, 반드시 해당 공고의 블라인드 작성 주의사항을 먼저 확인하세요.',
        },
        {
          q: '시험이나 면접에서 편의제공(시간 연장, 확대지 등)은 언제 신청하나요?',
          a: '대부분 입사지원서 접수 기간 안에 편의제공 신청서와 의사 소견서·장애인증명서 등 증빙을 함께 제출해야 합니다. 마감 후에는 반영이 어려운 경우가 많으니 접수 전 공고문을 확인하세요.',
        },
        {
          q: '입사 후 업무 보조가 필요하면 어떤 제도를 알아볼 수 있나요?',
          a: '한국장애인고용공단의 근로지원인 지원, 보조공학기기지원, 중증장애인근로자 출퇴근비용 지원 등이 있습니다. 대상 요건과 사업주 동의 절차는 공단(1588-1519)에 확인하세요.',
        },
        {
          q: '공공기관 채용공고는 어디서 가장 빠르게 찾을 수 있나요?',
          a: '잡알리오(공공기관), 나라일터(국가·지자체), 클린아이(지방공기업), 한국장애인고용공단(워크투게더)이 대표 1차 출처이며, 모두품 채용공고 모음(/chaeyong/)에서 하루 3회 통합 정리해 제공합니다.',
        },
        {
          q: '경력이 없어도 지원할 수 있는 공공기관 장애인 전형이 있나요?',
          a: '체험형 인턴, 사무보조 기간제, 신입 제한경쟁 공고는 경력 제한이 없는 경우가 많습니다. 다만 임기제 공무원·전문직 공고는 실무경력 요건이 붙으므로 각 공고의 지원 자격을 확인하세요.',
        },
      ],
      sources: [
        ...(linksDoc.jobs || []).map((l) => ({ label: `${l.name} (${l.org})`, url: l.url, note: l.desc })),
        { label: '한국장애인고용공단 근로지원인 안내', url: 'https://www.kead.or.kr/sprlbsprt/cntntsPage.do?menuId=MENU0632' },
      ],
      changelog: [
        { date: welfareDate, note: `고용노동부·복지로 취업지원 제도 ${careerSupportRows.length}종 연동 및 현재 채용 ${jobs.length}건 연결` },
        { date: BASE_PUBLISHED, note: '취업 준비(자소서·면접) 안내 신규 개설' },
      ],
    })
  )

  // =========================================================================
  // 5. 희귀질환 안내 (/rare/)
  // =========================================================================
  const rareGroups = rareDoc.groups || []
  const rareSectionsHtml = rareGroups
    .map((grp) => {
      const itemsHtml = (grp.items || [])
        .map((it) => {
          const rows = (it.facts || []).map((f) => (Array.isArray(f) ? [f[0], f[1]] : ['안내', String(f)]))
          const lks = (it.links || [])
            .filter((l) => l.url)
            .map((l) => `<a href="${esc(l.url)}" rel="noopener noreferrer">${esc(l.label || '원문')}</a>`)
            .join(' · ')
          return `<h3>${esc(it.name)}</h3>
<p>${esc(it.summary || '')}</p>
${renderTable(['구분', '내용'], rows)}
${lks ? `<p class="m">원문: ${lks}</p>` : ''}`
        })
        .join('\n')
      return `<h2>${esc(grp.title)}</h2>${itemsHtml}`
    })
    .join('\n')

  const rareInstRows = (rareDoc.institutions || []).map((inst) => [
    htmlCell(`<a href="${esc(inst.url)}" rel="noopener noreferrer"><strong>${esc(inst.name)}</strong></a>`),
    inst.org || '',
    inst.desc || '',
  ])

  addUrl('/rare/', rareDate)
  await write(
    '/rare/',
    renderPage({
      path: '/rare/',
      title: '희귀질환 산정특례와 의료비 지원, 어떻게 신청할까? | 모두품',
      desc: `질병관리청 희귀질환 헬프라인·국민건강보험공단 원문 기준 산정특례 등록, 의료비 지원사업, 본인부담상한제, 재난적의료비, 장애등록·활동지원 정리 (${rareDate} 확인).`,
      publishedAt: rareDate,
      modifiedAt: rareDate,
      sourceLabel: '질병관리청 희귀질환 헬프라인·국민건강보험공단·보건복지부',
      summaryLines: [
        '희귀질환 의료비 부담을 줄이려면 먼저 담당 의사 확인을 거쳐 건강보험 산정특례에 등록하는 것이 출발점입니다.',
        '산정특례 이후 소득·재산 기준에 해당하면 희귀질환자 의료비 지원사업(관할 보건소·헬프라인), 본인부담상한제, 재난적의료비 지원을 단계적으로 확인할 수 있습니다.',
        '진단·치료·질환별 급여 여부 등 의학적 판단은 담당 전문의와 국민건강보험공단(1577-1000)·보건소에서 최종 확인하세요.',
      ],
      bodyHtml: `<h1>희귀질환 산정특례와 의료비 지원, 어떻게 신청할까?</h1>
<p class="sub">질병관리청 희귀질환 헬프라인·국민건강보험공단·보건복지부 공식 원문을 기준으로 정리했습니다. 의료적 진단이나 처방 조언은 제공하지 않습니다.</p>
${rareSectionsHtml}
<h2>공식 상담·확인 기관</h2>
${renderTable(['기관·서비스', '운영', '내용'], rareInstRows)}
<div>
  <a class="go" href="/#/rare">모두품 앱 희귀질환 화면 열기</a>
  <a class="go sec" href="/bokji/">전체 복지제도 모음</a>
</div>`,
      faqs: [
        {
          q: '희귀질환 의료비 지원사업은 산정특례 등록 없이도 신청할 수 있나요?',
          a: '아니요. 질병관리청 안내 기준 신청 질환이 건강보험 산정특례에 먼저 등록되어 있어야 하며, 환자 가구와 부양의무자 가구의 소득·재산 기준을 충족해야 합니다.',
        },
        {
          q: '의료비 지원사업 신청 전에 이미 낸 병원비도 소급 지원되나요?',
          a: '아니요. 공식 안내 기준 신청일 이전에 지출한 의료비는 지원하지 않으므로, 해당 가능성이 있으면 관할 보건소에 먼저 문의하는 것이 중요합니다.',
        },
        {
          q: '희귀질환자도 장애인 등록이나 활동지원을 신청할 수 있나요?',
          a: '장애정도판정기준에 해당하는 경우 전문의 진단서 제출과 국민연금공단 심사를 거쳐 장애인 등록 및 활동지원 서비스 종합조사를 신청할 수 있습니다. 개인 해당 여부는 주민센터와 전문의에 확인하세요.',
        },
        {
          q: '산정특례 본인부담률과 적용 시기는 어디서 확인하나요?',
          a: '제도 변경 사항과 본인 질환의 산정특례 적용 여부는 국민건강보험공단(1577-1000) 또는 질병관리청 희귀질환 헬프라인에서 최신 기준을 확인하세요.',
        },
      ],
      sources: (rareDoc.institutions || []).map((i) => ({ label: `${i.name} (${i.org})`, url: i.url, note: i.desc })),
      changelog: [{ date: rareDate, note: '질병관리청 헬프라인·건강보험공단·보건복지부 원문 기준 전체 확인' }],
    })
  )

  // =========================================================================
  // 6. 신뢰 페이지 3종: /about/, /policy/, /disclaimer/
  // =========================================================================
  addUrl('/about/', BASE_PUBLISHED)
  await write(
    '/about/',
    renderPage({
      path: '/about/',
      title: '모두품 저자 소개 · 누가 왜 운영할까? | 모두품',
      desc: '장애 당사자가 사회생활 경험을 바탕으로 장애인 채용·복지·생활 정보를 한눈에 보기 쉽게 풀어 나누는 모두품을 소개합니다.',
      publishedAt: BASE_PUBLISHED,
      modifiedAt: latestDataDate,
      sourceLabel: '모두품 운영 안내',
      pageType: 'AboutPage',
      summaryLines: [
        '모두품(modupum.kr)은 장애인과 가족이 흩어진 공공기관 장애인 채용공고와 복지·생활 정보를 한곳에서 쉽게 찾도록 만든 무료 정보 사이트입니다.',
        '장애 당사자인 운영자가 사회생활을 하며 겪은 경험을 바탕으로, 다른 장애인분들의 사회생활에 도움이 되도록 어려운 공고와 복지 문서를 쉬운 말과 표로 풀어 나눕니다.',
        '회원가입, 유료 결제, 광고성 알선 없이 1차 공공 원문만 연결하며, 모든 정보의 최종 확인은 원문 기관·주민센터·공단을 기준으로 합니다.',
      ],
      bodyHtml: `<h1>모두품 저자 소개 · 누가 왜 운영할까?</h1>
<p class="sub">장애인 일자리·복지·생활 정보를 원문 기준으로 꾸준히 정리하고 있습니다.</p>
<h2>1. 운영자 소개</h2>
${renderTable(
  ['항목', '내용'],
  [
    ['사이트명', '모두품 (https://modupum.kr)'],
    ['만드는 사람', '사회생활을 직접 겪어 온 장애 당사자'],
    ['다루는 4대 분야', '① 공공기관 장애인 채용공고 ② 장애인 복지제도 ③ 보조기기·생활 바우처 ④ 취업 실무(자소서·면접)'],
    ['연계 채널', htmlCell('공식 누리집 <a href="https://modupum.kr/">modupum.kr</a> · 공식 블로그 <a href="https://blog.naver.com/chairman-" rel="noopener noreferrer">네이버 블로그</a>')],
    ['운영 방식', '가입·로그인·광고 없음, 채용 알선·지원서 대리 접수 미수행'],
  ]
)}
<h2>2. 모두품 주요 안내</h2>
<ul class="list">
  <li><a href="/chaeyong/"><strong>일자리·채용공고 모음</strong></a> — 지금 접수 중인 공공기관 장애인 제한경쟁·구분모집 공고와 <a href="/chaeyong/weekly/">주간 정리</a></li>
  <li><a href="/bokji/"><strong>복지제도 모음</strong></a> — 복지로 공식 원문 기반 장애인 복지제도 ${welfareMapped.length}건</li>
  <li><a href="/guide/"><strong>보조기기·생활 안내</strong></a> — 보조기기 5대 공공 지원, 생활 바우처 신청 방법, 지급 달력</li>
  <li><a href="/career/"><strong>취업 준비(자소서·면접) 안내</strong></a> — 공고 점검표, 블라인드·증빙 체크, 고용지원 제도</li>
</ul>
${siteDoc.feedbackUrl ? `<p><a class="go" href="${esc(siteDoc.feedbackUrl)}" rel="noopener noreferrer">오류 제보·의견 보내기</a> <a class="go sec" href="/policy/">운영·편집 원칙 보기</a></p>` : '<p><a class="go sec" href="/policy/">운영·편집 원칙 보기</a></p>'}`,
      faqs: [
        {
          q: '모두품은 공공기관이 운영하는 공식 사이트인가요?',
          a: '아니요. 장애 당사자인 개인 운영자가 자신의 사회생활 경험을 바탕으로 공공데이터포털·복지로·한국장애인고용공단 등 공식 1차 출처의 정보를 모아 쉽게 정리하는 민간 공익 정보 사이트입니다.',
        },
        {
          q: '잘못된 정보나 마감된 공고를 발견하면 어떻게 알릴 수 있나요?',
          a: '페이지 하단 또는 소개 페이지의 의견 보내기 창구를 통해 알려 주시면 원문을 다시 대조해 수정하고 변경 내역에 반영합니다.',
        },
        {
          q: '개인 맞춤 복지 상담이나 입사지원서 대리 접수도 해 주나요?',
          a: '아니요. 개인 상담, 의료·법률 자문, 채용 알선, 지원서 대리 접수는 하지 않습니다. 개인별 해당 여부는 반드시 관할 주민센터나 관련 공단에 확인해 주세요.',
        },
      ],
      sources: [
        { label: '모두품 운영·편집 원칙', url: `${SITE}/policy/` },
        { label: '모두품 면책 고지', url: `${SITE}/disclaimer/` },
      ],
    })
  )

  addUrl('/policy/', BASE_PUBLISHED)
  await write(
    '/policy/',
    renderPage({
      path: '/policy/',
      title: '모두품 운영 원칙과 정보 갱신 기준은? | 모두품',
      desc: '1차 공공 원문 대조, 수정일·변경 내역 공개, 가짜 날짜 갱신 금지, 원문 미확인 항목 표기 등 모두품의 편집·운영 원칙을 공개합니다.',
      publishedAt: BASE_PUBLISHED,
      modifiedAt: latestDataDate,
      sourceLabel: '모두품 편집·운영 기준',
      summaryLines: [
        '모두품의 모든 공고·복지·생활 정보는 공공데이터포털, 복지로, 한국장애인고용공단, 나라일터, 질병관리청 등 1차 공공 원문만 근거로 삼습니다.',
        '원문에서 확인되지 않은 금액·자격·일정은 추측해 쓰지 않고 "확인 필요" 또는 "원문 확인"으로 표기합니다.',
        '제도가 바뀌면 새 글을 중복 발행하지 않고 기존 페이지를 수정하며 실제 수정일과 변경 내역을 남깁니다(가짜 날짜 갱신 금지).',
      ],
      bodyHtml: `<h1>모두품 운영 원칙과 정보 갱신 기준은?</h1>
<p class="sub">정확성과 투명성을 지키기 위한 모두품의 수집·검증·편집 기준입니다.</p>
<h2>1. 1차 공공 원문 출처 및 갱신 주기</h2>
${renderTable(
  ['분야', '1차 공공 출처', '갱신 방식', '최근 확인일'],
  [
    ['장애인 채용공고', '공공데이터포털(잡알리오), 한국장애인고용공단, 나라일터, 클린아이', '평일 하루 3회 자동 수집 + 마감 공고 자동 제외', jobsDate],
    ['장애인 복지제도', '보건복지부 복지로(한국사회보장정보원)', '정기 자동 수집 + 원문 링크 유지', welfareDate],
    ['생활 바우처·달력', '국민체육진흥공단, 에너지바우처, 보건복지부, 지자체 공고', '공고 변경 시 수동 원문 대조·갱신', guidesDate],
    ['희귀질환 안내', '질병관리청 희귀질환 헬프라인, 국민건강보험공단', '공식 발표·안내 원문 대조·갱신', rareDate],
  ]
)}
<h2>2. 편집·품질 6대 원칙</h2>
<ul class="list">
  <li><strong>근거 없는 채용공고는 올리지 않음</strong>: 공고 제목이나 공고문에서 장애인 전용 또는 장애인 구분모집이라는 근거를 확인한 공고만 올립니다. 장애인 우대·가점만 있는 공고는 올리지 않고, 근거가 분명하지 않으면 확인될 때까지 보류합니다. 확인한 근거는 일자리 화면에서 공고를 열면 볼 수 있습니다.</li>
  <li><strong>원문 링크 필수</strong>: 모든 채용공고·복지제도·가이드 항목에 1차 공공기관 원문 주소를 함께 제공합니다.</li>
  <li><strong>미확인 정보 추측 금지</strong>: 공고나 공식 안내에 없는 금액·자격·마감 시각은 임의로 작성하지 않고 "확인 필요"로 표시합니다.</li>
  <li><strong>기존 글 갱신 및 변경 내역 기록</strong>: 제도가 바뀌면 같은 주소의 글을 수정하고 실제 확인일과 변경 내역을 남깁니다. 내용 변경 없이 날짜만 바꾸는 가짜 갱신은 하지 않습니다.</li>
  <li><strong>민감 조언·개인정보 금지</strong>: 의료·재활·법률 단정 조언을 하지 않으며, 제3자의 개인정보가 담긴 사례는 게시하지 않습니다.</li>
  <li><strong>접근성과 개인정보 보호</strong>: 회원가입과 로그인 없이 누구나 이용할 수 있으며, 개인을 식별하는 정보를 수집하지 않습니다.</li>
</ul>`,
      faqs: [
        {
          q: '페이지 상단의 "작성일"과 "최종 확인일"은 어떻게 다른가요?',
          a: '작성일은 해당 페이지나 공고가 처음 게시된 날짜이고, 최종 확인일은 연동된 공공 원문 데이터가 마지막으로 수집·검증된 실제 날짜입니다.',
        },
        {
          q: '어떤 채용 공고는 올라오지 않나요?',
          a: '운영 방침에 따라 청소·미화 직무(2026년 12월 25일 이후 신규분), 장애인표준사업장 채용, 지체장애인협회의 편의시설 조사원 모집은 싣지 않습니다. 협회에서 다른 직무도 함께 뽑으면 해당 직무는 안내합니다. 해당 공고는 한국장애인고용공단이나 나라일터에서 찾아볼 수 있습니다.',
        },
        {
          q: '오류가 확인되면 얼마나 빨리 수정하나요?',
          a: '제보나 정기 점검으로 원문과 다른 내용이 발견되면 확인 즉시 정정하고, 해당 페이지의 최종 확인일과 변경 내역에 반영합니다.',
        },
      ],
      sources: [
        { label: '모두품 저자 소개', url: `${SITE}/about/` },
        { label: '모두품 면책 고지', url: `${SITE}/disclaimer/` },
      ],
    })
  )

  addUrl('/disclaimer/', BASE_PUBLISHED)
  await write(
    '/disclaimer/',
    renderPage({
      path: '/disclaimer/',
      title: '모두품 면책 고지 · 이용 전 꼭 확인할 사항은? | 모두품',
      desc: '모두품 정보의 참고 범위, 기관·지자체 기준 변동, 의료·법률 단정 조언 불가, 주민센터·공단 최종 확인 원칙 안내.',
      publishedAt: BASE_PUBLISHED,
      modifiedAt: BASE_PUBLISHED,
      sourceLabel: '모두품 이용·면책 고지',
      summaryLines: [
        '모두품의 모든 글과 표는 공공기관 원문을 이해하기 쉽게 정리한 참고 정보이며, 법적 효력을 갖는 공식 공고가 아닙니다.',
        '개인 상황은 주민센터·공단에 확인하세요. 소득·재산·장애정도·지자체 예산·기관 규정에 따라 실제 지원 여부와 채용 자격은 달라집니다.',
        '모두품은 의료·재활·법률적 단정 조언을 제공하지 않으며, 입사지원서 접수나 채용 알선을 수행하지 않습니다.',
      ],
      bodyHtml: `<h1>모두품 면책 고지 · 이용 전 꼭 확인할 사항은?</h1>
<p class="sub">안전한 이용을 위해 아래 사항을 꼭 확인해 주세요.</p>
${renderTable(
  ['구분', '안내 내용'],
  [
    ['참고 정보 범위', '본 사이트의 요약과 표는 정보 탐색을 돕기 위한 참고 자료입니다. 최종 기준은 항상 각 기관의 공식 원문 공고와 법령입니다.'],
    ['변동 가능성', '복지 급여액, 선정 기준, 접수 기간, 채용 마감 시각은 기관·지자체 사정으로 예고 없이 변경될 수 있습니다.'],
    ['의료·재활·법률 비자문', '질환 진단, 치료·재활 방법, 장애정도 판정 결과, 법적 권리 판단에 대해 단정적인 조언을 제공하지 않습니다.'],
    ['채용 비알선', '모두품은 지원서를 대신 받거나 채용을 알선하지 않습니다. 지원 및 문의는 반드시 해당 채용 기관에 직접 진행해야 합니다.'],
    ['최종 확인 기관', '주소지 읍·면·동 주민센터, 보건복지상담센터(129), 국민건강보험공단(1577-1000), 국민연금공단(1355), 한국장애인고용공단(1588-1519)'],
  ]
)}`,
      faqs: [
        {
          q: '모두품에 적힌 내용과 기관 원문 공고가 다르면 어느 쪽이 맞나요?',
          a: '항상 해당 공공기관의 공식 원문 공고와 최신 법령·지침이 우선합니다. 다른 내용을 발견하시면 원문 기준으로 진행하시고 의견 보내기로 알려 주세요.',
        },
        {
          q: '내가 특정 복지제도를 받을 수 있는지 정확히 확인하려면 어디에 물어봐야 하나요?',
          a: '개인 가구의 소득인정액·재산·장애정도·중복 수급 여부는 주소지 읍·면·동 행정복지센터(주민센터), 보건복지상담센터(129), 또는 해당 공단 지사에서 정확히 확인할 수 있습니다.',
        },
        {
          q: '희귀질환이나 장애 등록 관련 의학적 판단도 안내받을 수 있나요?',
          a: '아니요. 진단·치료·재활·장애정도 심사용 진단서 발급 여부는 반드시 담당 전문의와 국민연금공단·건강보험공단에 확인해야 합니다.',
        },
      ],
      sources: [
        { label: '보건복지부 복지로', url: 'https://www.bokjiro.go.kr' },
        { label: '한국장애인고용공단', url: 'https://www.kead.or.kr' },
        { label: '모두품 운영 원칙', url: `${SITE}/policy/` },
      ],
    })
  )

  // =========================================================================
  // 7. 나라일터 사본 페이지(/gojobs/*) 포함 + 통합 sitemap.xml 생성
  // =========================================================================
  // 게시 중인 나라일터 사본만 사이트맵에 포함한다(보류·비노출 사본이 남아 있어도 사이트맵 유출 원천 차단).
  const publishedGojobsSns = new Set(jobs.filter((j) => String(j.id).startsWith('gojobs-')).map((j) => String(j.id).slice(7)))
  let gojobsCount = 0
  try {
    for (const sn of await readdir(new URL('gojobs/', distDir))) {
      if (/^\d+$/.test(sn) && publishedGojobsSns.has(sn)) {
        addUrl(`/gojobs/${sn}/`, jobsDate)
        gojobsCount++
      }
    }
  } catch {}

  const xml =
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
    [...sitemapEntries.entries()]
      .map(([u, lm]) => `  <url><loc>${SITE}${u}</loc><lastmod>${lm}</lastmod></url>`)
      .join('\n') +
    `\n</urlset>\n`
  await writeFile(new URL('sitemap.xml', distDir), xml)

  return {
    jobs: jobs.length,
    regions: Object.keys(counts).length,
    welfare: welfareMapped.length,
    guides: guideMapped.length,
    gojobs: gojobsCount,
    hubsAndTrust: 9,
    urls: sitemapEntries.size,
  }
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, '/')}` || process.argv[1]?.endsWith('seo-pages.mjs')) {
  console.log(await build())
}
