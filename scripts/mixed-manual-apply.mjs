// 수동 확정 공고(scripts/mixed-manual.json)를 public/data/jobs.json 에 넣는다. 수집 단계 뒤에 실행한다(공공데이터 호출과 무관하게 동작).
// 실패하면 기존 jobs.json 을 그대로 둔다.
import { readFile, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { applyManual } from './mixed-lib.mjs'
import { carryVerified } from './autosum-lib.mjs'

const today = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10)
const jobsUrl = new URL('../public/data/jobs.json', import.meta.url)
// 앞 단계(collect.mjs)가 목록을 새로 만들며 수동 공고를 빼므로, 직전 커밋의 요약을 이어받지 않으면 수집 때마다 요약이 지워져 제미나이 한도를 낭비한다(12-21).
const prevItems = () => {
  try {
    const raw = execFileSync('git', ['show', 'HEAD:public/data/jobs.json'], { cwd: fileURLToPath(new URL('..', import.meta.url)), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    return JSON.parse(raw).items || []
  } catch (e) {
    console.error(`직전 요약 읽기 실패(요약 없이 넣음): ${String(e.message).slice(0, 100)}`)
    return []
  }
}
try {
  const prev = new Map(prevItems().map((j) => [j.id, j]))
  const manual = JSON.parse(await readFile(new URL('./mixed-manual.json', import.meta.url), 'utf8')).items
  const data = JSON.parse(await readFile(jobsUrl, 'utf8'))
  const r = applyManual(Array.isArray(data.items) ? data.items : [], (Array.isArray(manual) ? manual : []).map((j) => carryVerified(j, prev.get(j.id))), today)
  if (r.added > 0) await writeFile(jobsUrl, `${JSON.stringify({ ...data, items: r.items }, null, 2)}
`)
  console.log(`수동 확정 공고: 새로 추가 ${r.added}건`)
} catch (e) {
  console.error(`수동 확정 공고 적용 실패(기존 jobs.json 유지): ${e.message}`)
}
