import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseList, buildGojobs, mergeJobs, searchUrl, isDisabledOnlyTitle, isNotice } from './gojobs-lib.mjs'

const rules = JSON.parse(readFileSync(new URL('./keywords.json', import.meta.url), 'utf8'))

const tr = (n, title, org, start, end, sn) => `<tr >
 <td align="center" scope="row">${n}</td>
 <td class="ta_l elip"> <div><img src="/images/icon/rec_img3.png" alt="공공"/></div>
  <a style="x" href="javascript:fn_apmView('020', '${sn}')"> ${title} </a> </td>
 <td align="center"> ${org} </td> <td align="center"> ${start}</b> </td> <td align="center"> ${end} </td> <td align="center"> 22 </td> </tr>`

const html = `<div>Total 3397 (1/340)</div><table><tbody>
${tr(1, '2026년 제28차 충남사회서비스원 본부 기간제(사무보조-장애인전형) 직원 공개채용 재공고', '충남사회서비스원', '2026-10-19', '2026-10-29', 306018)}
${tr(2, '국립현대미술관 청주관운영부 공무직근로자(학예원) 장애인 제한경쟁채용 공고', '국립현대미술관', '2026-10-19', '2026-10-26', 306017)}
${tr(3, '2026년도 제1차 직원(일반정규직, 보훈제한경쟁 포함), 체험형 청년인턴(장애인 제한경쟁) 채용', '한국어딘가', '2026-10-18', '2026-10-30', 306016)}
${tr(4, '장애인 제한경쟁 마감된 공고', '기관', '2026-09-01', '2026-09-10', 300001)}
</tbody></table>`

test('목록 행을 읽는다', () => {
  const { total, rows } = parseList(html)
  assert.equal(total, 3397)
  assert.equal(rows.length, 4)
  assert.deepEqual(rows[0], { code: '020', sn: '306018', title: '2026년 제28차 충남사회서비스원 본부 기간제(사무보조-장애인전형) 직원 공개채용 재공고', org: '충남사회서비스원', orgType: '공공기관', start: '2026-10-19', end: '2026-10-29' })
})

test('접수 중 공고 중 장애인전형·제한경쟁만 담는다(일반 경쟁·마감 공고는 뺀다)', () => {
  const jobs = buildGojobs(parseList(html).rows, rules, '2026-10-19')
  assert.deepEqual(jobs.map((j) => [j.id, j.disabledOnly]), [
    ['gojobs-306018', true],
    ['gojobs-306017', true],
  ])
  assert.equal(jobs[0].source, '나라일터')
  assert.equal(jobs[0].url, 'https://modupum.kr/gojobs/306018/')
})

test('띄어쓰기가 달라도 전용으로 알아보고, 합격자 발표는 뺀다', () => {
  assert.equal(isDisabledOnlyTitle('공무직근로자(행정실무원, 장애인구분) 채용 공고', rules), true)
  assert.equal(isDisabledOnlyTitle('기간제 근로자(휴직대체, 장애인제한 경쟁) 채용', rules), true)
  assert.equal(isDisabledOnlyTitle('(동남청) 공무직 근로자 장애인 제한 공개경쟁 채용 공고', rules), true)
  assert.equal(isDisabledOnlyTitle('기간제근로자(장애인) 채용 계획 공고', rules), true)
  assert.equal(isDisabledOnlyTitle('공무직 근로자(행정실무원 장애인구분) 면접전형 합격자 및 안내', rules), true)
  const rows = [{ code: '020', sn: '1', title: '공무직(장애인구분) 면접전형 합격자 발표', org: 'x', start: '', end: '2026-12-01' }]
  assert.deepEqual(buildGojobs(rows, rules, '2026-10-19'), [])
})

test('서류전형 결과 공고는 공고 제목에 있어도 뺀다', () => {
  const rows = [{ code: '020', sn: '306470', title: '국립현대미술관 행정지원과 공무직 근로자 채용(장애인 제한경쟁) 서류전형 결과 공고', org: '국립현대미술관', start: '', end: '2026-10-26' }]
  assert.deepEqual(buildGojobs(rows, rules, '2026-10-23'), [])
  assert.equal(isNotice('최종합격자 발표(장애인 제한경쟁)', rules), true)
  assert.equal(isNotice('국립현대미술관 공무직 근로자 채용(장애인 제한경쟁) 공고', rules), false)
})

test('장애인 특별전형도 전용으로 본다(12-21 경찰서 공고 누락)', () => {
  assert.equal(isDisabledOnlyTitle('은평경찰서 공무직 근로자[무기직‧환경미화분야] 장애인 특별전형 채용 공고', rules), true)
  assert.equal(isDisabledOnlyTitle('2026년 제1회 공무직근로자(사무보조-장애) 제한경쟁채용 공고', rules), true)
})

test('전용 표현이 없으면 제외한다(우대·우선채용 포함)', () => {
  assert.equal(isDisabledOnlyTitle('2026년 환경실무사 채용 공고(장애인우선채용)', rules), false)
  assert.equal(isDisabledOnlyTitle('공무직근로자(시설관리_장애인) 채용 공고문', rules), true)
  assert.equal(isDisabledOnlyTitle('장애인 우대 채용', rules), false)
})

test('원문 링크는 제목으로 검색한 목록 주소다', () => {
  assert.match(searchUrl('가 나', '020'), /searchKeyword=%EA%B0%80%20%EB%82%98$/)
})

test('같은 기관·제목은 한 번만 넣는다', () => {
  const base = [{ id: '1', org: '충남사회서비스원', title: '공고 A', end: '2026-11-01' }]
  const extra = [
    { id: 'g1', org: '충남사회서비스원', title: '공고  A', end: '2026-11-01' },
    { id: 'g2', org: '다른기관', title: '공고 B', end: '2026-10-25' },
  ]
  assert.deepEqual(mergeJobs(base, extra).map((j) => j.id), ['g2', '1'])
})
