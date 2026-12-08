import test from 'node:test'
import assert from 'node:assert/strict'
import { targetUrlsForJob, evaluateResponse, sourceOfJob, formatSummary } from './check-job-links-lib.mjs'

const sampleJob = {
  id: '307910',
  org: '한국행정연구원',
  title: '2026년 제4차 청년인턴(장애인 제한경쟁) 채용 공고',
  url: 'https://job.alio.go.kr/recruitview.do?idx=307910',
}

test('잡알리오 공고는 PC/모바일 각각 다른 보정 URL 을 점검 대상으로 만든다', () => {
  const t = targetUrlsForJob(sampleJob)
  assert.equal(t.isAlio, true)
  assert.equal(t.pc, 'https://job.alio.go.kr/recruitview.do?idx=307910')
  assert.equal(t.mobile, 'https://job.alio.go.kr/mobile2021/recruit/recruitView.do?idx=307910')
})

test('모바일 접속 시 mobileCheck JS 홈 튕김이 남아 있으면 MOBILE_JS_REDIRECT 실패로 잡는다', () => {
  const html = `<html><head><script>
    function mobileCheck() {
      if (navigator.userAgent.match(/iPhone/i)) { window.location.href="/mobile2021/home.do"; }
    }
  </script></head><body>한국행정연구원 청년인턴 채용 공고 본문 텍스트가 충분히 길게 들어있습니다.</body></html>`
  const r = evaluateResponse({
    mode: 'mobile',
    requestedUrl: sampleJob.url,
    finalUrl: sampleJob.url,
    status: 200,
    html,
    job: sampleJob,
  })
  assert.equal(r.level, 'fail')
  assert.equal(r.code, 'MOBILE_JS_REDIRECT')
})

test('잡알리오 모바일 상세 페이지에 기관명과 본문이 있으면 정상 통과한다', () => {
  const html = `<html><body><h1>채용정보 상세 보기</h1><p>한국행정연구원 2026년 제4차 청년인턴(장애인 제한경쟁) 채용 공고 응시자격 및 전형절차</p></body></html>`
  const r = evaluateResponse({
    mode: 'mobile',
    requestedUrl: 'https://job.alio.go.kr/mobile2021/recruit/recruitView.do?idx=307910',
    finalUrl: 'https://job.alio.go.kr/mobile2021/recruit/recruitView.do?idx=307910',
    status: 200,
    html,
    job: sampleJob,
  })
  assert.equal(r.level, 'ok')
})

test('상세 URL 이 메인으로 HTTP 리다이렉트되면 REDIRECT_TO_HOME 실패로 잡는다', () => {
  const r = evaluateResponse({
    mode: 'mobile',
    requestedUrl: 'https://job.alio.go.kr/recruitview.do?idx=307910',
    finalUrl: 'https://job.alio.go.kr/mobile2021/home.do',
    status: 200,
    html: '<html><body>메인 화면</body></html>',
    job: sampleJob,
  })
  assert.equal(r.level, 'fail')
  assert.equal(r.code, 'REDIRECT_TO_HOME')
})

test('HTTP 404 와 삭제된 공고 페이지를 실패로 잡는다', () => {
  const r404 = evaluateResponse({
    mode: 'pc',
    requestedUrl: 'https://example.go.kr/jobs/1',
    finalUrl: 'https://example.go.kr/jobs/1',
    status: 404,
    html: '',
    job: { org: '테스트기관', title: '채용공고' },
  })
  assert.equal(r404.level, 'fail')
  assert.equal(r404.code, 'HTTP_404')

  const rDead = evaluateResponse({
    mode: 'pc',
    requestedUrl: 'https://example.go.kr/jobs/1',
    finalUrl: 'https://example.go.kr/jobs/1',
    status: 200,
    html: '<html><body><p>삭제된 공고입니다. 목록으로 돌아가세요.</p></body></html>',
    job: { org: '한국행정연구원', title: '청년인턴 채용' },
  })
  assert.equal(rDead.level, 'fail')
  assert.equal(rDead.code, 'DEAD_PAGE')
})

test('출처 분류와 요약 집계가 정상 동작한다', () => {
  assert.equal(sourceOfJob(sampleJob), '잡알리오')
  assert.equal(sourceOfJob({ url: 'https://modupum.kr/gojobs/401506/' }), '나라일터(사본)')
  const sum = formatSummary([
    { source: '잡알리오', pc: { level: 'ok' }, mobile: { level: 'ok' } },
    { source: '기관직접', pc: { level: 'ok' }, mobile: { level: 'fail' } },
  ])
  assert.equal(sum.total, 2)
  assert.equal(sum.ok, 1)
  assert.equal(sum.fail, 1)
})

test('클라우드 모드에서는 기관직접 해외 IP 타임아웃만 경고(warn)로 분리하고 한국 PC·실제 오류는 실패 유지한다', () => {
  const directJob = { org: '대한무역투자진흥공사', title: '채용공고', url: 'https://kotra.applyin.co.kr/jobs/22547' }
  const cloudTimeout = evaluateResponse({
    mode: 'pc',
    requestedUrl: directJob.url,
    finalUrl: directJob.url,
    status: 0,
    html: '',
    error: 'UND_ERR_CONNECT_TIMEOUT',
    job: directJob,
    cloudMode: true,
  })
  assert.equal(cloudTimeout.level, 'warn')
  assert.equal(cloudTimeout.code, 'CLOUD_GEO_TIMEOUT')

  const pcTimeout = evaluateResponse({
    mode: 'pc',
    requestedUrl: directJob.url,
    finalUrl: directJob.url,
    status: 0,
    html: '',
    error: 'UND_ERR_CONNECT_TIMEOUT',
    job: directJob,
    cloudMode: false,
  })
  assert.equal(pcTimeout.level, 'fail')
  assert.equal(pcTimeout.code, 'NETWORK_ERROR')

  const cloud404 = evaluateResponse({
    mode: 'mobile',
    requestedUrl: directJob.url,
    finalUrl: directJob.url,
    status: 404,
    html: '',
    job: directJob,
    cloudMode: true,
  })
  assert.equal(cloud404.level, 'fail')
  assert.equal(cloud404.code, 'HTTP_404')
})
