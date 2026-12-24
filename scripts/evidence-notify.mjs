// 근거가 없어 새로 보류된 공고를 대표님 폰으로 알린다(PC 전용, 공고당 한 번).
// 승인: scripts/evidence.json 의 items 에 "<id>": { "by": "user", "at": "날짜" } 를 넣으면 다음 검문 때 게시된다.
// 사용: node scripts/evidence-notify.mjs [--dry]
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const NOTICE = 'C:\\Users\\A\\my-scheduler\\add-notice.mjs'
const readJson = async (f, d) => { try { return JSON.parse(await readFile(f, 'utf8')) } catch { return d } }

export const notifyHeld = async (home, { dry = false } = {}) => {
  const held = (await readJson(new URL('./evidence-held.json', import.meta.url), { items: [] })).items
  const seenFile = path.join(home, 'evidence-notified.json')
  const seen = new Set(await readJson(seenFile, []))
  const fresh = held.filter((j) => !seen.has(j.id))
  for (const j of fresh.slice(0, 5)) {
    const text = `모두품 근거 확인 필요(게시 보류): ${j.title} [${j.id}]`
    if (dry) console.log(text)
    else if (existsSync(NOTICE)) execFileSync('node', [NOTICE, text, '--phone', ...(/^https:/.test(j.url ?? '') ? ['--url', j.url] : [])], { stdio: 'ignore' })
    else return
    seen.add(j.id)
  }
  if (!dry && fresh.length) {
    await mkdir(home, { recursive: true })
    await writeFile(seenFile, JSON.stringify([...seen]))
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { HOME } = await import('./autosum-extract.mjs')
  await notifyHeld(HOME, { dry: process.argv.includes('--dry') })
}
