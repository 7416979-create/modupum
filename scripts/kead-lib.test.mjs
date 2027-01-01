import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseList, bodyLines, bodyEndDate, summarize, buildJob, isKeadDisabledTitle, mergeKead, viewUrl, UNKNOWN } from './kead-lib.mjs'

const rules = JSON.parse(readFileSync(new URL('./keywords.json', import.meta.url), 'utf8'))

const tr = (n, id, title, end, start) => `<tr><td>${n}</td><td><a class="view_link" href="javascript:void(0);" onClick="javascript:fn_bbsView('${id}'); ">
 ${title} </a></td><td>서울특별시</td><td>영등포구</td><td>공사/공기업</td><td> ${end}</td><td>${start}</td></tr>`
const html = `<table><tbody>${tr(2, 217086, '[서울남부지사] 중증장애인 사무보조 채용공고(~11.5. 16시)', '2026-11-05', '2026-10-22')}
${tr(1, 217000, '[강원지사] 조달청 공무직 장애인 전형 공고(장애인만)', '2026-10-28', '2026-10-16')}</tbody></table>`

test('목록 행을 읽는다', () => {
  const rows = parseList(html)
  assert.equal(rows.length, 2)
  assert.equal(rows[0].id, '217086')
  assert.equal(rows[0].end, '2026-11-05')
  assert.equal(rows[0].region, '서울특별시 영등포구')
})

const body = `<div class="main_text"><p>1. 사업체명 : 한국해외인프라도시개발지원공사&nbsp;</p>
<p>4. 채용인원 : 3명</p><p>5. 근무조건 : 계약직 시간제</p>
<p>9. 지원자격 : 중증장애인에 해당하는 자</p>
<p>10. 모집기간 :&nbsp; 2026. 10. 22.(목) ~ 2026. 11. 6.(목) 16:00 접수마감</p>
<p>12. 지원방법 : 이메일 제출, abc@kead.or.kr로 보내주시기 바랍니다.</p>
<p>13. 문의: 담당자 장애인고용공단 02-000-0000</p></div>`

test('본문에서 확인되는 사실만 요약하고 이메일은 가린다', () => {
  const lines = bodyLines(body)
  const s = summarize(lines)
  assert.equal(s.hires, 3)
  assert.match(s.summary.접수방법, /이메일/)
  assert.ok(!s.summary.접수방법.includes('abc@'))
  assert.deepEqual(s.summary.장애인관련, ['9. 지원자격 : 중증장애인에 해당하는 자'])
})
test('본문에 없는 항목은 확인 안 됨', () => {
  const s = summarize(['아무 내용 없음'])
  assert.equal(s.summary.채용인원, UNKNOWN)
  assert.equal(s.summary.접수방법, UNKNOWN)
  assert.deepEqual(s.summary.장애인관련, [UNKNOWN])
})
test('마감일이 목록과 본문이 다르면 본문 우선 + 안내문', () => {
  const rows = parseList(html)
  assert.equal(bodyEndDate(bodyLines(body), '2026-11-05'), '2026-11-06')
  const job = buildJob(rows[0], bodyLines(body), rules)
  assert.equal(job.end, '2026-11-06')
  assert.ok(job.notes.some((n) => n.includes('다릅니다')))
  assert.equal(job.url, viewUrl('217086'))
  assert.equal(job.org, '한국해외인프라도시개발지원공사')
})
test('제목에 장애인 대상이 없으면 disabledOnly 가 false 이고 안내문은 붙이지 않는다', () => {
  const [a, b] = parseList(html)
  const c = { ...a, title: '[서울지역본부] 경성고등학교 미화 1명 모집(채용시)' }
  // 고용공단 제목의 '장애인만' 표시만으로는 전용으로 보지 않는다(원문 확인 전까지). 제한경쟁 등 명확한 표현만 전용.
  assert.equal(buildJob(a, [], rules).disabledOnly, false)
  assert.equal(buildJob(c, [], rules).disabledOnly, false)
  assert.equal(buildJob({ ...a, title: '[강원] 장애인 제한경쟁 채용' }, [], rules).disabledOnly, true)
  // '장애인 전형'은 명확한 전용 표현이라 전용으로 본다.
  assert.equal(buildJob(b, [], rules).disabledOnly, true)
})
test('검단구 사례: 제목 장애인만 + 본문 우대사항만이면 전용이 아니고, 제한경쟁 표현이 있으면 전용 유지', () => {
  const [a] = parseList(html)
  const row = { ...a, title: '[장애인만 채용] 민주평화통일자문회의 인천 검단구협의회 사무원(무기계약직) 채용 안내' }
  const prefOnly = ['1. 모집직종 : 사무원(무기계약직)', '※기본사항 및 응시자격', '- 장애인 우대사항 적용', '- 만 18세 이상, 만 60세 이하인 자']
  assert.equal(buildJob(row, prefOnly, rules).disabledOnly, false)
  // 제목에 전용 표현(장애인 전형)이 있어도 본문이 우대사항만이면 전용으로 올리지 않고 안내문을 붙인다.
  const job = buildJob({ ...row, title: '[장애인 전형] 검단구 사무원 채용' }, prefOnly, rules)
  assert.equal(job.disabledOnly, false)
  assert.match(String(job.notes), /우대사항으로만/)
  const restricted = [...prefOnly, '※제한경쟁 채용(장애인)']
  assert.equal(buildJob({ ...row, title: '[장애인 제한경쟁] 검단구 사무원 채용' }, restricted, rules).disabledOnly, true)
})
test('본문 첫 줄의 고용공단 표시 [장애인만 채용]은 제한 표현으로 치지 않고, 기관이 쓴 장애인 제한 채용은 전용으로 본다', () => {
  const [a] = parseList(html)
  const row = { ...a, title: '[장애인만 채용] 우체국 집배 보조 채용' }
  const tagOnly = ['[장애인만 채용]', '1. 모집직종 : 사무원', '- 만 18세 이상']
  assert.equal(buildJob(row, tagOnly, rules).disabledOnly, false)
  const restricted = ['[장애인만 채용]', '1. 채용방식 : 장애인 제한 채용', '- 만 18세 이상']
  assert.equal(buildJob(row, restricted, rules).disabledOnly, true)
  const pref = ['[장애인만 채용]', '- 장애인 우대', '- 만 18세 이상']
  assert.equal(buildJob(row, pref, rules).disabledOnly, false)
})
test('합칠 때 마감 지난 것·이미 있는 공고는 넣지 않고 이전 KEAD 분은 바꾼다', () => {
  const [a] = parseList(html)
  const job = buildJob(a, bodyLines(body), rules)
  const old = { ...job, id: 'kead-1', title: '옛 공고', end: '2026-11-30' }
  const same = { id: 'x', title: 'zz', org: '한국해외인프라도시개발지원공사', end: '2026-11-06', url: 'https://a.kr/x?1', disabledOnly: true }
  assert.equal(mergeKead([old], [job], '2026-10-22').items.some((j) => j.id === 'kead-1'), false)
  assert.equal(mergeKead([same], [job], '2026-10-22').added, 0)
  assert.equal(mergeKead([], [{ ...job, end: '2026-10-01' }], '2026-10-22').added, 0)
})
test('이전 KEAD 공고에 채운 쉬운 요약(verified, easy)은 다시 합쳐도 남는다', () => {
  const [a] = parseList(html)
  const job = { ...buildJob(a, bodyLines(body), rules), disabledOnly: true, end: '2026-11-30' }
  const prev = { ...job, verified: true, easy: { 언제까지: 'x' } }
  const r = mergeKead([prev], [job], '2026-10-22')
  const got = r.items.find((j) => j.id === job.id)
  assert.equal(got.verified, true)
  assert.deepEqual(got.easy, { 언제까지: 'x' })
})

test('KEAD 제목에 장애인 대상이 드러나면 통과, 기관명·우대·혼합은 거른다', () => {
  const ok = [
    '[서울남부지사] 2026년 한국해외인프라도시개발지원공사 중증장애인 사무보조 채용공고(~11.5. 16시)',
    '[경기북부지사] 의정부지방공소청 장애인 공무직근로자(사무원) 경력경쟁채용',
    '[광주보훈요양원]2026년 제3차 중증장애인 체험형 청년인턴(단시간_일4시간)채용공고',
    '[서울동부지사] 대한무역투자진흥공사 장애인 체험형 청년 인턴 채용(~11/8)',
    '[장애인채용] 2026년 농촌진흥청 일반직공무원 경력경쟁채용시험 공고',
    '장애인 근로자 모집',
  ]
  for (const t of ok) assert.equal(isKeadDisabledTitle(t), true, t)
  const no = [
    '[경기동부지사] 용인시장애인자립생활센터 권리중심형 일자리 추가 모집',
    '[서울지역본부] 한국언론진흥재단 체험형 청년인턴 2명 모집(~11/9)',
    '[서울지역본부] 경성고등학교 미화 1명 모집(채용시)',
    '일반직 채용 (장애인 우대)',
    '비장애인 포함 공개경쟁 채용',
  ]
  for (const t of no) assert.equal(isKeadDisabledTitle(t), false, t)
})

test('전용 공고는 근거 한 줄(disabledEvidence)을 갖고, 전용이 아니면 근거는 비어 있다', () => {
  const [a] = parseList(html)
  const row = { ...a, title: '[장애인만 채용] 우체국 집배 보조 채용' }
  const restricted = ['[장애인만 채용]', '1. 채용방식 : 장애인 제한 채용', '- 만 18세 이상']
  const j = buildJob(row, restricted, rules)
  assert.equal(j.disabledOnly, true)
  assert.equal(j.disabledEvidence, '1. 채용방식 : 장애인 제한 채용')
  assert.equal(buildJob(row, ['[장애인만 채용]', '- 장애인 우대', '- 만 18세 이상'], rules).disabledEvidence, '')
  // 본문 근거가 없고 제목 규칙으로 전용이면 제목을 근거로 쓴다(60자 이내).
  const t = buildJob({ ...a, title: '[강원] 장애인 제한경쟁 채용' }, [], rules)
  assert.equal(t.disabledEvidence, '[강원] 장애인 제한경쟁 채용')
  assert.ok(buildJob({ ...a, title: `[강원] 장애인 제한경쟁 ${'가'.repeat(80)}` }, [], rules).disabledEvidence.length <= 60)
})

test('두 자리 연도와 임용일: 접수 마감일만 고른다', () => {
  const a = '접수기간 : 26.10.30.(금)~26.11.16.(월) 09:00까지'
  const b = '10. 전형절차: 원서접수(~11.16.) - 면접전형(12.1) - 합격발표(12.4) - 임용(2027.1.1.)'
  assert.equal(bodyEndDate([a, b], '2026-11-16'), '2026-11-16')
  assert.equal(bodyEndDate([b], '2026-11-16'), '2026-11-16')
})

test('지원자격 칸의 장애인 요건은 전용으로 보고, 우대사항 칸은 보지 않는다(12-20)', () => {
  const row = { id: '9', title: '[서울지역본부] 종로문화재단 환경미화 1명 채용', region: '', category: '공사/공기업', end: '2026-12-24', start: '2026-12-15' }
  const law = '「장애인고용촉진 및 직업재활법」에 따른 장애인'
  const j = buildJob(row, ['3. 응시자격', '⦁「장애인고용촉진 및 직업재활법 시행령」 제3조(장애인의 기준)에 해당인 장애인인 자'], rules)
  assert.equal(j.disabledOnly, true)
  assert.equal(j.org, '종로문화재단')
  assert.equal(buildJob(row, ['○ 모집직무 및 인원: 행정(공통) 계약직(장애인제한) 1명', '- 우대사항: 엑셀 능숙자'], rules).disabledOnly, true)
  assert.equal(buildJob(row, ['응시자격', '- 만 18세 이상', '우대사항', `- ${law}`], rules).disabledOnly, false)
  assert.equal(buildJob(row, ['우대사항', '- 장애인인 자'], rules).disabledOnly, false)
  assert.equal(buildJob(row, ['응시자격 및 우대사항', `- ${law}`], rules).disabledOnly, false)
  assert.equal(buildJob({ ...row, title: '[서울남부지사] 공간정보품질관리원 장애인 사무행정 직원 채용(3명)' }, ['□ 지원자격 및 우대사항', `- ${law}`, '- 자격증 소지자 우대'], rules).disabledOnly, true)
})

test("지원자격 칸 안에서는 '장애인'이라는 말만 있으면 인정하고, 기관·법 이름·증명서·다음 칸은 보지 않는다(12-20)", () => {
  const row = { id: '9', title: '[경기지역본부] 어느재단 총무 채용', region: '', category: '공사/공기업', end: '2026-12-24', start: '2026-12-15' }
  const only = (lines) => buildJob(row, lines, rules).disabledOnly
  assert.equal(only(['지원자격', '- 장애인에 해당하는 자']), true)
  assert.equal(only(['지원자격', '- 만 18세 이상', '- 장애인등록증 소지 시 제출']), false)
  assert.equal(only(['지원자격', '- 비장애인도 지원 가능']), false)
  assert.equal(only(['지원자격', '- 장애인 우대']), false)
  assert.equal(only(['지원자격', '- 만 18세 이상', '4. 채용절차', '- 장애인은 필기 면제']), false)
  assert.equal(only(['- 문의: 한국장애인고용공단 경기지역본부']), false)
})

test('제목에 (재)·(사) 접두어가 붙은 기관명도 orgFromTitle/buildJob에서 빠뜨리지 않는다(01-01)', () => {
  const row = { id: '218617', title: '[경기북부지사] (재)고양문화재단 사무직원 채용(1명)', region: '', category: '공사/공기업', end: '2027-01-11', start: '2026-12-30' }
  assert.equal(buildJob(row, ['- 1. 근무지: 고양시', '- 6. 채용인원: 1명'], rules).org, '(재)고양문화재단')
})
