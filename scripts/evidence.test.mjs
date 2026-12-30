import { test } from 'node:test'
import assert from 'node:assert/strict'
import { basisText, textEvidence, titleEvidence, evidenceFor, gateByEvidence, isCleaningJob } from './evidence-lib.mjs'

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

test('화면용 근거 문장: 제목 근거는 안내 문장, 원문 근거는 인용(메일 주소·별표 문구 제거), 근거 없으면 빈 값', () => {
  assert.equal(basisText({ id: 'a', title: '사무보조 채용(장애인 제한경쟁)' }), '공고 제목에 장애인 대상이라고 적혀 있어요.')
  const j = { id: 'b', title: '사무행정 채용' }
  assert.equal(basisText(j, { b: { by: 'user', quote: '- [경증장애인만 채용] ★이메일만 접수(a@b.kr)★' } }), '공고에 적힌 글: "[경증장애인만 채용]"')
  assert.equal(basisText(j), '')
})
