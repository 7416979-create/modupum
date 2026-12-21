import test from 'node:test'
import assert from 'node:assert/strict'
import { isJobabaCandidate, parseJobaba, judgeText, judgeAll, alreadyOnSite, isKoreaCandidate, parseKorea, siteTitle, needsAlert } from './queue-check-lib.mjs'

test('서울대: 기관 원문의 지원자격에서 장애인 요건을 찾는다(12-21 누락)', () => {
  const r = judgeText('2. 지원자격 ○ 「장애인 고용촉진 및 직업재활법」 제2조 제1항에 따른 장애인에 해당하는 자 ※ 우대사항: 연건캠퍼스는 발달장애인(중증) 우대.')
  assert.equal(r.state, 'yes')
  assert.match(r.evidence, /장애인에 해당하는 자/)
})
test('구리시: 모집 인원 옆 (장애인) 표시를 알아본다(12-21 누락)', () => {
  assert.equal(judgeText('○ 담당업무: 환경미화 (장애인) 2명, 주차관리(보훈) 1명').state, 'yes')
})
test('한글박물관: 가점으로만 적힌 일반 채용은 제외한다', () => {
  const t = `응시자격 18세 이상인 자 ${'가'.repeat(800)} ㅇ 저소득층, 장애인(관계 법령에 따라 증명 가능한 자) 등 취업취약계층: 만점의 1% ※ 근거법률 : 「장애인 고용촉진 및 직업재활법」`
  assert.equal(judgeText(t).state, 'no')
})
test('우대·가점 문구와 공단 표시만으로는 올리지 않는다', () => {
  for (const t of ['지원자격 제한 없음. 우대사항: 「장애인 고용촉진 및 직업재활법」에 따른 장애인', '[장애인만 채용] 사무행정 2명', '사무보조 (장애인 우대) 2명', '가점 장애인 (10%) 「장애인고용촉진 및 직업재활법」 제2조에 따른 장애인'])
    assert.notEqual(judgeText(t).state, 'yes', t)
  assert.equal(judgeAll(['', '[장애인만 채용]']).state, 'unsure')
})
test('이미 있는 공고: 공단 글 제목에 든 기관 이름과 마감일로 본다', () => {
  const jobs = [{ id: '308182', org: '한국어촌어항공단', title: 'x', end: '2027-01-04' }]
  const q = { id: 'kead-1', org: '한국장애인고용공단', title: '[서울남부지사] 한국어촌어항공단[사무지원(장애)] 제한경쟁', end: '2027-01-04', source: 'KEAD' }
  assert.equal(alreadyOnSite(q, jobs)?.id, '308182')
  assert.equal(alreadyOnSite({ ...q, end: '2027-01-05' }, jobs), null)
})
test('정책브리핑 후보: 채용 대상으로 적힌 것만', () => {
  for (const t of ['은평경찰서 공무직 근로자 장애인 특별전형 채용 공고', '2027년 가람중학교 환경실무사 채용 공고(장애인우선채용)', '기간제 직원 공개채용(장애인 제한경쟁/도예)']) assert.equal(isKoreaCandidate(t), true, t)
  for (const t of ['개방형직위 공개모집 공고(복지가족국장, 장애인복지과장)', '고용센터 기간제근로자(일반, 장애인)채용 서류합격자 및 면접일정 공고', '한국장애인문화예술원 채용(일반행정)']) assert.equal(isKoreaCandidate(t), false, t)
})
test('정책브리핑 목록 읽기와 제목 꼬리표', () => {
  const r = parseKorea('<tr><td class="subject"><a href="/archive/recruitInfoView.do?dataId=402610">은평 채용</a></td><td>은평경찰서</td><td>2026.12.18</td><td> 2026.12.28 </td></tr>')
  assert.deepEqual([r[0].id, r[0].org, r[0].end], ['korea-402610', '은평경찰서', '2026-12-28'])
  assert.equal(siteTitle('2027년 가람중학교 환경실무사 채용 공고(장애인우선채용)'), '2027년 가람중학교 환경실무사 채용 공고')
})
test('알림: 이틀 넘게 묵었거나 마감 5일 안', () => {
  const now = Date.parse('2026-12-21T12:00:00+09:00')
  const q = { status: 'pending', addedAt: '2026-12-21T00:00:00Z', end: '2027-01-20' }
  assert.equal(needsAlert(q, now), false)
  assert.equal(needsAlert({ ...q, addedAt: '2026-12-18T00:00:00Z' }, now), true)
  assert.equal(needsAlert({ ...q, end: '2026-12-24' }, now), true)
  assert.equal(needsAlert({ ...q, end: '2026-12-24', status: 'hidden' }, now), false)
})
test('확정 공고는 고용공단 재수집 뒤에도 요약과 함께 남고 두 번 뜨지 않는다', async () => {
  const { mergeKead } = await import('./kead-lib.mjs')
  const done = { id: 'kead-9', title: '환경미화 채용', org: '한국장애인고용공단', end: '2026-12-27', url: 'https://www.kead.or.kr/v?9', source: 'KEAD', disabledOnly: true, reviewed: { verdict: '확실' }, verified: true, easy: { a: 1 } }
  const r = mergeKead([done], [{ ...done, reviewed: undefined, verified: undefined, easy: undefined }], '2026-12-21')
  assert.equal(r.items.length, 1)
  assert.deepEqual(r.items[0].easy, { a: 1 })
})
test('종로문화재단: 같은 재단의 다른 분야 공고를 같은 공고로 보지 않고, 자격 문구를 알아본다', () => {
  const jobs = [{ id: 'kead-218256', org: '종로문화재단', title: '환경미화 채용', end: '2026-12-24', source: 'KEAD' }]
  assert.equal(alreadyOnSite({ id: 'kead-218254', org: '한국장애인고용공단', title: '종로문화재단 문화예술행정 1명 채용', end: '2026-12-24', source: 'KEAD' }, jobs), null)
  assert.equal(judgeText('3. 응시자격 ⦁ 학력, 전공, 성별 제한없음 ⦁ 「장애인고용촉진 및 직업재활법 시행령」 제3조(장애인의 기준)에 해당인 장애인인 자').state, 'yes')
})
test('잡아바: 채용 대상만 고르고, 나라일터에 있는 같은 공고와 다른 기관 공고를 구분한다', () => {
  for (const t of ['계약직 단시간근로자-장애인(진단검사의학과) 채용 재공고', '2026-52(중증 장애인 청년인턴) 채용공고', '2027년 장애인일자리사업 참여자 모집 공고', '병원보조원(장애인, 비정규직) 신규채용']) assert.equal(isJobabaCandidate(t), true, t)
  for (const t of ['구리시장애인체육회 일반사무직(과장) 채용공고', '2027년 장애인일자리사업(직무지도원) 모집 공고', '하남장애인자립생활센터 직원 채용 공고']) assert.equal(isJobabaCandidate(t), false, t)
  const [r] = parseJobaba({ PUBLIC_JOB_LIST: [{ seq: '1', title: '[수원시] 수원서광학교 간호조무사 채용', instNm: '경기도교육청', endDt: '2026-12-24', dtlUrl: 'https://www.gojobs.go.kr/apmView.do?empmnsn=402488&flag=U' }] })
  assert.equal(r.title, '수원서광학교 간호조무사 채용')
  assert.equal(alreadyOnSite(r, [{ id: 'gojobs-402488', org: 'x', title: 'y', end: '2026-12-24' }])?.id, 'gojobs-402488')
  const site = [{ id: '1', org: '국립중앙의료원', title: '간호사 정규직 채용 공고', end: '2026-12-28' }]
  assert.equal(alreadyOnSite({ id: 'jobaba-2', org: '국립중앙의료원', title: '계약직 단시간근로자-장애인(진단검사의학과) 채용 재공고', end: '2026-12-28', source: '경기도 잡아바' }, site), null)
})
