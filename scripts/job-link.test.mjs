import test from 'node:test'
import assert from 'node:assert/strict'
import { jobHash, jobShareUrl, jobIdFromHash, parseRoute, pageOfId, isAlioMobileUa, alioIdxFromUrl, alioUrls, resolveJobUrl } from '../src/jobLink.js'

const ROUTES = ['home', 'welfare', 'jobs', 'apply', 'calendar', 'news', 'about', 'rare']

test('공고 id 가 주소와 서로 오간다', () => {
  for (const id of ['306244', 'gojobs-307214', 'kead-12', 'manual-krict-1', 307214]) {
    assert.equal(jobIdFromHash(jobHash(id)), String(id))
  }
  assert.equal(jobHash('gojobs-307214'), '#/jobs/gojobs-307214')
})

test('특수 문자는 인코딩했다가 되돌린다', () => {
  assert.equal(jobIdFromHash(jobHash('a b/c')), 'a b/c')
  assert.equal(jobIdFromHash('#/jobs/%E0%A4%A'), '')
})

test('공유 주소는 사이트 주소 뒤에 해시를 붙인다', () => {
  assert.equal(jobShareUrl('https://modupum.kr', '/', 'kead-1'), 'https://modupum.kr/#/jobs/kead-1')
  assert.equal(jobShareUrl('https://modupum.kr', '', 'kead-1'), 'https://modupum.kr/#/jobs/kead-1')
})

test('일자리 목록 주소와 다른 주소는 공고 id 가 없다', () => {
  assert.equal(jobIdFromHash('#/jobs'), '')
  assert.equal(jobIdFromHash('#/jobs/'), '')
  assert.equal(jobIdFromHash('#/calendar'), '')
  assert.equal(jobIdFromHash(''), '')
})

test('경로를 나눈다', () => {
  assert.deepEqual(parseRoute('#/jobs/gojobs-1', ROUTES), { tab: 'jobs', jobId: 'gojobs-1' })
  assert.deepEqual(parseRoute('#/jobs', ROUTES), { tab: 'jobs', jobId: '' })
  assert.deepEqual(parseRoute('#/calendar', ROUTES), { tab: 'calendar', jobId: '' })
  assert.deepEqual(parseRoute('#/rare', ROUTES), { tab: 'rare', jobId: '' })
  assert.deepEqual(parseRoute('#/nothing', ROUTES), { tab: 'home', jobId: '' })
  assert.deepEqual(parseRoute('', ROUTES), { tab: 'home', jobId: '' })
})

test('공고가 몇 쪽에 있는지 센다', () => {
  const items = Array.from({ length: 25 }, (_, n) => ({ id: `x-${n}` }))
  assert.equal(pageOfId(items, 'x-0', 10), 1)
  assert.equal(pageOfId(items, 'x-9', 10), 1)
  assert.equal(pageOfId(items, 'x-10', 10), 2)
  assert.equal(pageOfId(items, 'x-24', 10), 3)
  assert.equal(pageOfId(items, 'nope', 10), 0)
})

test('잡알리오 주소에서 공고 번호를 뽑고 PC·모바일 쌍을 만든다', () => {
  assert.equal(alioIdxFromUrl('https://job.alio.go.kr/recruitview.do?idx=307910'), '307910')
  assert.equal(alioIdxFromUrl('https://job.alio.go.kr/mobile2021/recruit/recruitView.do?idx=307910'), '307910')
  assert.equal(alioIdxFromUrl('https://modupum.kr/gojobs/123/'), '')
  assert.deepEqual(alioUrls('https://job.alio.go.kr/recruitview.do?idx=307910'), {
    idx: '307910',
    pc: 'https://job.alio.go.kr/recruitview.do?idx=307910',
    mobile: 'https://job.alio.go.kr/mobile2021/recruit/recruitView.do?idx=307910',
  })
  assert.equal(alioUrls('https://job.cleaneye.go.kr/test'), null)
})

test('잡알리오 원문 주소는 스마트폰 UA 면 모바일 상세로, PC 면 PC 상세로 보정한다', () => {
  const pcUrl = 'https://job.alio.go.kr/recruitview.do?idx=307910'
  const mobUrl = 'https://job.alio.go.kr/mobile2021/recruit/recruitView.do?idx=307910'
  const iosUa = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148'
  const andUa = 'Mozilla/5.0 (Linux; Android 14; SM-S918N) AppleWebKit/537.36 Chrome/120.0.0.0 Mobile Safari/537.36'
  const pcUa = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36'
  assert.equal(isAlioMobileUa(iosUa), true)
  assert.equal(isAlioMobileUa(andUa), true)
  assert.equal(isAlioMobileUa(pcUa), false)
  assert.equal(resolveJobUrl(pcUrl, iosUa), mobUrl)
  assert.equal(resolveJobUrl(pcUrl, andUa), mobUrl)
  assert.equal(resolveJobUrl(pcUrl, pcUa), pcUrl)
  assert.equal(resolveJobUrl('https://modupum.kr/gojobs/123/', andUa), 'https://modupum.kr/gojobs/123/')
})
