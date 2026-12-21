// 클라우드(Actions) 단계: 요약이 빈 공고를 scripts/pending.json 에 올린다. PC 작업(autosum-run)이 이 목록을 처리한다.
// 수집 중 사라진 요약이 있으면 직전 커밋에서 되살린다(그때만 jobs.json 을 고친다).
import { readFile, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { buildPending, restoreLost } from './autosum-lib.mjs'

const today = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10)
const jobsUrl = new URL('../public/data/jobs.json', import.meta.url)
const outUrl = new URL('./pending.json', import.meta.url)
try {
  const jobs = JSON.parse(await readFile(jobsUrl, 'utf8'))
  try {
    const before = JSON.parse(execFileSync('git', ['show', 'HEAD:public/data/jobs.json'], { cwd: fileURLToPath(new URL('..', import.meta.url)), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }))
    const r = restoreLost(jobs.items, before.items)
    if (r.restored.length) {
      jobs.items = r.items
      await writeFile(jobsUrl, `${JSON.stringify(jobs, null, 2)}\n`)
      console.log(`::warning title=사라진 요약 되살림::${r.restored.length}건: ${r.restored.join(', ')} (수집 단계가 요약을 빠뜨림, 원인 확인 필요)`)
    }
  } catch (e) {
    console.log(`::warning title=요약 보존 검사 실패::${String(e.message).split('\n')[0].slice(0, 120)}`)
  }
  const prev = JSON.parse(await readFile(outUrl, 'utf8').catch(() => '[]'))
  const list = buildPending(jobs.items, today, prev)
  await writeFile(outUrl, `${JSON.stringify(list, null, 2)}\n`)
  console.log(`요약 대기 ${list.length}건${list.length ? `: ${list.map((p) => p.id).join(', ')}` : ''}`)
} catch (e) {
  console.error(`대기 목록 기록 실패(무시): ${e.message}`) // 기존 pending.json 유지
}
