// 근거 검문 실행. 사용: node scripts/evidence-gate.mjs [public|dist] [--dry]
//   public: 저장 데이터(public/data/jobs.json)에서 근거 없는 공고를 빼고 scripts/evidence-held.json 에 보관
//   dist  : 배포본에서만 뺀다(어느 경로로 저장됐든 마지막에 걸림)
// 절반 넘게 걸리면 규칙 고장으로 보고 아무것도 바꾸지 않은 채 실패한다(배포 중단, 이전 화면 유지).
import { readFile, writeFile, rm } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { activeCrossHoldIds, basisText, gateByEvidence } from './evidence-lib.mjs'

const root = new URL('../', import.meta.url)
const readJson = async (url, fallback) => {
  try { return JSON.parse(await readFile(url, 'utf8')) } catch { return fallback }
}

export const runGate = async (target = 'public', { dry = false } = {}) => {
  const dir = new URL(`${target}/`, root)
  const jobsUrl = new URL('data/jobs.json', dir)
  const heldUrl = new URL('scripts/evidence-held.json', root)
  const data = JSON.parse(await readFile(jobsUrl, 'utf8'))
  const ledger = (await readJson(new URL('scripts/evidence.json', root), {})).items ?? {}
  const held = (await readJson(heldUrl, {})).items ?? []
  const hideIds = new Set(((await readJson(new URL('scripts/ai-review-hide.json', root), {})).items ?? []).map((x) => x.id))
  const today = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10)
  const crossHoldIds = activeCrossHoldIds(await readJson(new URL('scripts/cross-review-holds.json', root), {}), today)
  const r = gateByEvidence(data.items, { ledger, held: target === 'public' ? held : [], hideIds, crossHoldIds, today })
  console.log(`[근거검문:${target}] 게시 ${r.items.length}건, 근거 없어 보류 ${r.rejected.length}건, 교차검수 보류 차단 ${r.crossHeld.length}건, 근거 확인돼 복귀 ${r.restored.length}건, 정책 제외 ${r.excluded.length}건`)
  for (const j of r.excluded) console.log(`  정책 제외: ${j.id} ${j.org || ''} ${j.title}`)
  for (const j of r.crossHeld) console.log(`  교차검수 보류 차단: ${j.id} ${j.org || ''} ${j.title}`)
  for (const j of r.rejected) console.log(`::warning title=근거 없어 게시 보류::${j.id} ${j.title} ${j.url}`)
  if (data.items.length >= 10 && r.rejected.length * 2 > data.items.length) throw new Error('근거 검문에 절반 넘게 걸림: 규칙 확인 필요(배포 중단)')
  if (dry) return r
  // 배포본에만 화면용 근거 문장(basis)을 붙인다. 저장 데이터는 그대로 둔다.
  const items = target === 'dist' ? r.items.map((j) => ({ ...j, basis: basisText(j, ledger) })) : r.items
  await writeFile(jobsUrl, `${JSON.stringify({ ...data, items }, null, 2)}\n`)
  if (target === 'public') await writeFile(heldUrl, `${JSON.stringify({ items: r.held }, null, 2)}\n`)
  else for (const j of [...r.rejected, ...r.excluded, ...r.crossHeld]) {
    // 보류·제외 공고의 사본 페이지도 배포본에서 뺀다.
    const copy = j.id.startsWith('gojobs-') ? `gojobs/${j.id.slice(7)}` : j.id.startsWith('cleaneye-') ? `cleaneye-copy/${j.id}` : ''
    if (copy && /^[\w/-]+$/.test(copy)) await rm(new URL(copy, dir), { recursive: true, force: true })
  }
  return r
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  await runGate(process.argv[2] === 'dist' ? 'dist' : 'public', { dry: process.argv.includes('--dry') })
}
