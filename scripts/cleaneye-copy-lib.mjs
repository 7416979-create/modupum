// 클린아이 공고 '아카이브 사본'(public/cleaneye-copy/<id>/index.html). 나라일터 사본(gojobs-copy-lib.mjs)과 같은 구조다.
// 상세 화면에서 공고 본문 글과 첨부 파일 이름만 보관한다(첨부 파일 본체는 받지 않는다). 마감일이 지나면 폴더째 지운다.
// 사본 주소는 공고의 url 로 쓰고, 클린아이 원문 주소는 originalUrl 에 남긴다.

import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { bodyToText, esc, expiredSns } from './gojobs-copy-lib.mjs'

export const SITE = 'https://modupum.kr'
export const COPY_DIR = 'cleaneye-copy'
export const copyUrl = (id) => `${SITE}/${COPY_DIR}/${id}/`

// 상세 HTML 에서 본문 구간만 글로 바꾼다: 첫 번째 항목 제목(h4)부터 첨부파일 구간 전까지.
export const bodyOf = (html) => {
  const s = String(html ?? '')
  const start = s.indexOf('<h4>')
  if (start < 0) return ''
  const end = s.indexOf('<h4>첨부파일', start)
  return bodyToText(s.slice(start, end > 0 ? end : undefined))
}

// 첨부 파일 이름 목록(fn_FileDown 의 두 번째 인자). 본체는 저장하지 않는다.
export const attachNamesOf = (html) =>
  [...String(html ?? '').matchAll(/fn_FileDown\('[^']*'\s*,\s*'((?:[^'\\]|\\.)*)'/g)].map((m) => m[1].replace(/\\'/g, "'"))

// 사본 한 장(HTML). job: jobs.json 의 공고, html: 상세 원문, collectedAt: 밀리초.
export const copyPageHtml = ({ job, html, collectedAt }) => {
  const body = bodyOf(html)
  const names = attachNamesOf(html)
  const when = new Date(collectedAt + 9 * 3600 * 1000).toISOString().slice(0, 16).replace('T', ' ')
  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>${esc(job.title)} (클린아이 공고 사본) - 모두품</title>
</head>
<body>
<main>
<p>이 페이지는 클린아이(job.cleaneye.go.kr) 공고의 사본입니다. 최종 확인은 원문에서 해 주세요.</p>
<p>출처: 클린아이 공공기관 채용정보 · 수집 시각 ${esc(when)}(한국시간) · 접수 마감 ${esc(job.end)}</p>
<p>원문: <a href="${esc(job.originalUrl || '')}" rel="noopener noreferrer">클린아이 원문 열기</a></p>
<h1>${esc(job.title)}</h1>
<p>기관: ${esc(job.org)}</p>
<h2>공고 내용</h2>
<pre style="white-space:pre-wrap">${esc(body || '본문을 옮기지 못했습니다. 원문에서 확인해 주세요.')}</pre>
${names.length ? `<h2>첨부 파일 이름</h2><ul>${names.map((n) => `<li>${esc(n)}</li>`).join('')}</ul><p>첨부 파일은 사본에 담지 않았습니다. 원문에서 받아 주세요.</p>` : ''}
</main>
</body>
</html>
`
}

const manifestPath = (root) => new URL('manifest.json', root)
export const readCopyManifest = async (root) => JSON.parse(await readFile(manifestPath(root), 'utf8').catch(() => '{}'))

// 사본 한 장을 쓰고 manifest 에 마감일을 적는다. 쓰기 실패는 호출한 쪽이 원문 주소로 되돌린다.
export const writeCopy = async (root, job, html, now = Date.now()) => {
  if (!job?.id || !job.end || !/^\d{4}-\d{2}-\d{2}$/.test(job.end)) throw new Error('사본을 만들 수 없는 공고(id·마감일 없음)')
  const dir = new URL(`${job.id}/`, root)
  await mkdir(dir, { recursive: true })
  await writeFile(new URL('index.html', dir), copyPageHtml({ job, html, collectedAt: now }))
  const m = await readCopyManifest(root)
  m.items = { ...(m.items ?? {}), [job.id]: { end: job.end } }
  await writeFile(manifestPath(root), `${JSON.stringify(m, null, 2)}\n`)
}

// 마감 지난 사본과 manifest 에 없는 폴더를 지운다(나라일터 expiredSns 규칙 재사용). 지운 id 목록을 돌려준다.
export const cleanupCopies = async (root, today) => {
  const m = await readCopyManifest(root)
  const items = m.items ?? {}
  const removed = []
  for (const id of expiredSns({ items }, today)) {
    await rm(new URL(`${id}/`, root), { recursive: true, force: true })
    delete items[id]
    removed.push(id)
  }
  if (existsSync(fileURLToPath(root))) {
    for (const d of await readdir(root, { withFileTypes: true })) {
      if (d.isDirectory() && !items[d.name]) {
        await rm(new URL(`${d.name}/`, root), { recursive: true, force: true })
        removed.push(d.name)
      }
    }
    if (removed.length) await writeFile(manifestPath(root), `${JSON.stringify({ ...m, items }, null, 2)}\n`)
  }
  return removed
}
