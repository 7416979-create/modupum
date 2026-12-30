import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

const dir = mkdtempSync(path.join(tmpdir(), 'mixed-test-'))
process.env.MIXED_CACHE_FILE = path.join(dir, 'cache.json')
const { collectMixed, judgeAttachFiles } = await import('./mixed-run.mjs')

const row = (sn, o = {}) => ({ recrutPblntSn: sn, instNm: '기관', recrutPbancTtl: `2026년 ${sn} 계약직 채용 공고`, pbancBgngYmd: '20261104', pbancEndYmd: '20261119', srcUrl: 'https://example.org/x', ...o })

test('상세의 모집단계에 장애인 제한경쟁이 있으면 게시하고, 판정은 저장해 다시 받지 않는다', async () => {
  let calls = 0
  const getDetail = async (sn) => {
    calls += 1
    return sn === '1' ? { steps: [{ recrutPbancTtl: '일반계약직(장애인 제한경쟁) 행정직' }], files: [] } : { steps: [], files: [] }
  }
  const quiet = () => {}
  const r1 = await collectMixed([row(1), row(2)], { today: '2026-11-05', getDetail, log: quiet })
  assert.deepEqual(r1.jobs.map((j) => j.id), ['1'])
  assert.equal(r1.jobs[0].mixed, true)
  assert.match(r1.jobs[0].mixedEvidence, /장애인 제한경쟁/)
  assert.equal(calls, 2)
  // 두 번째 실행: 1번은 게시 유지(상세 호출 없음), 2번은 첨부 없음 → 글자 없음으로 저장돼 다시 시도 가능 횟수만큼만 호출
  const r2 = await collectMixed([row(1), row(2)], { today: '2026-11-05', getDetail, log: quiet })
  assert.deepEqual(r2.jobs.map((j) => j.id), ['1'])
  assert.equal(calls, 3)
  const saved = JSON.parse(readFileSync(process.env.MIXED_CACHE_FILE, 'utf8')).items
  assert.equal(saved['1'].state, 'yes')
  assert.equal(saved['2'].state, 'noText')
  assert.equal(saved['2'].tries, 2)
})

test('실행당 확인 건수 상한과, 상세 조회 연속 실패 시 새 확인 중단(이미 판정한 공고는 유지)', async () => {
  const quiet = () => {}
  const okDetail = async () => ({ steps: [{ recrutPbancTtl: '행정(장애인 제한경쟁)' }], files: [] })
  const first = await collectMixed([row(10)], { today: '2026-11-05', getDetail: okDetail, log: quiet })
  assert.equal(first.jobs.length, 1)
  let calls = 0
  const failing = async () => { calls += 1; throw new Error('HTTP 429') }
  const rows = [row(10), row(11), row(12), row(13), row(14), row(15)]
  const r = await collectMixed(rows, { today: '2026-11-05', getDetail: failing, log: quiet })
  assert.deepEqual(r.jobs.map((j) => j.id), ['10'])
  assert.equal(calls, 3)
  assert.equal(r.stats.미확인대기, 5)
})

test('마감 지난 공고와 우대 제목은 후보에서 빠져 상세를 부르지 않는다', async () => {
  let calls = 0
  const getDetail = async () => { calls += 1; return { steps: [], files: [] } }
  await collectMixed([row(20, { pbancEndYmd: '20260101' }), row(21, { recrutPbancTtl: '채용 장애인 우대' })], { today: '2026-11-05', getDetail, log: () => {} })
  assert.equal(calls, 0)
})

test('judgeAttachFiles: HTTP 429(halt) 시 다음 첨부를 부르지 않고 halt 를 돌려준다', async () => {
  let calls = 0
  const v = await judgeAttachFiles([{ id: 1 }, { id: 2 }], async () => {
    calls += 1
    return { error: 'HTTP 429', halt: true }
  }, { sleepMs: 0 })
  assert.equal(v.state, 'halt')
  assert.equal(calls, 1)
})

test('의심 후보(suspect)는 하이드로젠 게이트 전달용 후보에 포함되고, 구버전(ruleVer=1) 장애 언급 탈락 캐시는 자동 재검증된다', async () => {
  const { writeFileSync } = await import('node:fs')
  writeFileSync(
    process.env.MIXED_CACHE_FILE,
    JSON.stringify({
      updatedAt: '2026-11-04',
      items: {
        '30': { state: 'no', end: '2026-11-19', tries: 0, checkedAt: '2026-11-04' },
        '31': { state: 'no', end: '2026-11-19', tries: 0, checkedAt: '2026-11-04' },
      },
    }),
  )
  let detailCalls = []
  const getDetail = async (sn) => {
    detailCalls.push(sn)
    return {
      steps: [{ recrutPbancTtl: '일반행정(장애인) 기간제 1명' }],
      files: [],
    }
  }
  const r = await collectMixed(
    [
      row(30, { prefCn: '장애, 지역인재' }), // 장애 언급이 있던 구버전 no 캐시 -> 재검증 대상
      row(31), // 장애 언급이 전혀 없던 구버전 no 캐시 -> 재호출 생략
    ],
    { today: '2026-11-05', getDetail, log: () => {} },
  )
  assert.deepEqual(detailCalls, ['30'])
  assert.deepEqual(r.jobs.map((j) => j.id), ['30'])
  assert.equal(r.jobs[0].suspect, true)
  assert.equal(r.stats.의심후보, 1)
})

test('첨부 판독 실패(noText) 구제: 외부 URL 폴백 및 스캔본/비정형 첨부의 하이드로젠 시각 검수 승격(noTextReview)', async () => {
  const { writeFileSync } = await import('node:fs')
  const { fallbackExternalUrl } = await import('./mixed-run.mjs')

  // 1) 외부 공고 상세 페이지 폴백 판정
  const extHit = await fallbackExternalUrl('https://agency.go.kr/recruit/view?id=77', async () => ({
    ok: true,
    headers: { get: () => 'text/html; charset=utf-8' },
    text: async () => `<html><body>${'<p>채용 공고 상세 안내입니다.</p>'.repeat(10)}<p>모집분야: 행정지원(장애인 제한경쟁) 1명</p></body></html>`,
  }))
  assert.equal(extHit?.state, 'yes')
  assert.equal(extHit?.source, '기관 공고 페이지')

  // 2) MAX_TRIES 까지 글자 추출에 실패한 첨부(스캔 이미지 PDF 등)는 조용히 누락시키지 않고 suspect + noTextReview 로 승격
  writeFileSync(
    process.env.MIXED_CACHE_FILE,
    JSON.stringify({
      updatedAt: '2026-11-04',
      items: {
        '40': { state: 'noText', why: '글자를 못 읽음(scan.pdf)', end: '2026-11-19', tries: 2, checkedAt: '2026-11-04' },
      },
    }),
  )
  const getDetail = async () => ({
    srcUrl: 'https://agency.go.kr/', // 첫 화면 주소라 외부 폴백 없음 -> 첨부 스캔본도 빈 텍스트
    steps: [],
    files: [],
  })
  const r = await collectMixed([row(40, { prefCn: '장애인' })], { today: '2026-11-05', getDetail, log: () => {} })
  assert.deepEqual(r.jobs.map((j) => j.id), ['40'])
  assert.equal(r.jobs[0].suspect, true)
  assert.equal(r.jobs[0].noTextReview, true)
  assert.match(r.jobs[0].mixedEvidence, /첨부 판독 필요/)
})

test('DOCX 첨부 및 ZIP 내부 문서 압축 해제 추출이 정상 동작한다', async () => {
  const { bufferToText } = await import('./mixed-run.mjs')
  const { execFileSync } = await import('node:child_process')
  const { findPython } = await import('./autosum-extract.mjs')
  const workDir = mkdtempSync(path.join(tmpdir(), 'docx-zip-test-'))
  const pyMake = [
    'import zipfile, sys, pathlib',
    'd = pathlib.Path(sys.argv[1])',
    'docx = d / "sample.docx"',
    'with zipfile.ZipFile(docx, "w") as z:',
    '  z.writestr("[Content_Types].xml", "<Types/>")',
    '  z.writestr("word/document.xml", "<w:document xmlns:w=\\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\\"><w:body><w:p><w:r><w:t>장애인 제한경쟁 사무행정 2명 모집</w:t></w:r></w:p></w:body></w:document>")',
    'zp = d / "bundle.zip"',
    'with zipfile.ZipFile(zp, "w") as z:',
    '  z.write(docx, "공고문.docx")',
  ].join('\n')
  execFileSync(findPython(), ['-I', '-c', pyMake, workDir])
  const zipBuf = readFileSync(path.join(workDir, 'bundle.zip'))
  const out = await bufferToText(zipBuf, 'bundle.zip', workDir, 1)
  assert.match(out.text, /장애인 제한경쟁 사무행정 2명 모집/)
})
