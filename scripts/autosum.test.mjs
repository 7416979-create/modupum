import test from 'node:test'
import assert from 'node:assert/strict'
import { splitBlank, mixedEligible, mixedNote, needsSummary, buildPending, carryVerified, applyResults, verifyEasy, updateReview, numTokens, linkTokens, isAuthError, restoreLost, NO_INFO, deadlineLimitHours, firstClockHour } from './autosum-lib.mjs'
import { mergeKead } from './kead-lib.mjs'
import { attachmentLinks, htmlToText, alioDetailUrl, kindOf } from './autosum-extract.mjs'
import os from 'node:os'
import path from 'node:path'
import { mkdtempSync } from 'node:fs'
import { askGemini, askGeminiWithFailover, isQuotaError, parseModelJson, resolveGeminiKey, resolveGeminiKeys, nextRotatedModel, takeRotatedModel } from './autosum-ai.mjs'

const today = '2026-10-29'
const src = `채용 공고\n접수기간 2026. 10. 15. ~ 10. 30. 18:00\n근무지 대전청사 월 2,160,000원 세전\n모집인원 장애 전형 5명\n문의 042-620-6239\n${'지원 자격은 장애인 등록을 한 사람이며 공고 내용을 자세히 읽어야 합니다. '.repeat(10)}`
const easy = {
  언제까지: '2026년 10월 30일 18:00까지', 무슨일고용: '사무 · 계약직', 어디서: '대전청사', 누가: ['장애인 등록을 한 사람'], 몇명: '5명',
  무슨일: '사무를 해요.', 일하는시간: `${NO_INFO}. 문의에 물어보세요.`, 급여: '월 2,160,000원 (세전)', 접수: `${NO_INFO}.`, 문의: '042-620-6239',
}
const ev = {
  언제까지: ['접수기간 2026. 10. 15. ~ 10. 30. 18:00'], 무슨일고용: ['채용 공고'], 어디서: ['근무지 대전청사'], 누가: ['지원 자격은 장애인 등록을 한 사람이며'],
  몇명: ['모집인원 장애 전형 5명'], 무슨일: ['공고 내용을 자세히 읽어야 합니다'], 일하는시간: [], 급여: ['월 2,160,000원 세전'], 접수: [], 문의: ['문의 042-620-6239'],
}

test('단독 모집·고용24 경고가 빠지면 정해진 문장을 넣고, 어긋날 때만 보류한다', () => {
  const tag = '[장애인만 채용]'
  const warning = '고용24 지원하기로 지원시 별도 안내 없이 지원 취소되오니'
  const text = [tag, warning, src].join('\n')
  const out = verifyEasy(easy, ev, text)
  assert.ok(out.ok)
  assert.equal(out.easy.누가[0], '장애인만 지원할 수 있어요.')
  assert.ok(out.easy.접수.startsWith('고용24로 지원하면 별도 안내 없이 지원이 취소돼요.'))
  assert.deepEqual(verifyEasy(out.easy, ev, text).easy, out.easy) // 두 번 넣지 않는다
  assert.ok(!verifyEasy({ ...easy, 접수: '고용24로 접수해요.' }, ev, text).ok)
  assert.ok(!verifyEasy({ ...easy, 누가: ['장애인이거나 국가유공자예요.'] }, ev, text).ok)
  assert.ok(verifyEasy({ ...easy, 누가: ['국가유공자는 우대해요.'] }, ev, text).ok)
  const nav = verifyEasy(easy, ev, src + '\n이전 게시물 -\n  [광주] 채용공고(장애인만채용)\n다음 게시물 - [전남] 장애인만 채용')
  assert.deepEqual(nav.easy.누가, easy.누가)
  // 원문이 우대뿐이면 태그가 있어도 "장애인만"을 넣지도, 허용하지도 않는다
  const pref = [tag, '우대사항: 장애인 우대', src.replace(/제한경쟁/g, '')].join('\n')
  assert.ok(!(verifyEasy(easy, ev, pref).easy?.누가 ?? []).includes('장애인만 지원할 수 있어요.'))
  // 접수 확인 불가와 지원 불가는 다른 말로 쓴다
  const check = verifyEasy(easy, ev, src + '\n고용24 지원하기로 지원 시 접수확인 불가')
  assert.ok(check.easy.접수.startsWith('고용24로 지원하면 접수 확인이 안 돼요.'))
  const said = { ...easy, 접수: '고용24에서는 접수할 수 없어요.' }
  assert.equal(verifyEasy(said, ev, src + '\n고용24 입사지원 불가').easy.접수, said.접수)
  // 방법 안내일 뿐인 문장에는 아무것도 넣지 않는다
  for (const line of ['고용24 지원하기 후 지원 취소는 마감 전까지 가능', '고용24 입사지원 취소 불가']) assert.equal(verifyEasy(easy, ev, src + '\n' + line).easy.접수, easy.접수)
})

test('요약 필요 판정', () => {
  assert.ok(needsSummary({ end: '2026-10-30' }, today))
  assert.ok(!needsSummary({ end: '2026-10-30', verified: true, easy: {} }, today))
  assert.ok(!needsSummary({ end: '2026-10-28' }, today))
})

test('병행 공고는 장애인 전용 표시와 근거가 있을 때만 자동 요약 대상', () => {
  const m = { end: '2026-10-30', mixed: true, disabledOnly: true, mixedEvidence: '장애인 제한경쟁' }
  assert.ok(needsSummary(m, today))
  assert.ok(needsSummary({ ...m, mixedEvidence: undefined, mixedFields: ['행정 1명 (장애인 제한경쟁)'] }, today))
  assert.ok(!needsSummary({ ...m, mixedEvidence: undefined }, today)) // 근거 없음 → 수동
  assert.ok(!needsSummary({ ...m, disabledOnly: false }, today)) // 전용 표시 없음 → 수동
  assert.ok(!needsSummary({ ...m, verified: true, easy: {} }, today)) // 이미 요약 있음
  assert.ok(mixedEligible(m) && !mixedEligible({ end: 'x' }))
  assert.equal(mixedNote({ mixed: false }), '')
  assert.match(mixedNote(m), /장애인 대상 분야만/)
})

test('병행 공고 요약은 장애인 모집분야 내용이 없으면 실패', () => {
  const job = { mixed: true }
  assert.ok(verifyEasy(easy, ev, src, job).ok) // 누가·몇명·근거에 '장애' 있음
  const noDis = { ...easy, 누가: ['누구나 지원할 수 있어요'], 몇명: '5명' }
  const evNoDis = { ...ev, 누가: ['공고 내용을 자세히 읽어야 합니다'], 몇명: ['모집인원 장애 전형 5명'] }
  const r1 = verifyEasy(noDis, evNoDis, src, job)
  assert.ok(!r1.ok && r1.reasons.some((x) => x.includes('누가·몇명 칸에 장애인')))
  const r2 = verifyEasy(easy, { ...ev, 누가: ['공고 내용을 자세히 읽어야 합니다'], 몇명: ['공고 내용을 자세히 읽어야 합니다'] }, src, job)
  assert.ok(!r2.ok && r2.reasons.some((x) => x.includes('근거 문장이 없음')))
  assert.ok(verifyEasy(noDis, evNoDis, src).ok) // 병행이 아니면 이 검사는 하지 않는다
})

test('병행 공고 몇명 숫자는 장애인 분야와 함께 나온 근거에 묶여야 한다', () => {
  const job = { mixed: true }
  // 일반 분야에도 똑같이 있는 문장("모집인원 1명")만 근거로 쓰면 실패
  const evGeneric = { ...ev, 몇명: ['모집인원 5명'] }
  const r = verifyEasy(easy, evGeneric, src.replace('모집인원 장애 전형 5명', '모집인원 5명 장애인 5'), job)
  assert.ok(!r.ok && r.reasons.some((x) => x.includes('몇명 숫자가 장애인 모집분야와')))
  // 우대 문장은 장애인 분야 근거가 아니다
  const evBonus = { ...ev, 몇명: ['장애인 5명 우대 5%'], 누가: ['공고 내용을 자세히 읽어야 합니다'] }
  assert.ok(!verifyEasy(easy, evBonus, src + ' 장애인 5명 우대 5%', job).ok)
  // 수집 때 남긴 장애인 분야 근거에 숫자가 있으면 통과(한국화학연구원처럼 근거 문장이 일반 문장이어도)
  const jobFields = { mixed: true, mixedFields: ['대외협력실 행정업무 지원 5명 (장애인 제한경쟁, 대전)'] }
  assert.ok(verifyEasy(easy, evGeneric, src.replace('모집인원 장애 전형 5명', '모집인원 5명'), jobFields).reasons.every((x) => !x.includes('몇명 숫자')))
  // 세부 분야 인원 합계(disabledHires)를 함께 적은 경우(예: 2명+3명=총 5명)도 통과
  const jobWithTotal = { mixed: true, mixedFields: ['금강 2명', '낙동강 3명'], disabledHires: 5 }
  const easyWithTotal = { ...easy, 몇명: '금강 2명, 낙동강 3명으로 총 5명이에요.' }
  assert.ok(verifyEasy(easyWithTotal, evGeneric, src.replace('모집인원 장애 전형 5명', '모집인원 2명 3명 5명'), jobWithTotal).reasons.every((x) => !x.includes('몇명 숫자')))
  // 병행이 아니면 이 검사는 하지 않는다
  assert.ok(verifyEasy(easy, evGeneric, src.replace('모집인원 장애 전형 5명', '모집인원 5명')).ok)
})

test('병행 공고에 자동 요약을 넣으면 표시가 남는다', () => {
  const items = [{ id: 'a', end: '2026-10-30', mixed: true }, { id: 'b', end: '2026-10-30' }]
  const r = applyResults(items, [{ id: 'a', ok: true, easy: { x: 1 } }, { id: 'b', ok: true, easy: { x: 1 } }], today)
  assert.equal(r.items[0].auto.mixed, true)
  assert.equal(r.items[1].auto.mixed, undefined)
})

test('요약 빈 공고는 대기(하루 이하)와 막힘(하루 초과·대기 목록에 없음)으로 나눈다', () => {
  const today = '2026-11-10'
  const items = [
    { id: 'a', end: '2026-11-20' }, // 오늘 대기 시작 → 대기
    { id: 'b', end: '2026-11-20' }, // 어제 대기 시작 → 대기(경계)
    { id: 'c', end: '2026-11-20' }, // 이틀 전부터 → 막힘
    { id: 'd', end: '2026-11-20' }, // 대기 목록에 없음 → 막힘
    { id: 'e', end: '2026-11-20', verified: true, easy: { x: 1 } }, // 요약 있음 → 제외
    { id: 'f', end: '2026-11-01' }, // 마감 지남 → 제외
    { id: 'g', end: '2026-11-20', mixed: true }, // 일부 분야만 장애인 → 제외
  ]
  const pending = [{ id: 'a', since: '2026-11-10' }, { id: 'b', since: '2026-11-09' }, { id: 'c', since: '2026-11-08' }]
  assert.deepEqual(splitBlank(items, pending, today), { waiting: ['a', 'b'], stuck: ['c', 'd'] })
  assert.deepEqual(splitBlank([], [], today), { waiting: [], stuck: [] })
  assert.deepEqual(splitBlank(items, undefined, today).waiting, [])
})

test('대기 목록은 처음 들어온 날을 이어 둔다', () => {
  const items = [{ id: 'a', end: '2026-11-01', title: 't', org: 'o', url: 'u' }, { id: 'b', end: '2026-11-01', verified: true, easy: {} }]
  const p = buildPending(items, today, [{ id: 'a', since: '2026-10-27' }])
  assert.deepEqual(p.map((x) => [x.id, x.since]), [['a', '2026-10-27']])
})

test('수집 때 검증된 요약과 자동 표시가 사라지지 않는다', () => {
  const prev = { id: '1', verified: true, easy, auto: { at: today }, mildOnly: true, url: 'fixed', urlFixed: true }
  const out = carryVerified({ id: '1', url: 'cut' }, prev)
  assert.equal(out.easy, easy)
  assert.equal(out.auto.at, today)
  assert.equal(out.mildOnly, true)
  assert.equal(out.url, 'fixed')
  assert.deepEqual(carryVerified({ id: '2' }, undefined), { id: '2' })
  // 혼합(mixed) 공고의 장애인 직무 슬라이싱(인원·근무지·직무목록)은 재수집 시 전체 공고 값으로 덮어써지지 않는다
  const prevMixed = { id: '308233', mixed: true, verified: true, easy, hires: 2, region: '부산', mixedFields: ['확률형아이템조사 -장애인 2명'], mixedEvidence: '국가등록장애인 해당자' }
  const freshMixed = { id: '308233', mixed: true, hires: 38, region: '서울,대구,부산,충남,전남광주', mixedEvidence: '짧은근거' }
  const keptMixed = carryVerified(freshMixed, prevMixed)
  assert.equal(keptMixed.hires, 2)
  assert.equal(keptMixed.region, '부산')
  assert.deepEqual(keptMixed.mixedFields, ['확률형아이템조사 -장애인 2명'])
  assert.equal(keptMixed.mixedSliced, true)
})

test('KEAD 재수집에도 자동 요약이 유지된다', () => {
  const prev = { id: 'kead-1', source: 'KEAD', title: '[x] 장애인만 채용', org: '한국장애인고용공단', end: '2026-11-10', disabledOnly: true, verified: true, easy, auto: { at: today } }
  const fresh = { ...prev, easy: undefined, verified: undefined, auto: undefined }
  const m = mergeKead([prev], [fresh], today)
  assert.equal(m.items[0].easy, easy)
  assert.equal(m.items[0].auto.at, today)
})

test('반영은 기존 요약을 덮어쓰지 않고 공고를 지우지 않는다', () => {
  const items = [
    { id: 'a', end: '2026-11-01' },
    { id: 'b', end: '2026-11-01', verified: true, easy: { 언제까지: '사람이 쓴 것' } },
    { id: 'c', end: '2026-11-01' },
  ]
  const results = [{ id: 'a', ok: true, easy }, { id: 'b', ok: true, easy }, { id: 'c', ok: false, easy }, { id: 'zzz', ok: true, easy }]
  const r = applyResults(items, results, today)
  assert.equal(r.items.length, 3)
  assert.deepEqual(r.applied, ['a'])
  assert.equal(r.items[1].easy.언제까지, '사람이 쓴 것')
  assert.equal(r.items[0].verified, true)
  assert.ok(r.items[0].auto.trialUntil)
  assert.equal(r.items[2].easy, undefined)
})

test('검증 통과 사례', () => {
  const v = verifyEasy(easy, ev, src)
  assert.deepEqual(v.reasons, [])
  assert.ok(v.ok)
})

test('급여 숫자가 원문과 다르면 실패', () => {
  const v = verifyEasy({ ...easy, 급여: '월 2,610,000원' }, ev, src)
  assert.ok(!v.ok)
  assert.match(v.reasons.join(), /숫자/)
})

test('근거 문장이 원문에 없으면 실패', () => {
  const v = verifyEasy(easy, { ...ev, 어디서: ['서울 본사 근무'] }, src)
  assert.ok(!v.ok)
  assert.match(v.reasons.join(), /근거가 원문에 없음/)
})

test('근거 없는 칸·빈 칸·글자 부족·빈칸 문구 남발은 실패', () => {
  assert.ok(!verifyEasy(easy, { ...ev, 어디서: [] }, src).ok)
  assert.ok(!verifyEasy({ ...easy, 어디서: '' }, ev, src).ok)
  assert.ok(!verifyEasy(easy, ev, '짧음').ok)
  const blank = Object.fromEntries(Object.keys(easy).map((k) => [k, k === '누가' ? [`${NO_INFO}.`] : `${NO_INFO}.`]))
  assert.match(verifyEasy(blank, {}, src).reasons.join(), /빈칸 문구/)
})

test('원문에 없는 이메일·주소와 준비 중 문구는 실패', () => {
  assert.ok(!verifyEasy({ ...easy, 접수: 'a@evil.com 으로 보내요' }, { ...ev, 접수: ['문의 042-620-6239'] }, src).ok)
  assert.ok(!verifyEasy({ ...easy, 무슨일: '준비 중' }, ev, src).ok)
})

test('확인 필요 목록: 실패는 시도 횟수가 늘고 성공은 빠진다', () => {
  let r = updateReview([], [{ id: 'a', ok: false, reasons: ['x'] }], today)
  r = updateReview(r, [{ id: 'a', ok: false, reasons: ['y'] }, { id: 'b', ok: false, reasons: ['z'] }], today)
  assert.equal(r.find((x) => x.id === 'a').attempts, 2)
  r = updateReview(r, [{ id: 'a', ok: true, reasons: [] }], today)
  assert.deepEqual(r.map((x) => x.id), ['b'])
})

test('마감일 별도 시각 제한을 찾는다', () => {
  assert.deepEqual(deadlineLimitHours('접수기간: 2026. 10. 29.(목) ~ 11. 13.(금) 18:00 (접수마감일 16:00까지 접수에 한함)'), [16])
  assert.deepEqual(deadlineLimitHours('※ 마감 당일 18 시까지 접수분에 한함'), [18])
  assert.deepEqual(deadlineLimitHours('접수 마감일 오후 4시까지 접수'), [16])
  assert.deepEqual(deadlineLimitHours('접수기간 10. 15. ~ 10. 30. 18:00'), [])
  assert.equal(firstClockHour('2026년 11월 13일(금) 16:00까지'), 16)
  assert.equal(firstClockHour('2026년 11월 13일(금)'), null)
})

test('마감일 시각 제한이 있는데 요약이 다른 시각이면 실패 (306471 재발 방지)', () => {
  const s2 = src.replace('10. 30. 18:00', '10. 30. 18:00 (접수마감일 16:00까지 접수에 한함)')
  const ev2 = { ...ev, 언제까지: ['접수기간 2026. 10. 15. ~ 10. 30. 18:00 (접수마감일 16:00까지 접수에 한함)'] }
  const bad = verifyEasy(easy, ev2, s2)
  assert.ok(!bad.ok)
  assert.match(bad.reasons.join(), /마감일 시각 제한/)
  const good = verifyEasy({ ...easy, 언제까지: '2026년 10월 30일 16:00까지 (공고에는 18:00, 마감 날은 16:00까지만 받아요)' }, ev2, s2)
  assert.deepEqual(good.reasons, [])
  // 별도 제한이 없으면 기존처럼 통과
  assert.ok(verifyEasy(easy, ev, src).ok)
})

test('숫자 덩어리·첨부 링크 찾기', () => {
  assert.deepEqual(numTokens('월 2,650,380원 09:00'), ['2650380', '9', '0'])
  const html = '<a href="/f/x.hwp">공고문.hwp</a><a href="javascript:void(0)">x</a><a href="/file/generalFileDownload?a=1">붙임</a><a href="/about">소개</a>'
  assert.equal(attachmentLinks(html, 'https://e.kr/a/b').length, 2)
  assert.match(htmlToText('<p>가</p><script>x</script><p>나</p>'), /가\n나/)
})

test('원문 대조는 전각·기호 표기 차이를 같은 글자로 본다', () => {
  const srcAlt = src.replace('10. 30. 18:00', '10. 30. 18：00').replace('042-620-6239', '042–620–6239').replace('접수기간 2026. 10. 15. ~', '○ 접수기간 2026. 10. 15. ～')
  const v = verifyEasy(easy, ev, srcAlt)
  assert.ok(v.ok, JSON.stringify(v.reasons))
})

test('원문의 한글 수 표기(두 명)는 숫자 대조에서 숫자로 인정한다', () => {
  const srcKo = src.replace('모집인원 장애 전형 5명', '모집인원 장애 전형 다섯 명')
  const v = verifyEasy({ ...easy, 몇명: '5명' }, { ...ev, 몇명: ['모집인원 장애 전형 다섯 명'] }, srcKo)
  assert.ok(v.ok, JSON.stringify(v.reasons))
})

test('틀린 숫자는 여전히 실패한다', () => {
  const v = verifyEasy({ ...easy, 몇명: '7명' }, ev, src)
  assert.ok(!v.ok)
  assert.match(v.reasons.join(), /숫자 7/)
})

test('주소 뒤에 붙은 괄호·조사는 주소로 보지 않는다', () => {
  const src2 = `${src}\n접수 방법 채용 홈페이지 https://recruit.incruit.com/ekr 온라인 접수, 이메일 greenalmond@korea.kr`
  const ev2 = { ...ev, 접수: ['접수 방법 채용 홈페이지 https://recruit.incruit.com/ekr 온라인 접수'] }
  assert.deepEqual(linkTokens('홈페이지(https://recruit.incruit.com/ekr)에서 내요.'), ['https://recruit.incruit.com/ekr'])
  assert.deepEqual(linkTokens('이메일 greenalmond @korea.kr로 내요.'), ['greenalmond @korea.kr'])
  assert.ok(verifyEasy({ ...easy, 접수: '채용 홈페이지(https://recruit.incruit.com/ekr)에서 내요.' }, ev2, src2).ok)
  assert.ok(verifyEasy({ ...easy, 접수: '이메일 greenalmond @korea.kr로 내요.' }, { ...ev, 접수: ['이메일 greenalmond@korea.kr'] }, src2).ok)
})

test('원문에 없는 주소는 여전히 막고, 두 번째 주소도 검사한다', () => {
  const src2 = `${src}\n접수 https://a.example.kr 온라인`
  const ev2 = { ...ev, 접수: ['접수 https://a.example.kr 온라인'] }
  assert.ok(!verifyEasy({ ...easy, 접수: '채용 홈페이지(https://b.example.kr)에서 내요.' }, ev2, src2).ok)
  assert.ok(!verifyEasy({ ...easy, 접수: 'https://a.example.kr 또는 https://b.example.kr 에서 내요.' }, ev2, src2).ok)
  assert.ok(!verifyEasy({ ...easy, 접수: '@ 표시만 있어요.' }, ev2, src2).ok)
})

test('근거 없는 연장 칸은 빼고 통과한다', () => {
  const v = verifyEasy({ ...easy, 연장: '1년 더 할 수 있어요.' }, ev, src)
  assert.ok(v.ok, v.reasons.join())
  assert.ok(!('연장' in v.easy))
  const w = verifyEasy({ ...easy, 연장: '1년 더 할 수 있어요.' }, { ...ev, 연장: ['원문에 없는 연장 문장입니다'] }, src)
  assert.ok(w.ok, w.reasons.join())
  assert.ok(!('연장' in w.easy))
})

test('JOB-ALIO 상세 주소는 숫자 id 만 만든다', () => {
  assert.equal(alioDetailUrl('306614'), 'https://job.alio.go.kr/recruitview.do?idx=306614')
  assert.equal(alioDetailUrl('kead-217388'), null)
  assert.equal(alioDetailUrl('gojobs-307450'), null)
  assert.equal(attachmentLinks('<a href="https://www.alio.go.kr/download/download.json?fileNo=1">공고문.pdf</a>', 'https://job.alio.go.kr/').length, 1)
})

test('ZIP 첨부 링크·형식(zip vs hwpx)을 정확히 구분한다', () => {
  const html = '<a href="/file/down.do?id=1">붙임 공고 및 직무기술서.zip</a>'
  assert.equal(attachmentLinks(html, 'https://e.kr/').length, 1)
  const zipPk = Buffer.concat([Buffer.from('PK\x03\x04'), Buffer.from('test.hwp')])
  const hwpxPk = Buffer.concat([Buffer.from('PK\x03\x04'), Buffer.from('Contents/section0.xml')])
  assert.equal(kindOf('공고.zip', zipPk), 'zip')
  assert.equal(kindOf('down.do', zipPk), 'zip')
  assert.equal(kindOf('down.do', hwpxPk), 'hwpx')
  assert.equal(kindOf('공고.hwpx', hwpxPk), 'hwpx')
})

test('로그인 만료·API키 오류는 공고 실패와 구분한다', () => {
  assert.ok(isAuthError('claude 종료코드 1: Failed to authenticate: OAuth session expired and could not be refreshed'))
  assert.ok(isAuthError('GEMINI_API_KEY 환경변수 미설정(사용자 환경변수 등록 필요)'))
  assert.ok(isAuthError('Gemini API 인증 오류(GEMINI_API_KEY 확인 필요): HTTP 403'))
  assert.ok(!isAuthError('claude 종료코드 1: 응답에 JSON 없음'))
})

test('Gemini API 호출은 헤더로만 키를 전달하고 JSON 응답과 인증 오류를 처리한다', async () => {
  let calledUrl = ''
  let calledHeaders = {}
  const okFetch = async (url, opts) => {
    calledUrl = url
    calledHeaders = opts.headers
    return {
      ok: true,
      status: 200,
      json: async () => ({
        candidates: [{ content: { parts: [{ text: JSON.stringify({ easy, evidence: ev }) }] } }],
      }),
    }
  }
  const r = await askGemini('테스트 프롬프트', 'TEST_KEY_ONLY', okFetch, 'gemini-3.5-flash')
  assert.equal(r.model, 'gemini-3.5-flash')
  assert.ok(!calledUrl.includes('TEST_KEY_ONLY'))
  assert.equal(calledHeaders['x-goog-api-key'], 'TEST_KEY_ONLY')
  assert.ok(verifyEasy(r.json.easy, r.json.evidence, src).ok)

  const authFailFetch = async () => ({
    ok: false,
    status: 400,
    text: async () => 'API_KEY_INVALID for AIzaSyDummySecretValue1234567890 and AQ.Ab8RN6DummySecretValue123456',
  })
  const rErr = await askGemini('테스트 프롬프트', 'TEST_KEY_ONLY', authFailFetch, 'gemini-3.5-flash')
  assert.ok(isAuthError(rErr.error))
  assert.ok(!rErr.error.includes('AIzaSy') && !rErr.error.includes('AQ.Ab8RN6'))
  assert.equal(resolveGeminiKey({ AUTOSUM_SKIP_REG_ENV: '1' }), '')
  assert.ok(parseModelJson('```json\n{"a":1}\n```').json.a === 1)
})

test('Gemini API 3키 분리 인식(중복 제거·뼝이 마지막) 및 429 할당량 초과 시 순차 자동 교대', async () => {
  const keys = resolveGeminiKeys({
    AUTOSUM_SKIP_REG_ENV: '1',
    GEMINI_API_KEY_MODUPUM: 'KEY_A',
    GEMINI_API_KEY: 'KEY_A',
    GEMINI_API_KEY_PERSONAL: 'KEY_B',
    GEMINI_API_KEY_PPYEONG: 'KEY_C',
  })
  assert.deepEqual(keys.map((k) => k.label), ['MODUPUM', 'PERSONAL', 'PPYEONG'])
  assert.ok(isQuotaError('Gemini API HTTP 429: RESOURCE_EXHAUSTED'))

  const triedKeys = []
  const failoverFetch = async (_url, opts) => {
    const k = opts.headers['x-goog-api-key']
    triedKeys.push(k)
    if (k === 'KEY_A' || k === 'KEY_B') {
      return { ok: false, status: 429, text: async () => 'RESOURCE_EXHAUSTED quota exceeded' }
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        candidates: [{ content: { parts: [{ text: JSON.stringify({ easy, evidence: ev }) }] } }],
      }),
    }
  }
  const r = await askGeminiWithFailover('테스트', keys, failoverFetch, 'gemini-3.5-flash')
  assert.equal(r.error, undefined)
  assert.equal(r.keyLabel, 'PPYEONG')
  assert.deepEqual(triedKeys, ['KEY_A', 'KEY_B', 'KEY_C'])
})

test('PDF 표 레이아웃에서 단독 콜론(:)이 줄 사이에 떨어지거나 라벨 콜론 차이가 있어도 통과하고, 시각 콜론 차이는 숫자로 잡는다', () => {
  const srcColon = `${src}\n□ 고용형태 계약에 의한 인턴(기간제 근로자)\n□ 방법 입사지원서 및 증빙서류(필수) 작성·스캔하여 한국장애인고용공단\n :\n 담당자 이메일로 제출`
  const evColon = {
    ...ev,
    무슨일고용: ['□ 고용형태 : 계약에 의한 인턴(기간제 근로자)'],
    접수: ['□ 방법 : 입사지원서 및 증빙서류(필수) 작성·스캔하여 한국장애인고용공단 담당자 이메일로 제출'],
  }
  assert.ok(verifyEasy(easy, evColon, srcColon).ok)
  assert.ok(!verifyEasy({ ...easy, 언제까지: '2026년 11월 19일 17:00까지' }, evColon, srcColon).ok)
})

test('Gemini 503 일시 과부하 시 보조 모델(gemini-3.5-flash-lite)로 자동 폴백한다', async () => {
  const { askGeminiWithFailover } = await import('./autosum-ai.mjs')
  const triedUrls = []
  const fakeFetch = async (url) => {
    triedUrls.push(url)
    if (url.includes('gemini-3.5-flash') && !url.includes('gemini-3.5-flash-lite')) {
      return { ok: false, status: 503, text: async () => '{"error":{"code":503,"status":"UNAVAILABLE"}}' }
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        candidates: [{ content: { parts: [{ text: JSON.stringify({ easy, evidence: ev }) }] } }],
      }),
    }
  }
  const r = await askGeminiWithFailover('테스트', [{ label: 'MODUPUM', key: 'K1' }], fakeFetch, 'gemini-3.5-flash')
  assert.equal(r.error, undefined)
  assert.equal(r.model, 'gemini-3.5-flash-lite')
  assert.ok(triedUrls.some((u) => u.includes('gemini-3.5-flash-lite')))
})

test('모든 키가 할당량을 넘으면 보조 모델로 넘어간다', async () => {
  const f = async (url) => url.includes('flash-lite')
    ? { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: '{"a":1}' }] } }] }) }
    : { ok: false, status: 429, text: async () => 'RESOURCE_EXHAUSTED' }
  const r = await askGeminiWithFailover('테스트', [{ label: 'A', key: '1' }, { label: 'B', key: '2' }], f, 'gemini-3.5-flash')
  assert.equal(r.model, 'gemini-3.5-flash-lite')
})

test('스크립트에만 있는 첨부(AddUploadedFile)도 찾고 다른 사이트 주소는 버린다', () => {
  const h = "AddUploadedFile('1', '공고문.hwp', '/upload/a.hwp', '1'); AddUploadedFile('2', 'x.hwp', 'https://evil.example/x.hwp', '1')"
  const l = attachmentLinks(h, 'https://www.pen.go.kr/main')
  assert.deepEqual(l.map((x) => x.url), ['https://www.pen.go.kr/upload/a.hwp'])
})

test('수집에서 사라진 검증 요약은 되살리고, 새 공고와 이미 있는 요약은 그대로 둔다', () => {
  const r = restoreLost([{ id: 'a', end: '2026-12-30' }, { id: 'b' }, { id: 'c', verified: true, easy: { 급여: '새' } }],
    [{ id: 'a', verified: true, easy: { 급여: '옛' } }, { id: 'c', verified: true, easy: { 급여: '옛' } }])
  assert.deepEqual(r.restored, ['a'])
  assert.equal(r.items[0].easy.급여, '옛')
  assert.equal(r.items[0].end, '2026-12-30')
  assert.equal(r.items[1].easy, undefined)
  assert.equal(r.items[2].easy.급여, '새')
})

test('회귀 방지: 원문에 급여 단위 충돌(봉급월액 vs 기본연봉)이 있으면 verifyEasy가 차단한다', () => {
  const conflictSrc = `${src}\n가. 봉급월액 지급 기준 적용\n기본연봉 2,053,010원`
  const r = verifyEasy(easy, ev, conflictSrc)
  assert.ok(!r.ok && r.reasons.some((x) => x.includes('원문 충돌')))
})

test('회귀 방지: 날짜의 요일이 실제 달력과 다르면 verifyEasy가 차단한다(01-01)', () => {
  const wrongDay = { ...easy, 언제까지: '2027년 1월 4일(목) 18:00까지' }
  const evDay = { ...ev, 언제까지: ['접수기간 2027. 1. 4. 18:00'] }
  const srcDay = `${src}\n접수기간 2027. 1. 4. 18:00`
  const rBad = verifyEasy(wrongDay, evDay, srcDay)
  assert.ok(!rBad.ok && rBad.reasons.some((x) => x.includes('요일 불일치')))
  const rGood = verifyEasy({ ...easy, 언제까지: '2027년 1월 4일(월) 18:00까지' }, evDay, srcDay)
  assert.ok(!rGood.reasons.some((x) => x.includes('요일 불일치')))
})

test('실행 간 파일 저장 모델 로테이션: 모델별 2질문씩 교대한다(01-01)', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'autosum-rot-'))
  const f = path.join(dir, 'rot.json')
  const picked = [0, 1, 2, 3, 4, 5].map(() => takeRotatedModel(f, ['gemini-3.5-flash', 'gemini-3.5-flash-lite']))
  assert.deepEqual(picked, [
    'gemini-3.5-flash',
    'gemini-3.5-flash',
    'gemini-3.5-flash-lite',
    'gemini-3.5-flash-lite',
    'gemini-3.5-flash',
    'gemini-3.5-flash',
  ])
  assert.equal(nextRotatedModel(7, ['gemini-3.5-flash', 'gemini-3.5-flash-lite']), 'gemini-3.5-flash-lite')
})
