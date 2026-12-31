import { test } from 'node:test'
import assert from 'node:assert/strict'
import { activeCrossHoldIds, basisText, textEvidence, titleEvidence, evidenceFor, gateByEvidence, isCleaningJob, isStandardWorkplaceJob, isAssociationSurveyJob, selectAssociationRoles } from './evidence-lib.mjs'

test('분명한 전용 표현만 근거로 인정한다', () => {
  for (const s of ['장애인 제한경쟁', '장애인특별전형', '[경증장애인만 채용] 이 아닌 본문: 장애인만 지원 가능', '「법」에 따른 장애인인 자', '기능직(장애인/4h) 채용', '환경정비 1명 장애인 제한경쟁', '행정(공통)(계약직_장애인제한)', '기간제(장애인 제한) 1명', '⑤기간제근로자(확률형아이템조사 -장애인) 2', '국가등록장애인 해당자', '총 1명 (고양시음악창작소 1명 장애인 채용)']) assert.ok(textEvidence(s), s)
  for (const s of ['- 장애인 증빙 서류 제출(필수)', '장애인 우대', '장애인 전형 가산점', '[장애인만 채용]', '다음 게시물 - 환경관리원(장애인만채용)', '예) 공개경쟁채용, 제한경쟁채용(장애인)', '「장애인고용촉진 및 직업재활법」에 따른 장애인']) assert.equal(textEvidence(s), '', s)
})

test('장애인을 돕는 일자리·우대 제목은 근거가 아니다', () => {
  for (const s of ['장애인 활동지원사 채용', '장애인콜택시 운전원 모집', '장애인일자리 전담인력 채용', '직원 채용(장애인 우대)', '장애인복지관 직원 채용', '기능직 직원 1명 모집']) assert.equal(titleEvidence(s), '', s)
  for (const s of ['장애인 근로자 채용 공고', '체험형 청년인턴(장애) 채용', '장애인 구분 모집 시행계획', '공무직(장애인) 채용', '단시간근로자-장애인(진단검사의학과) 채용']) assert.ok(titleEvidence(s), s)
})

test('근거 없는 공고는 보류하고, 승인·장부로 돌아온다', () => {
  const job = { id: 'a', title: '기능직 1명', end: '2026-12-30', easy: { 누가: ['장애인만'] }, verified: true }
  assert.equal(evidenceFor(job), null)
  assert.equal(evidenceFor(job, { a: { by: 'hydrogen', quote: '장애인 증빙 서류 제출' } }), null)
  assert.equal(evidenceFor({ id: 'manual-x', title: '기간제 채용', mixedEvidence: '장애인 제한경쟁 1명' }), null)
  const first = gateByEvidence([job], { today: '2026-12-25' })
  assert.deepEqual([first.items.length, first.held.length], [0, 1])
  const second = gateByEvidence([], { held: first.held, ledger: { a: { by: 'user' } }, today: '2026-12-25' })
  assert.deepEqual([second.items[0].easy, second.held.length], [job.easy, 0])
  assert.equal(gateByEvidence([], { held: first.held, ledger: { a: { by: 'user' } }, hideIds: new Set(['a']), today: '2026-12-25' }).items.length, 0)
})

test('청소·미화만 뽑는 공고는 빼고, 청소년·병행 직무는 남긴다', () => {
  for (const j of [{ title: '근로자(환경미화) 장애인 특별전형' }, { title: '환경관리원 장애인 채용' }, { title: '기간제 채용', easy: { 무슨일고용: '환경미화 · 기간제' } }, { title: '통합채용', mixedEvidence: '환경정비 1 장애인 제한경쟁' }, { title: '청소년재단 직원 채용', mixedFields: ['환경미화 2명'] }]) assert.ok(isCleaningJob(j), j.title)
  for (const j of [{ title: '청소년재단 사무직 장애인 채용' }, { title: '장애인 제한경쟁', easy: { 무슨일: '안내와 청소를 해요' } }, { title: '미화·사무 장애인 채용' }, { title: '통합채용', mixedFields: ['환경미화 1명', '행정보조 1명'] }]) assert.ok(!isCleaningJob(j), j.title)
  const r = gateByEvidence([{ id: 'c', title: '환경미화 장애인 특별전형', end: '2026-12-30' }], { ledger: { c: { by: 'user' } }, today: '2026-12-25' })
  assert.deepEqual([r.items.length, r.held.length, r.excluded.length], [0, 0, 1])
})

test('이미 올라가 있던 청소·미화 6건은 예외', () => {
  assert.ok(!isCleaningJob({ id: 'gojobs-402468', title: '환경미화 장애인 특별전형' }))
  assert.ok(isCleaningJob({ id: 'gojobs-999999', title: '환경미화 장애인 특별전형' }))
})

test('장애인표준사업장(자회사형·컨소시엄형 및 공단 인증 명단)은 제외하고 공공기관 우선구매 업무 문구는 유지한다', () => {
  for (const j of [
    { org: '(주)위드림업', title: '자회사형 장애인표준사업장 사무직 채용' },
    { org: '한국장애인고용공단', title: '[경기지역본부] 브라보비버파주 지사 발달장애사원 채용 안내' },
    { org: '주식회사하누리', title: '경영지원 사무원 모집' },
    { org: '컨소시엄형 장애인 표준사업장 푸르메여주팜', title: '기간제 채용' },
  ]) assert.ok(isStandardWorkplaceJob(j), `${j.org} ${j.title}`)

  for (const j of [
    { org: '게임물관리위원회', orgType: '공공기관', title: '2027년 제1차 직원 채용 공고' },
    { org: '한국장애인개발원', orgType: '공공기관', title: '청년인턴 채용', easy: { 무슨일: '장애인표준사업장 생산품 우선구매 실적 집계를 도와요.' } },
    { org: '하남시청', orgType: '지자체', title: '기간제근로자 채용' },
  ]) assert.ok(!isStandardWorkplaceJob(j), `${j.org} ${j.title}`)

  const r = gateByEvidence([{ id: 'std-1', org: '주식회사하누리', title: '사무직 장애인 채용', end: '2026-12-31' }], { ledger: { 'std-1': { by: 'user' } }, today: '2026-12-30' })
  assert.deepEqual([r.items.length, r.held.length, r.excluded.length], [0, 0, 1])
})

test('화면용 근거 문장: 제목 근거는 안내 문장, 원문 근거는 인용(메일 주소·별표 문구 제거), 근거 없으면 빈 값', () => {
  assert.equal(basisText({ id: 'a', title: '사무보조 채용(장애인 제한경쟁)' }), '공고 제목에 장애인 대상이라고 적혀 있어요.')
  const j = { id: 'b', title: '사무행정 채용' }
  assert.equal(basisText(j, { b: { by: 'user', quote: '- [경증장애인만 채용] ★이메일만 접수(a@b.kr)★' } }), '공고에 적힌 글: "[경증장애인만 채용]"')
  assert.equal(basisText(j), '')
})

test('지체장애인협회와 편의시설 조사 직무의 두 조건을 함께 확인한다', () => {
  const org = '(사) 한국지체장애인협회 경기도협회 오산시지회'
  for (const j of [
    { org, title: '장애인 편의시설 실태 조사원 채용' },
    { org, title: '편의조사원(장애인 제한경쟁) 채용' },
    { org: '한국장애인고용공단', title: '[지사] 경기도지체장애인협회 장애인 편의 시설 전수조사 요원' },
    { org, title: '복지일자리 참여자', easy: { 무슨일: '장애인편의시설모니터링' } },
    { org, mixedFields: ['장애인편의시설 현장 조사원', '편의시설 모니터링 요원'] },
  ]) assert.ok(isAssociationSurveyJob(j), JSON.stringify(j))
  for (const j of [
    { org: '오산시청', title: '장애인 편의시설 실태조사원 모집' },
    { org, title: '편의시설 기술지원센터 기술직' },
    { org, title: '장애인일자리 참여자', easy: { 무슨일: '장애인편의시설모니터링, 사무보조, 급식지원' } },
    { org, title: '사무원 채용', notes: ['장애인 편의시설: 승강기'] },
    { org, title: '실태조사원 모집' },
    { org, title: '편의시설 조사원 및 회계직 채용' },
  ]) assert.ok(!isAssociationSurveyJob(j), JSON.stringify(j))
})

test('협회 조사원만 제외하고 함께 공고된 다른 직무를 보존하며 전체 인원을 재사용하지 않는다', () => {
  const common = { org: '한국지체장애인협회', title: '장애인 제한경쟁', hires: 5, easy: { 몇명: '5명' } }
  const only = { ...common, id: 'one', mixedFields: ['편의시설조사원'] }
  const mixed = { ...common, id: 'both', mixedFields: ['편의시설 조사원 3명', '사무보조 2명'] }
  const r = gateByEvidence([only, mixed], { held: [only], ledger: { one: { by: 'user' }, both: { by: 'user' } } })
  assert.deepEqual(r.excluded.map((j) => j.id), ['one'])
  assert.deepEqual(r.items.map((j) => j.id), ['both'])
  assert.deepEqual(r.items[0].mixedFields, ['사무보조 2명'])
  assert.equal(r.items[0].hires, null)
  assert.equal(r.items[0].easy.무슨일, '사무보조 2명')
  assert.equal(r.held.length, 0)
  assert.equal(mixed.mixedFields.length, 2)
  assert.equal(selectAssociationRoles(r.items[0]), r.items[0])
})

test('원문 교차검수 보류 장부(cross-review-holds.json)에 등록된 공고는 마감 전까지 노출·복귀를 차단한다', () => {
  const holds = {
    items: {
      'gojobs-403385': { id: 'gojobs-403385', end: '2027-01-05', reason: '봉급월액 vs 기본연봉 충돌' },
      'expired-hold': { id: 'expired-hold', end: '2026-12-29', reason: '마감 지남' },
    },
  }
  const crossHoldIds = activeCrossHoldIds(holds, '2026-12-31')
  assert.deepEqual([...crossHoldIds], ['gojobs-403385'])
  const heldJob = { id: 'gojobs-403385', title: '정읍시 대체인력뱅크(장애인 제한 경쟁)', end: '2027-01-05' }
  const okJob = { id: '308233', title: '게임물관리위원회(장애인 제한경쟁)', end: '2027-01-04' }
  const r = gateByEvidence([heldJob, okJob], { held: [heldJob], crossHoldIds, today: '2026-12-31' })
  assert.deepEqual(r.items.map((x) => x.id), ['308233'])
  assert.deepEqual(r.crossHeld.map((x) => x.id), ['gojobs-403385'])
  assert.equal(r.held.length, 0)
})

test('광주서구시설관리공단 환경정비(cleaneye-2027-2021000007-000001)는 미화 제외 방침에 따라 정책 제외된다', () => {
  const job = {
    id: 'cleaneye-2027-2021000007-000001',
    org: '전남광주통합특별시서구시설관리공단',
    title: '2026년 기간제근로자 통합채용 공고',
    easy: { 무슨일고용: '장애인 제한경쟁 환경정비 · 기간제근로자' },
    end: '2027-01-07',
  }
  const r = gateByEvidence([job], { ledger: { [job.id]: { by: 'user' } } })
  assert.deepEqual(r.excluded.map((x) => x.id), [job.id])
  assert.equal(r.items.length, 0)
})
