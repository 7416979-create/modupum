import test from 'node:test'
import assert from 'node:assert/strict'
import { validateNews } from './news-lib.mjs'
import {
  isKogl4Source,
  isKogl1Candidate,
  isQuotaExceededError,
  detectKogl,
  extractArticleBody,
  classifyRuleOnly,
  verifyBrief,
  markDuplicates,
  mergeEnrichedNews,
} from './news-brief-lib.mjs'

test('저작권 안전선: 공공누리 4유형 출처는 AI 후보에서 원천 배제', () => {
  assert.equal(isKogl4Source({ id: 'seoul-welfare-585142' }), true)
  assert.equal(isKogl1Candidate({ id: 'seoul-welfare-585142' }), false)
  assert.equal(isKogl4Source({ id: 'koddi-press-7431107' }), true)
  assert.equal(isKogl1Candidate({ id: 'koddi-press-7431107' }), false)
  assert.equal(isKogl1Candidate({ id: 'mohw-1492739' }), true)
  assert.equal(isKogl1Candidate({ id: 'gg-bodo-72099' }), true)
})

test('공공누리 HTML 판정: 변경금지·3/4유형은 무조건 NO_MODIFY', () => {
  assert.equal(detectKogl('<div class="codeView01"><img alt="공공누리 1유형"/></div>'), 'TYPE_1')
  assert.equal(detectKogl('<a href="kogl.or.kr/info/licenseType1.do">출처표시</a>'), 'TYPE_1')
  assert.equal(detectKogl('공공누리 1유형 ... 단 사진은 제4유형 변경금지'), 'NO_MODIFY')
  assert.equal(detectKogl('<div>공고문 본문만 있음</div>'), 'UNKNOWN')
})

test('본문 추출: MOHW board_view 아티클만 깔끔하게 추출', () => {
  const html = `<html><body><nav>전체메뉴 정보공개</nav><article class="board_view"><h2>제목</h2><p>보건복지부는 12월 1일부터 방문재활 서비스를 도입한다.</p></article><div class="codeView01">공공누리 1유형</div></body></html>`
  const text = extractArticleBody('https://www.mohw.go.kr/board.es?list_no=1', html)
  assert.ok(text.includes('방문재활 서비스'))
  assert.ok(!text.includes('전체메뉴'))
})

test('규칙 분류: 서울시 특공 안내 vs 명단, 행정공고 제외', () => {
  const apply = classifyRuleOnly({ id: 'seoul-welfare-1', title: '(새소식) 서울시 장애인 특별공급 기관추천 안내' })
  assert.equal(apply.category, '주거·청약')
  assert.equal(apply.relevance, '핵심생활')

  const list = classifyRuleOnly({ id: 'seoul-welfare-2', title: '(추천명단) 서울시 장애인 특별공급 기관추천 명단' })
  assert.equal(list.relevance, '참고소식')

  const admin = classifyRuleOnly({ id: 'mohw-notice-1', title: '보건복지부 장애인자립기반과 파견근무자 모집 공고' })
  assert.equal(admin.relevance, '제외')
})

test('원문 근거 검증: 통과 및 숫자/근거 환각 차단', () => {
  const src = `보건복지부는 12월 1일부터 장애인건강주치의 시범사업에 방문재활 서비스를 신규 도입한다.
사업대상은 지체·뇌병변 중증장애인 가운데 주치의가 방문재활이 필요하다고 판단한 사람이다.
방문재활 서비스는 회당 60분 이상, 연간 24회 범위에서 이용할 수 있고 본인부담률은 10%이다.`

  const okRes = verifyBrief({
    relevance: '핵심생활',
    category: '의료·재활',
    brief: {
      easyTitle: '중증장애인 방문재활 서비스가 시작돼요',
      who: '지체·뇌병변 중증장애인 중 주치의가 필요하다고 판단한 분이 대상이에요.',
      what: '회당 60분 이상, 연 24회 범위로 이용할 수 있고 본인부담률은 10%예요.',
      when: '12월 1일부터 시행해요.',
    },
    evidence: {
      who: ['사업대상은 지체·뇌병변 중증장애인 가운데 주치의가 방문재활이 필요하다고 판단한 사람이다.'],
      what: ['방문재활 서비스는 회당 60분 이상, 연간 24회 범위에서 이용할 수 있고 본인부담률은 10%이다.'],
      when: ['보건복지부는 12월 1일부터 장애인건강주치의 시범사업에 방문재활 서비스를 신규 도입한다.'],
    },
  }, src)
  assert.equal(okRes.ok, true, okRes.reasons.join(', '))

  // 원문에 없는 숫자(30회) 차단
  const badNum = verifyBrief({
    relevance: '핵심생활',
    category: '의료·재활',
    brief: {
      easyTitle: '방문재활 시작',
      who: '지체·뇌병변 중증장애인이에요.',
      what: '연간 30회 이용할 수 있어요.',
      when: '12월 1일부터 시행해요.',
    },
    evidence: {
      who: ['지체·뇌병변 중증장애인'],
      what: ['연간 24회 범위에서 이용할 수 있고'],
      when: ['12월 1일부터'],
    },
  }, src)
  assert.equal(badNum.ok, false)
  assert.ok(badNum.reasons.some((r) => r.includes('30')))

  // 원문에 없는 가짜 근거 문장 차단
  const badEv = verifyBrief({
    relevance: '핵심생활',
    category: '의료·재활',
    brief: {
      easyTitle: '방문재활 시작',
      who: '지체·뇌병변 중증장애인이에요.',
      what: '방문재활을 지원해요.',
      when: '12월 1일부터 시행해요.',
    },
    evidence: {
      who: ['원문에 전혀 없는 꾸며낸 문장입니다'],
      what: ['방문재활 서비스는 회당 60분 이상'],
      when: ['12월 1일부터'],
    },
  }, src)
  assert.equal(badEv.ok, false)
})

test('동일 제목 중복 감지 및 validateNews 하위 호환', () => {
  const items = markDuplicates([
    {
      id: 'mohw-1492740',
      title: '장애에 대한 이해와 존중, 일상 속 변화로 이끈다',
      date: '2026-12-01',
      url: 'https://www.mohw.go.kr/board.es?mid=a10503000000&bid=0027&act=view&list_no=1492740',
      license: 'KOGL_1_VERIFIED',
      relevance: '제외',
    },
    {
      id: 'koddi-press-7431081',
      title: '장애에 대한 이해와 존중, 일상 속 변화로 이끈다',
      date: '2026-12-01',
      url: 'https://www.koddi.or.kr/bbs/press_view.jsp?brdNum=7431081&brdType=PRESS',
      license: 'KOGL_4_LINK_ONLY',
      relevance: '참고소식',
    },
  ])
  assert.equal(items[0].duplicateOf, undefined)
  assert.equal(items[1].duplicateOf, 'mohw-1492740')
  assert.equal(items[1].relevance, '제외')
  assert.deepEqual(validateNews(items), [])
})

test('429 일일 쿼터 초과 오류 판정: 할당량 429만 조기 중단 대상', () => {
  assert.equal(
    isQuotaExceededError('HTTP 429: {"error":{"code":429,"message":"You exceeded your current quota, please check your plan"}}'),
    true
  )
  assert.equal(isQuotaExceededError('HTTP 429: RESOURCE_EXHAUSTED'), true)
  assert.equal(isQuotaExceededError('HTTP 503: Service Unavailable'), false)
  assert.equal(isQuotaExceededError('HTTP 400: invalid argument'), false)
  assert.equal(isQuotaExceededError(''), false)
})

test('mergeEnrichedNews: 원격 신규 수집분을 보존하고 새 AI 보강 결과만 안전하게 병합', () => {
  const latest = [
    { id: 'mohw-new', title: '신규 복지 소식', date: '2026-12-09', url: 'https://www.mohw.go.kr/1' },
    { id: 'mohw-1', title: '기존 미처리 소식', date: '2026-12-08', url: 'https://www.mohw.go.kr/2' },
    {
      id: 'mohw-done',
      title: '이미 완료된 소식',
      date: '2026-12-07',
      url: 'https://www.mohw.go.kr/3',
      briefCheckedAt: '2026-12-07T10:00:00Z',
      relevance: '핵심생활',
    },
  ]
  const enriched = [
    {
      id: 'mohw-1',
      title: '기존 미처리 소식',
      date: '2026-12-08',
      url: 'https://www.mohw.go.kr/2',
      briefCheckedAt: '2026-12-09T10:00:00Z',
      license: 'KOGL_1_VERIFIED',
      briefVerified: true,
      relevance: '핵심생활',
    },
    {
      id: 'mohw-done',
      title: '이미 완료된 소식',
      date: '2026-12-07',
      url: 'https://www.mohw.go.kr/3',
      briefCheckedAt: '2026-12-09T10:00:00Z',
      relevance: '제외',
    },
  ]
  const out = mergeEnrichedNews(latest, enriched)
  assert.equal(out.length, 3)
  assert.equal(out[0].id, 'mohw-new')
  assert.equal(out[0].briefCheckedAt, undefined)
  assert.equal(out[1].briefVerified, true)
  assert.equal(out[1].briefCheckedAt, '2026-12-09T10:00:00Z')
  assert.equal(out[2].relevance, '핵심생활')
})
