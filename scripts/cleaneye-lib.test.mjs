import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { listForm, codeForm, viewUrl, parseList, codeMapOf, detailOf, codesOf, isDisabledTitle, isCandidateTitle, regionOf, hiresOf, buildCleaneyeJob, mergeCleaneye, OPEN_STATUS, CLEANEYE_SOURCE } from './cleaneye-lib.mjs'
import { dedupeJobs } from './dedupe-lib.mjs'

const rules = JSON.parse(readFileSync(new URL('./keywords.json', import.meta.url), 'utf8'))

const listJson = {
  cnt: 2,
  list: [
    { status: '709001', empyear: '2026', ypEntId: 'B000064', entSeq: '000026', entName: '청주시문화산업진흥재단', entTitle: '2027년도 (재)청주시문화산업진흥재단 제1차 직원(기간제근로자) 공개채용 공고(뮤지엄숍, 카페C)', employGb: '703003', pubDate: '2026-12-02', pubEndDate: '2026-12-10' },
    { status: '709001', empyear: '2026', ypEntId: 'B000070', entSeq: '000011', entName: '', entTitle: '', pubDate: '2026-12-02', pubEndDate: '2026-12-10' },
  ],
}

const detailHtml = (fields) =>
  `<div class="detail_inner">${Object.entries(fields).map(([k, v]) => `<dl>\n<dt>${k}</dt>\n<dd id="x">${v}</dd>\n</dl>`).join('\n')}</div>`

test('목록 조건은 모집 중(709001)과 쪽 번호를 보낸다', () => {
  const form = listForm(3)
  assert.equal(form.get('status'), OPEN_STATUS)
  assert.equal(form.get('pageIndex'), '3')
  assert.equal(codeForm('P000005').get('dtlCd'), 'P000005')
})

test('목록 응답을 행으로 바꾸고 제목·마감일이 없는 행은 버린다', () => {
  const rows = parseList(listJson)
  assert.equal(rows.length, 1)
  assert.equal(rows[0].id, 'cleaneye-2026-B000064-000026')
  assert.equal(rows[0].org, '청주시문화산업진흥재단')
  assert.equal(rows[0].end, '2026-12-10')
  assert.equal(parseList({ list: [{ ...listJson.list[0], pubEndDate: '' }] }).length, 0)
  assert.equal(parseList({ list: [{ ...listJson.list[0], empyear: '2024', pubEndDate: '2400-03-19' }] }).length, 0, '마감 연도 오타는 거른다')
})

test('원문 링크는 상세 화면 주소(GET)다', () => {
  const row = parseList(listJson)[0]
  assert.equal(viewUrl(row), 'https://job.cleaneye.go.kr/user/ypCareersData.do?empyear=2026&ypEntId=B000064&entSeq=000026')
})

test('상세 화면의 dt/dd 글과 스크립트 코드값을 읽는다', () => {
  const html = detailHtml({ 채용인원: '2명', 우대사항: '장애인 우대', '접수기간 ': '2026-12-02 ~ 2026-12-10' }) +
    "<script>var workPlace = '704011';\nvar yearincome = '706007';\nvar employGb = '703003';</script>"
  const d = detailOf(html)
  assert.equal(hiresOf(d.채용인원), 2)
  assert.equal(d.우대사항, '장애인 우대')
  assert.deepEqual(codesOf(html), { workPlace: '704011', yearincome: '706007', employGb: '703003' })
  assert.equal(codeMapOf([{ code: '704011', codenm: '충청북도 청주시' }])['704011'], '충청북도 청주시')
  assert.equal(codeMapOf({ data: [{ code: '704009', codenm: '경기도' }] })['704009'], '경기도')
  assert.equal(regionOf('충청북도 청주시 청원구 상당로 314'), '충청북도 청주시')
})

test('제목에 장애인 전용 표현이 있으면 전용으로 본다', () => {
  assert.equal(isDisabledTitle('[한국수자원공사] 사회형평적 인재 채용 공고(장애인 제한채용)', rules), true)
  assert.equal(isDisabledTitle('2026년 장애인 구분모집 직원 공고', rules), true)
  assert.equal(isDisabledTitle('장애인만 지원 가능한 기간제 채용', rules), true)
})

test('우대·가점 문구만 있는 제목, 장애 표기가 없는 제목, 포함(여러 직종) 제목은 전용으로 보지 않는다', () => {
  assert.equal(isDisabledTitle('2026년 장애인 우대 채용 공고', rules), false)
  assert.equal(isDisabledTitle('2026년 제3차 직원 공개채용 공고', rules), false)
  assert.equal(isDisabledTitle('2026년 장애인 제한 채용(사무, 시설 포함)', rules), false)
  assert.equal(isCandidateTitle('2026년 장애인 우대 채용 공고', rules), false)
  assert.equal(isCandidateTitle('2026년 장애인 제한채용 공고', rules), true)
})

test('공고 객체: 제목 기준 전용이면 노출, 표시 정보(근무지·보수·인원)는 코드표로 채운다', () => {
  const row = { id: 'cleaneye-2026-A-1', empyear: '2026', ypEntId: 'A', entSeq: '1', org: '화성시인재육성재단', title: '화성시인재육성재단 장애인 제한채용 공고', start: '2026-12-01', end: '2026-12-09' }
  const job = buildCleaneyeJob(row, {
    detail: { 채용인원: '3명' },
    codes: { workPlace: '704011', yearincome: '706007' },
    names: { workPlace: { 704011: '경기도 화성시 봉담읍' }, yearincome: { 706007: '2200만원 이상' } },
  }, rules)
  assert.equal(job.disabledOnly, true)
  assert.equal(job.source, CLEANEYE_SOURCE)
  assert.equal(job.region, '경기도 화성시')
  assert.equal(job.hires, 3)
  assert.equal(job.pay, '2200만원 이상')
  assert.equal(job.url, 'https://job.cleaneye.go.kr/user/ypCareersData.do?empyear=2026&ypEntId=A&entSeq=1')
})

test('상세 없이도 목록 정보만으로 공고를 만든다(표시 항목만 빈 값)', () => {
  const row = { id: 'cleaneye-2026-A-9', empyear: '2026', ypEntId: 'A', entSeq: '9', org: '기관', title: '기관 장애인 제한 채용', start: '', end: '2026-12-09' }
  const job = buildCleaneyeJob(row, {}, rules)
  assert.equal(job.disabledOnly, true)
  assert.equal(job.region, '')
  assert.equal(job.hires, null)
})

test('합치기: 나라일터·공공데이터에 같은 공고가 있으면 이미 있는 쪽을 남기고, 같은 기관·마감이어도 제목이 다르면 둘 다 남긴다', () => {
  const today = '2026-12-02'
  const existing = [
    { id: 'gojobs-1', title: '[화성시인재육성재단] 장애인 제한 직원 채용 공고', org: '화성시인재육성재단', end: '2026-12-09', source: '나라일터', disabledOnly: true, url: 'https://x/copy/1' },
  ]
  const clean = [
    { id: 'cleaneye-a', title: '[화성시인재육성재단] 장애인 제한 직원 채용 공고', org: '화성시인재육성재단', end: '2026-12-09', source: CLEANEYE_SOURCE, disabledOnly: true, url: 'https://job.cleaneye.go.kr/a' },
    { id: 'cleaneye-b', title: '아산시시설관리공단 장애인 제한 (휴직대체-행정)', org: '아산시시설관리공단', end: '2026-12-14', source: CLEANEYE_SOURCE, disabledOnly: true, url: 'https://job.cleaneye.go.kr/b' },
    { id: 'cleaneye-c', title: '아산시시설관리공단 장애인 제한 (휴직대체-시설관리)', org: '아산시시설관리공단', end: '2026-12-14', source: CLEANEYE_SOURCE, disabledOnly: true, url: 'https://job.cleaneye.go.kr/c' },
    { id: 'cleaneye-d', title: '마감된 장애인 제한 공고', org: '기관', end: '2026-11-01', source: CLEANEYE_SOURCE, disabledOnly: true, url: 'https://job.cleaneye.go.kr/d' },
    { id: 'cleaneye-e', title: '일반 공고', org: '기관', end: '2026-12-20', source: CLEANEYE_SOURCE, disabledOnly: false, url: 'https://job.cleaneye.go.kr/e' },
  ]
  const r = mergeCleaneye(existing, clean, today)
  const ids = r.items.map((j) => j.id)
  assert.ok(ids.includes('gojobs-1'))
  assert.equal(ids.includes('cleaneye-a'), false, '나라일터와 같은 공고는 뺀다')
  assert.ok(ids.includes('cleaneye-b') && ids.includes('cleaneye-c'), '제목이 다르면 둘 다 남긴다')
  assert.equal(ids.includes('cleaneye-d'), false, '마감 지난 공고는 뺀다')
  assert.equal(ids.includes('cleaneye-e'), false, '전용이 아니면 뺀다')
  assert.equal(r.added, 2)
})

test('합치기: 이전 클린아이 분은 지우고 새 목록으로 바꾼다', () => {
  const existing = [{ id: 'cleaneye-old', title: '옛 공고', org: '기관', end: '2026-12-09', source: CLEANEYE_SOURCE, disabledOnly: true, url: 'u' }]
  const r = mergeCleaneye(existing, [], '2026-12-02')
  assert.equal(r.items.length, 0)
})

test('dedupeJobs 는 같은 공고가 나라일터와 클린아이에 있으면 API·먼저 있던 쪽을 하나로 남긴다', () => {
  const r = dedupeJobs([
    { id: 'a', title: '[한국소방산업기술원] 장애인 제한 채용 공고', org: '한국소방산업기술원', end: '2026-12-09', url: 'https://x/1' },
    { id: 'b', title: '한국소방산업기술원 장애인 제한 채용', org: '한국소방산업기술원', end: '2026-12-09', url: 'https://x/2', source: CLEANEYE_SOURCE },
  ])
  assert.equal(r.items.length, 1)
  assert.equal(r.items[0].id, 'a')
})

import {
  classifyTitle,
  parseAttachLinks,
  attachForm,
  detailTextForJudge,
  isMixedAttachCandidate,
  buildCleaneyeMixedJob,
} from './cleaneye-lib.mjs'
import { validateJobs } from './validate-lib.mjs'

test('제목 분류: 장애인 전용 표현·일자리 계약 유형은 전용, 슬래시·괄호 표기는 혼합 후보, 장애인 시설 직무는 제외', () => {
  const c = (t) => classifyTitle(t, rules)
  // 전용
  assert.equal(c('경기연구원 성과확산부 계약직 행정원 모집 (육아휴직대체/장애인 제한)'), 'disabled')
  assert.equal(c('2027년 경기도의료원 장애인일자리(일반형 전일제) 사업 참여자 모집공고'), 'disabled')
  assert.equal(c('경기테크노파크 장애인 청년인턴(체험형) 채용 공고'), 'disabled')
  assert.equal(c('구미전자정보기술원 장애인 계약직 직원채용공고'), 'disabled')
  // 혼합 후보(판정 대기열)
  assert.equal(c('화성시인재육성재단 2026년 제12차 직원 공개채용(도서관실무/장애인)'), 'mixed')
  assert.equal(c('화성시인재육성재단 2026년 제12차 직원 공개채용(행정실무사/장애인)'), 'mixed')
  assert.equal(c('(재)부산문화회관 2026년 제8차 직원(기간제:비정규직,단기목적성,장애인) 채용 공고'), 'mixed')
  assert.equal(c('2027년 제1회 송도공원사업단 기간제근로자(일반, 장애) 채용 공고'), 'mixed')
  assert.equal(c('대구도시개발공사 장애인 배드민턴 선수 채용공고'), 'disabled') // 12-02 대표님: 선수 공고도 노출(기관별로 각각)
  // 제외
  assert.equal(c('(재)진주시복지재단 수탁운영시설 진주시장애인종합복지관 사회복지사(정규직) 채용 공고'), 'skip')
  assert.equal(c('양산시장애인복지관 사회복지사(기간제근로자) 채용 공고'), 'skip')
  assert.equal(c('양산시장애인주간이용시설 기간제근로자(3급,4급) 공개경쟁 채용 공고'), 'skip')
  assert.equal(c('대구광역시행복진흥사회서비스원 2027년 장애인체육선수 채용 공고'), 'disabled') // 12-02 대표님: 장애인 선수 채용 공고도 노출
  // 우대·장애 표기 없음
  assert.equal(c('2026년 장애인 우대 채용 공고'), 'skip')
  assert.equal(c('2026년 제3차 직원 공개채용 공고'), 'none')
})

test('첨부 파싱: 파일명에 괄호·쉼표가 있어도 깨지지 않고, 공고문 PDF 를 우선 정렬하며 이미지는 뺀다', () => {
  const html = `
    <a href="javascript:fn_FileDown('a.png','포스터.png','ypMng|jobplus|2026|','채용정보');">이미지</a>
    <a href="javascript:fn_FileDown('b.hwp','직무설명자료.hwp','ypMng|jobplus|2026|','채용정보');">직무</a>
    <a href="javascript:fn_FileDown('c.pdf','(공고, 제1호) 시행계획.pdf','ypMng|jobplus|2026|','채용정보');">공고</a>
  `
  const atts = parseAttachLinks(html)
  assert.deepEqual(atts.map((a) => a.uploadFilename), ['c.pdf', 'b.hwp'])
  assert.equal(atts[0].originalFilename, '(공고, 제1호) 시행계획.pdf')
  const f = attachForm(atts[0])
  assert.equal(f.get('UPLOAD_FILENAME'), 'c.pdf')
  assert.equal(f.get('ORIGINAL_FILENAME'), '(공고, 제1호) 시행계획.pdf')
  assert.equal(f.get('FILE_PATH'), 'ypMng|jobplus|2026|')
})

test('상세 본문 판정용 글은 우대·결격을 빼고 남기며, 혼합 첨부 후보 선별은 중복·전용·제외 제목을 거른다', () => {
  const txt = detailTextForJudge({ 모집분야: '사무보조(장애인 제한경쟁)', 우대사항: '장애인 우대', 결격사유: '장애 결격' })
  assert.match(txt, /모집분야/)
  assert.equal(/우대|결격/.test(txt), false)

  const today = '2026-12-09'
  const existing = [{ id: 'alio-1', org: '기관A', title: '2026년 일반직 채용 공고', end: '2026-12-15', source: '공공데이터' }]
  const dup = { id: 'cleaneye-1', empyear: '2026', ypEntId: 'X', entSeq: '1', org: '기관A', title: '2026년 일반직 채용 공고', end: '2026-12-15' }
  const hw = { id: 'cleaneye-2', empyear: '2026', ypEntId: '2008000009', entSeq: '000073', org: '화성도시공사', title: '2026년도 제3회 업무직 직원 공개채용 시행계획 공고', end: '2026-12-14' }
  const notice = { id: 'cleaneye-3', empyear: '2026', ypEntId: 'X', entSeq: '3', org: '기관B', title: '최종합격자 발표', end: '2026-12-14' }
  assert.equal(isMixedAttachCandidate(dup, existing, rules, today), false)
  assert.equal(isMixedAttachCandidate(notice, existing, rules, today), false)
  assert.equal(isMixedAttachCandidate(hw, existing, rules, today), true)
})

test('첨부로 확정된 클린아이 mixed 공고는 validateJobs 검수를 통과한다', () => {
  const row = { id: 'cleaneye-2026-2008000009-000073', empyear: '2026', ypEntId: '2008000009', entSeq: '000073', org: '화성도시공사', title: '2026년도 제3회 업무직 직원 공개채용 시행계획 공고', start: '2026-12-04', end: '2026-12-14' }
  const job = buildCleaneyeMixedJob(row, {}, { state: 'yes', evidence: '- 장애인에 한하여 응시 가능하며, 장애인증명서를 반드시 제출하여야 함', source: '첨부: 공고.pdf' }, rules)
  assert.equal(job.disabledOnly, true)
  assert.equal(job.mixed, true)
  const v = validateJobs([job], { today: '2026-12-09', rules })
  assert.deepEqual(v.errors, [])
  assert.equal(v.items.length, 1)
})
