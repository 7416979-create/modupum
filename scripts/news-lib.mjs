// 보건복지부 보도자료 RSS에서 장애 관련 정책 소식만 골라 news.json 형태로 만든다.
export const NEWS_RSS = 'https://www.mohw.go.kr/rss/board.es?mid=a10503000000&bid=0027'
export const NEWS_KEYWORDS = ['장애', '활동지원', '발달', '희귀질환', '보조기기', '재활', '바우처', '개인예산']
export const NEWS_SOURCE = '보건복지부 보도자료'
// 수집 출처 목록(추가 시 여기에 한 줄). id 는 출처별 접두+글 번호, 링크는 정규화한 원문 주소.
export const SOURCES = [
  { name: NEWS_SOURCE, rss: NEWS_RSS, prefix: 'mohw', idRe: /list_no=(\d+)/, link: (no) => `https://www.mohw.go.kr/board.es?mid=a10503000000&bid=0027&act=view&list_no=${no}` },
  { name: '고용노동부 정책자료', rss: 'https://www.moel.go.kr/rss/policy.do', prefix: 'moel-policy', idRe: /bbs_seq=(\d+)/, link: (no) => `https://www.moel.go.kr/policy/policydata/view.do?bbs_seq=${no}` },
  { name: '고용노동부 공지', rss: 'https://www.moel.go.kr/rss/notice.do', prefix: 'moel-notice', idRe: /bbs_seq=(\d+)/, link: (no) => `https://www.moel.go.kr/news/notice/noticeView.do?bbs_seq=${no}` },
  { name: '보건복지부 공고', rss: 'https://www.mohw.go.kr/rss/board.es?mid=a10501010000&bid=0003&cg_code=C01', prefix: 'mohw-notice', idRe: /list_no=(\d+)/, link: (no) => `https://www.mohw.go.kr/board.es?mid=a10501010000&bid=0003&act=view&list_no=${no}` },
  // 공공누리 제4유형(출처표시·상업적 이용금지·변경금지): 제목+원문 링크+출처만 싣는다.
  { name: '서울시 복지 소식', rss: 'https://news.seoul.go.kr/welfare/feed', prefix: 'seoul-welfare', idRe: /archives\/(\d+)/, link: (no) => `https://news.seoul.go.kr/welfare/archives/${no}` },
  // 공공누리 제1유형(출처표시): 제목+원문 링크+출처만 싣는다. 본문은 description 이 아니라 contents 태그.
  { name: '경기도 보도자료', rss: 'https://gnews.gg.go.kr/rss/gnewsRssBodo.do', prefix: 'gg-bodo', idRe: /number=(\d+)/, descTag: 'contents', link: (no) => `https://gnews.gg.go.kr/briefing/brief_gongbo_view.do?BS_CODE=S017&number=${no}` },
  // 공공누리 제4유형(출처표시·상업적 이용금지·변경금지): RSS 가 없어 목록 HTML 을 읽고 제목+원문 링크+출처만 싣는다.
  { name: '한국장애인개발원 보도자료', rss: 'https://www.koddi.or.kr/bbs/press.jsp', prefix: 'koddi-press', parse: (html, src) => parseKoddiList(html, src) },
  // 정책브리핑(12-21 추가): '장애인' 검색 결과에서 제목+원문 링크+출처만 싣는다. 복지부 보도자료는 위에서 이미 받으므로 뺀다.
  { name: '정책브리핑 기사', rss: () => koreaUrl('news/policyNewsList'), prefix: 'korea-news', parse: (html, src) => parseKoreaNews(html, src, 'news/policyNewsView') },
  { name: '정책브리핑 보도자료', rss: () => koreaUrl('briefing/pressReleaseList'), prefix: 'korea-press', parse: (html, src) => parseKoreaNews(html, src, 'briefing/pressReleaseView').filter((n) => n.dept !== '보건복지부') },
]
// 최근 30일 '장애인' 검색 첫 쪽(20건). 매일 받으므로 한 쪽이면 충분하다.
export const koreaUrl = (path, now = Date.now()) => {
  const day = (t) => new Date(t + 9 * 3600000).toISOString().slice(0, 10)
  return `https://www.korea.kr/${path}.do?srchWord=${encodeURIComponent('장애인')}&startDate=${day(now - 30 * 86400000)}&endDate=${day(now)}&pageIndex=1`
}
export const MAX_NEWS = 200

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', middot: '·', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', rarr: '→', hellip: '…' }
const decode = (s) =>
  s.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&([a-z]+);/gi, (m, n) => ENT[n.toLowerCase()] ?? m)
const field = (block, tag) => {
  const m = block.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`))
  if (!m) return ''
  return decode(m[1].replace(/^\s*<!\[CDATA\[/, '').replace(/\]\]>\s*$/, '')).replace(/\s+/g, ' ').trim()
}

export const parseRss = (xml, src = SOURCES[0]) =>
  String(xml).split('<item>').slice(1).map((b) => {
    const no = field(b, 'link').match(src.idRe)?.[1]
    // 복지부는 pubDate(GMT), 고용노동부는 dc:date(한국시간 'YYYY-MM-DD HH:MM:SS')
    // 서울시는 pubDate 가 한국시간 'YYYY-MM-DD HH:MM:SS' 형식
    const dc = (field(b, 'dc:date') || field(b, 'pubDate')).slice(0, 10)
    const t = Date.parse(field(b, 'pubDate'))
    return {
      id: no ? `${src.prefix}-${no}` : '',
      title: field(b, 'title'),
      desc: field(b, src.descTag || 'description'),
      url: no ? src.link(no) : '',
      source: src.name,
      date: /^\d{4}-\d{2}-\d{2}$/.test(dc) ? dc : Number.isNaN(t) ? '' : new Date(t + 9 * 3600000).toISOString().slice(0, 10),
    }
  })

// 한국장애인개발원 보도자료 목록(HTML 표) 파싱. 제목의 가운뎃점이 '?' 로 깨져 오는 것은 글자 사이일 때만 '·' 로 고친다.
export const parseKoddiList = (html, src) =>
  [...String(html).matchAll(/<tr>\s*<td>\d+<\/td>\s*<td class="left"><a href="\.\/press_view\.jsp\?brdNum=(\d+)&amp;brdType=PRESS[^"]*">([\s\S]*?)<\/a><\/td>\s*<td>(\d{4}-\d{2}-\d{2})<\/td>/g)].map((m) => ({
    id: `${src.prefix}-${m[1]}`,
    title: decode(m[2].replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim().replace(/(?<=[가-힣A-Za-z])\?(?=[가-힣A-Za-z])/g, '·'),
    desc: '',
    url: `https://www.koddi.or.kr/bbs/press_view.jsp?brdNum=${m[1]}&brdType=PRESS`,
    source: src.name,
    date: m[3],
  }))

// 정책브리핑 목록(HTML) 파싱. 맨 위 '주요 기사' 한 건은 검색과 무관하지만 isRelevant 에서 걸러진다.
export const parseKoreaNews = (html, src, view) =>
  [...String(html).matchAll(/<a href="\/(?:news|briefing)\/\w+View\.do\?newsId=(\d+)[^"]*"[^>]*>([\s\S]*?)<\/a>/g)].flatMap((m) => {
    const plain = (s) => decode(String(s ?? '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim()
    const [, date, dept] = /class="source"[^>]*>\s*<span>\s*(\d{4}[-.]\d{2}[-.]\d{2})\s*<\/span>\s*<span>([\s\S]*?)<\/span>/.exec(m[2]) ?? []
    const title = plain(/<strong>([\s\S]*?)<\/strong>/.exec(m[2])?.[1])
    if (!date || !title) return []
    return [{ id: `${src.prefix}-${m[1]}`, title, desc: plain(/class="lead"[^>]*>([\s\S]*?)<\/span>/.exec(m[2])?.[1]), url: `https://www.korea.kr/${view}.do?newsId=${m[1]}`, source: `${src.name}(${plain(dept)})`, dept: plain(dept), date: date.replaceAll('.', '-') }]
  })

// 정책브리핑은 모든 부처 글이라 더 좁게 본다('통신 장애', '장애물' 같은 말은 뺀다).
const KOREA_RELEVANT = /장애인|장애아|장애학생|발달장애|희귀질환|활동지원|보조기기|특수교육/

// 제목에 장애가 없어도 생활에 닿는 제도 소식이고 본문 앞부분에 장애인이 나오면 싣는다.
const KOREA_LIFE = /의료급여|비대면\s*진료|복지예산|기초생활|연금|돌봄|의료비|감면|바우처|이동지원|저상버스|특별교통/

// 제목에 키워드가 있거나, 본문 앞부분(300자)에 '장애'가 있으면 관련 소식으로 본다.
export const isRelevant = (r) => String(r.id).startsWith('korea-') ? (KOREA_RELEVANT.test(r.title) || (KOREA_LIFE.test(r.title) && KOREA_RELEVANT.test(r.desc.slice(0, 300)))) : NEWS_KEYWORDS.some((k) => r.title.includes(k)) || r.desc.slice(0, 300).includes('장애')

// 원문 전재를 피하려고 첫 문장만 140자 안으로 줄인다. 적절한 문장이 없으면 제목을 쓴다.
export const shortSummary = (r) => {
  const at = r.desc.indexOf('보건복지부(')
  const body = at >= 0 ? r.desc.slice(at) : ''
  const s = (body.match(/^.{20,}?다\.(?=\s|$)/)?.[0] || '').replace(/\s+/g, ' ').trim()
  if (!s) return r.title
  return s.length > 140 ? `${s.slice(0, 139)}…` : s
}

export const toNews = (r) => ({ id: r.id, title: r.title, summary: shortSummary(r), source: r.source || NEWS_SOURCE, date: r.date, url: r.url })

// 기존 목록과 합친다: id·원문 URL 중복 제거, 최신순, 상한.
export const mergeNews = (prev, fresh) => {
  const seen = new Set()
  const titles = new Set()
  const key = (t) => String(t ?? '').replace(/[^0-9a-z가-힣]/gi, '')
  const out = []
  for (const n of [...prev, ...fresh]) {
    // 부처 누리집에서 이미 받은 글이 정책브리핑에도 있으면 하나만 둔다.
    if (String(n?.id).startsWith('korea-') && !seen.has(n.id) && titles.has(key(n.title))) continue
    if (!n?.id || seen.has(n.id) || seen.has(n.url)) continue
    seen.add(n.id)
    seen.add(n.url)
    titles.add(key(n.title))
    out.push(n)
  }
  return out.sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, MAX_NEWS)
}

export const validateNews = (items) => {
  const errors = []
  const ymd = /^\d{4}-\d{2}-\d{2}$/
  for (const n of items) {
    if (!n.id || !n.title || !ymd.test(n.date) || !/^https:\/\/(www\.(mohw|moel)\.go\.kr|news\.seoul\.go\.kr|gnews\.gg\.go\.kr|www\.koddi\.or\.kr|www\.korea\.kr)\//.test(n.url)) errors.push(`형식 오류: ${n.id || n.title}`)
  }
  return errors
}
