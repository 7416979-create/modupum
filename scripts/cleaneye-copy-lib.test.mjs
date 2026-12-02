import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, mkdir, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { bodyOf, attachNamesOf, copyPageHtml, copyUrl, writeCopy, cleanupCopies } from './cleaneye-copy-lib.mjs'

const html = `<div><h4>모집분야 및 인원</h4><dl><dt>채용인원</dt><dd>3명</dd></dl>
<h4>응시자격</h4><p>장애인 제한경쟁 (장애인증명서 제출)</p>
<h4>첨부파일 다운로드</h4><a href="javascript:fn_FileDown('a.hwpx','2026년 공고문.hwpx','ypMng|','채용정보');">x</a></div>
<script>var workPlace = '704009';</script>`

const job = { id: 'cleaneye-2026-B1-2', title: '장애인 제한 채용 공고', org: '기관', end: '2026-12-11', originalUrl: 'https://job.cleaneye.go.kr/user/ypCareersData.do?empyear=2026&ypEntId=B1&entSeq=2' }

test('본문은 모집분야부터 첨부파일 전까지 글로 바꾸고 스크립트는 뺀다', () => {
  const b = bodyOf(html)
  assert.ok(b.includes('장애인 제한경쟁'))
  assert.ok(b.includes('3명'))
  assert.equal(b.includes('workPlace'), false)
  assert.equal(b.includes('2026년 공고문'), false)
})

test('첨부는 이름만 뽑는다', () => {
  assert.deepEqual(attachNamesOf(html), ['2026년 공고문.hwpx'])
})

test('사본 페이지는 원문 링크와 출처를 담고 스크립트가 없다', () => {
  const page = copyPageHtml({ job, html, collectedAt: Date.UTC(2026, 11, 2, 1, 0) })
  assert.ok(page.includes('클린아이 원문 열기'))
  assert.ok(page.includes(job.originalUrl.replace(/&/g, '&amp;')))
  assert.ok(page.includes('job.cleaneye.go.kr'))
  assert.equal(page.includes('<script'), false)
  assert.equal(copyUrl(job.id), 'https://modupum.kr/cleaneye-copy/cleaneye-2026-B1-2/')
})

test('사본 저장 후 마감 지난 것만 지우고 manifest 를 맞춘다', async () => {
  const root = pathToFileURL(join(await mkdtemp(join(tmpdir(), 'cc-copy-')), 'cleaneye-copy') + '/')
  await writeCopy(root, job, html, Date.UTC(2026, 11, 2))
  await writeCopy(root, { ...job, id: 'cleaneye-old-1', end: '2026-11-01' }, html, Date.UTC(2026, 10, 1))
  await mkdir(new URL('orphan-dir/', root), { recursive: true })
  const removed = await cleanupCopies(root, '2026-12-02')
  assert.ok(removed.includes('cleaneye-old-1'))
  assert.ok(removed.includes('orphan-dir'))
  assert.ok(existsSync(new URL(`${job.id}/index.html`, root)))
  assert.equal(existsSync(new URL('cleaneye-old-1/', root)), false)
  const m = JSON.parse(await readFile(new URL('manifest.json', root), 'utf8'))
  assert.deepEqual(Object.keys(m.items), [job.id])
})

test('끝 날짜가 없는 공고는 사본을 만들지 않는다', async () => {
  const root = pathToFileURL(join(await mkdtemp(join(tmpdir(), 'cc-copy-')), 'x') + '/')
  await assert.rejects(() => writeCopy(root, { ...job, end: '' }, html))
  void writeFile
})
