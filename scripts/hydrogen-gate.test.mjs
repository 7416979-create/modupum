import test from 'node:test'
import assert from 'node:assert/strict'
import { gateItems } from './hydrogen-gate.mjs'
import { applyHydrogenResults } from './hydrogen-apply.mjs'

test('gateItems: 하이드로젠 컨펌 전 새 공고는 jobs.json 에서 보류하고 pending 으로 보낸다', () => {
  const res = gateItems(
    [
      { id: 'old-1', title: '기존 공고', end: '2026-12-30' },
      { id: 'new-1', title: '새 공고(미컨펌)', end: '2026-12-29' },
      { id: 'hid-1', title: '숨김 공고', end: '2026-12-29' },
    ],
    {
      confirmedIds: new Set(['old-1']),
      hideIds: new Set(['hid-1']),
      existingPending: [{ id: 'other-1', title: '다른 수집기 대기', end: '2026-12-28' }],
      today: '2026-12-22',
    },
  )
  assert.deepEqual(res.published.map((x) => x.id), ['old-1'])
  assert.deepEqual(res.pending.map((x) => x.id), ['other-1', 'new-1'])
})

test('applyHydrogenResults: 인용문 있는 전용만 jobs.json 에 올리고 아님은 숨긴다', () => {
  const out = applyHydrogenResults(
    [
      { id: 'p-1', verdict: '전용', quote: '장애인 제한경쟁 1명 모집', reason: '제한경쟁 명시' },
      { id: 'p-2', verdict: '전용', quote: '짧음', reason: '근거 짧음' },
      { id: 'p-3', verdict: '아님', quote: '일반 채용, 장애인 가점 5%', reason: '가점만 있음' },
      { id: 'p-4', verdict: '전용', mildOnly: true, quote: '[경증장애인만 채용] 이메일 접수', reason: '경증 전용' },
    ],
    {
      jobsData: { items: [{ id: 'keep-1', title: '유지', end: '2026-12-30' }] },
      confirmedData: { items: {} },
      pendingData: {
        items: [
          { id: 'p-1', title: '공고1', org: '기관1', end: '2026-12-28' },
          { id: 'p-2', title: '공고2', org: '기관2', end: '2026-12-29' },
          { id: 'p-3', title: '공고3', org: '기관3', end: '2026-12-27' },
          { id: 'p-4', title: '공고4', org: '기관4', end: '2026-12-31' },
        ],
      },
      hideData: { items: [] },
      logData: {},
      queueData: { items: [] },
      mixedCacheData: { items: {} },
      today: '2026-12-22',
      nowIso: '2026-12-22T01:28:00.000Z',
    },
  )
  assert.deepEqual(out.jobsData.items.map((x) => x.id), ['p-1', 'keep-1', 'p-4'])
  assert.equal(out.jobsData.items.find((x) => x.id === 'p-4').mildOnly, true)
  assert.ok(out.confirmedData.items['p-1'])
  assert.deepEqual(out.pendingData.items.map((x) => x.id), ['p-2'])
  assert.deepEqual(out.hideData.items.map((x) => x.id), ['p-3'])
})

test('gateItems & applyHydrogenResults: 경증 한정 표현을 유지하고 단순 경증 포함 안내는 제외한다', () => {
  const gated = gateItems(
    [{ id: 'm-1', title: '사무행정', end: '2026-12-30' }],
    { confirmedIds: new Set(['m-1']), mildIds: new Set(['m-1']), today: '2026-12-23' },
  )
  assert.equal(gated.published[0].mildOnly, true)

  const out = applyHydrogenResults(
    [
      { id: 'm-2', verdict: '전용', quote: '이번 모집은 경증장애인으로 한정합니다', reason: '경증 한정' },
      { id: 'm-3', verdict: '전용', quote: '중증장애인확인서(경증장애인도 포함) 제출', reason: '장애인 전용' },
    ],
    {
      jobsData: { items: [] },
      confirmedData: { items: {} },
      pendingData: {
        items: [
          { id: 'm-2', title: '공고2', org: '기관2', end: '2026-12-30' },
          { id: 'm-3', title: '공고3', org: '기관3', end: '2026-12-30' },
        ],
      },
      hideData: { items: [] },
      logData: {},
      queueData: { items: [] },
      mixedCacheData: { items: {} },
      today: '2026-12-23',
      nowIso: '2026-12-23T01:44:00.000Z',
    },
  )
  assert.equal(out.jobsData.items.find((x) => x.id === 'm-2').mildOnly, true)
  assert.equal(out.jobsData.items.find((x) => x.id === 'm-3').mildOnly, undefined)
})

test('applyHydrogenResults: 전용 확정 시 출구(evidence-gate) 근거 직결·혼합 직무 슬라이싱·정책 제외(미화) 분리를 수행한다', async () => {
  const { evidenceFor } = await import('./evidence-lib.mjs')
  const out = applyHydrogenResults(
    [
      {
        id: '308233',
        verdict: '전용',
        quote: '⑤기간제근로자(확률형아이템조사 -장애인) 2 / 국가등록장애인 해당자',
        reason: '장애인 별도 모집 2명',
        mixedFields: ['⑤기간제근로자(확률형아이템조사 -장애인) 2명 (부산)'],
        hires: 2,
        region: '부산',
      },
      {
        id: 'kead-218617',
        verdict: '전용',
        mildOnly: true,
        quote: '총 1명 (고양시음악창작소 1명 장애인 채용)',
        reason: '경증 장애인 채용 1명',
      },
      {
        id: 'jobaba-94411',
        verdict: '아님',
        quote: '환경미화원 장애인 제한경쟁 1명',
        reason: '청소·미화 직종 제외',
      },
      {
        id: 'kead-std-1',
        verdict: '전용',
        quote: '장애인만 지원 가능',
        reason: '자회사형 표준사업장',
      },
    ],
    {
      jobsData: { items: [] },
      confirmedData: { items: {} },
      pendingData: {
        items: [
          { id: '308233', title: '2027년 제1차 직원 채용 공고', org: '게임물관리위원회', region: '서울,대구,부산', hires: 38, end: '2027-01-04', url: 'https://job.alio.go.kr/recruitview.do?idx=308233', mixed: true, suspect: true, disabledOnly: true },
          { id: 'kead-218617', title: '고양문화재단 사무직원 채용', org: '고양문화재단', end: '2027-01-05', url: 'https://www.artgy.or.kr/1', source: 'KEAD', disabledOnly: true },
          { id: 'jobaba-94411', title: '경기테크노파크 미화원(장애인 제한경쟁) 채용', org: '경기테크노파크', end: '2027-01-05', url: 'https://jobaba.net/1', disabledOnly: true },
          { id: 'kead-std-1', title: '사무직(장애인 제한경쟁) 채용', org: '주식회사하누리', end: '2027-01-05', url: 'https://kead.or.kr/1', source: 'KEAD', disabledOnly: true },
        ],
      },
      hideData: { items: [] },
      logData: {},
      queueData: { items: [] },
      mixedCacheData: { items: {} },
      alioMixedData: { items: { '308233': { state: 'suspect', end: '2027-01-04' } } },
      evidenceData: { items: {} },
      today: '2026-12-30',
      nowIso: '2026-12-30T12:00:00.000Z',
    },
  )

  // 1) 혼합 공고 직무 슬라이싱(38명 -> 2명, 부산) 및 suspect 해제 + evidence-gate 통과
  const j308233 = out.jobsData.items.find((x) => x.id === '308233')
  assert.equal(j308233.hires, 2)
  assert.equal(j308233.region, '부산')
  assert.equal(j308233.suspect, undefined)
  assert.equal(j308233.mixedSliced, true)
  assert.ok(evidenceFor(j308233, out.evidenceData.items))
  assert.equal(out.alioMixedData.items['308233'].state, 'yes')

  // 2) 고양문화재단 유형: disabledEvidence 와 근거 장부에 quote 가 직결되어 evidence-gate 에서 튕기지 않음
  const jKead = out.jobsData.items.find((x) => x.id === 'kead-218617')
  assert.ok(jKead.disabledEvidence.includes('1명 장애인 채용'))
  assert.ok(evidenceFor(jKead, out.evidenceData.items))

  // 3) 미화원·표준사업장 공고: 제목에 '장애인 제한경쟁'이 있거나 전용으로 들어와도 정책 제외(excluded)로 즉시 분리됨
  assert.deepEqual(out.summary.excluded, ['jobaba-94411', 'kead-std-1'])
  assert.deepEqual(out.summary.downgraded, [])
  assert.equal(out.pendingData.items.length, 0)
  assert.equal(out.hideData.items.find((x) => x.id === 'jobaba-94411').policyExcluded, true)
  assert.equal(out.hideData.items.find((x) => x.id === 'kead-std-1').policyExcluded, true)
})

test('표준사업장과 협회 편의시설 조사원은 기존 승인·대기에서도 제외하고 협회 사무직은 유지한다', () => {
  const org = '한국지체장애인협회'
  const std = { id: 'std', org: '주식회사 하누리', title: '일반직 채용' }
  const survey = { id: 'survey', org, title: '편의시설 조사원' }
  const office = { id: 'office', org, title: '경영지원팀 행정직' }
  const r = gateItems([survey, std, office], { existingPending: [std, survey], confirmedIds: new Set(['office', 'survey']) })
  assert.deepEqual(r.published, [office])
  assert.deepEqual(r.pending, [])
  const pending = { id: 'pending', org, title: '참여자 모집' }
  const out = applyHydrogenResults(
    [{ id: pending.id, verdict: '전용', quote: '장애인 제한경쟁', mixedFields: ['장애인편의시설 실태조사원'] }],
    { pendingData: { items: [pending] }, today: '2026-12-30', nowIso: '2026-12-30T12:00:00Z' },
  )
  assert.deepEqual(out.summary.excluded, [pending.id])
  assert.equal(out.hideData.items[0].policyExcluded, true)
  assert.equal(out.jobsData.items.length, 0)
})

test('오산시지회 2차 원문은 다른 수집처로도 재게시하지 않고 새 회차는 유지한다', () => {
  const org = '한국지체장애인협회 경기도협회 오산시지회'
  const url = 'https://www.osan.go.kr/portal/saeol/gosi/view.do?mId=0302040000&notAncmtMgtNo=53696'
  const old = { id: 'jobaba-93942', org }
  const dup = { id: 'dup', org, url }
  const next = { id: 'next', org, url: url.replace('53696', '53697') }
  const result = gateItems([old, dup, next], { confirmedIds: new Set([old.id, dup.id, next.id]) })
  assert.deepEqual(result.published, [next])
  assert.deepEqual(result.pending, [])
})

test('교차검수 보류(crossHoldIds) 중인 공고는 재수집되어도 게시(published)와 하이드로젠 대기열(pending) 양쪽에서 차단한다', () => {
  const held1 = { id: 'gojobs-403385', org: '전북특별자치도 정읍시', title: '정읍시 대체인력뱅크(장애인 제한 경쟁)', end: '2027-01-05' }
  const held2 = { id: 'gojobs-403375', org: '법무부 서울출입국.외국인청', title: '공무직(장애인제한경쟁) 채용', end: '2027-01-08' }
  const normal = { id: '308233', org: '게임물관리위원회', title: '직원 채용', end: '2027-01-04' }
  const r = gateItems([held1, held2, normal], {
    confirmedIds: new Set(['gojobs-403385', '308233']),
    extraConfirmedIds: new Set(['gojobs-403375']),
    crossHoldIds: new Set(['gojobs-403385', 'gojobs-403375']),
    existingPending: [held1],
    today: '2026-12-31',
  })
  assert.deepEqual(r.published.map((x) => x.id), ['308233'])
  assert.deepEqual(r.pending, [])
})

test('혼합공고 인원·근무지 분리 및 잠금: verified=true 이전 재수집에서도 장애인 전형 인원이 전체 인원으로 덮어써지지 않는다', () => {
  // 1) 확정 전 혼합공고는 totalHires 를 hires 로 대신 표시하지 않고 null 유지
  const rawMixed = { id: '308352', org: '한국주택금융공사', title: '체험형 인턴', hires: 185, region: '전국 16개 시도', mixed: true, end: '2027-01-08' }
  const preGate = gateItems([rawMixed], { confirmedIds: new Set(['308352']), today: '2026-12-31' })
  assert.equal(preGate.published[0].totalHires, 185)
  assert.equal(preGate.published[0].hires, null)

  // 2) 하이드로젠이 disabledHires=10, disabledRegion='부산,서울,경기' 로 확정하면 confirmed 에 잠금 저장
  const applied = applyHydrogenResults(
    [{ id: '308352', verdict: '전용', quote: '체험형 인턴(장애인특별전형) 총 10명', hires: 10, region: '부산,서울,경기', mixedFields: ['체험형 인턴(장애인특별전형) 10명'] }],
    { pendingData: { items: [rawMixed] }, today: '2026-12-31', nowIso: '2026-12-31T10:00:00Z' },
  )
  assert.equal(applied.confirmedData.items['308352'].disabledHires, 10)
  assert.equal(applied.confirmedData.items['308352'].disabledRegion, '부산,서울,경기')
  const pub = applied.jobsData.items.find((x) => x.id === '308352')
  assert.equal(pub.hires, 10)
  assert.equal(pub.disabledHires, 10)
  assert.equal(pub.totalHires, 185)

  // 3) verified=true 및 easy 생성 전 재수집으로 전체 hires=185 가 다시 들어와도 lockedSlices 가 장애인 인원 10명을 지킨다
  const lockedSlices = new Map([['308352', { disabledHires: 10, disabledRegion: '부산,서울,경기', mixedFields: ['체험형 인턴(장애인특별전형) 10명'] }]])
  const recollected = { id: '308352', org: '한국주택금융공사', title: '체험형 인턴', hires: 185, region: '전국 16개 시도', end: '2027-01-08' }
  const postGate = gateItems([recollected], { confirmedIds: new Set(['308352']), lockedSlices, today: '2026-12-31' })
  assert.equal(postGate.published[0].hires, 10)
  assert.equal(postGate.published[0].disabledHires, 10)
  assert.equal(postGate.published[0].totalHires, 185)
  assert.equal(postGate.published[0].region, '부산,서울,경기')
})
