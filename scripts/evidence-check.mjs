// 근거가 없어 걸린 공고의 원문(본문·첨부)을 다시 읽어 근거 문장을 찾는다. AI 를 쓰지 않는다.
// 사용: node scripts/evidence-check.mjs [--apply] [--jobs 파일]   (--apply: 찾은 문장을 scripts/evidence.json 에 적음)
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { HOME, extractJob } from './autosum-extract.mjs'
import { evidenceFor, textEvidence } from './evidence-lib.mjs'

const args = process.argv.slice(2)
const readJson = async (f, d) => { try { return JSON.parse(await readFile(f, 'utf8')) } catch { return d } }
const ledgerUrl = new URL('./evidence.json', import.meta.url)
const ledger = await readJson(ledgerUrl, { items: {} })
const jobsArg = args.includes('--jobs') ? args[args.indexOf('--jobs') + 1] : new URL('../public/data/jobs.json', import.meta.url)
const jobs = (await readJson(jobsArg, { items: [] })).items
const held = (await readJson(new URL('./evidence-held.json', import.meta.url), { items: [] })).items
const today = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10)
const targets = [...jobs, ...held.filter((h) => !jobs.some((j) => j.id === h.id))].filter((j) => (!j.end || j.end >= today) && !evidenceFor(j, ledger.items))
console.log(`근거 없는 공고 ${targets.length}건`)
for (const job of targets) {
  let found = ''
  try {
    const ex = await extractJob(job, path.join(HOME, 'evidence', String(job.id).replace(/[^\w-]/g, '_')))
    // 지원서 서식 첨부의 예시 문장은 근거가 아니다.
    const parts = ex.text.split(/^(?======)/m).filter((p) => !/^=====[^\n]*(?:원서|서식|양식|지원서|자기소개)/.test(p))
    found = textEvidence(parts.join('\n'))
  } catch (e) {
    console.log(`  원문 못 읽음 ${job.id}: ${String(e.message).slice(0, 80)}`)
  }
  console.log(`${found ? '확인' : '보류'} ${job.id} | ${job.title.slice(0, 45)} | ${found || job.url}`)
  if (found) ledger.items[job.id] = { quote: found, url: job.url, by: 'code', at: today }
}
if (args.includes('--apply')) await writeFile(ledgerUrl, `${JSON.stringify(ledger, null, 2)}\n`)
