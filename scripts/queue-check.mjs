// 대기열 점검 실행(토큰 0). 수집 뒤에 돈다. 사용: node scripts/queue-check.mjs [--dry]
// 1) 정책브리핑 채용정보와 대조해 사이트에 없는 장애인 공고를 대기열에 넣는다  2) 대기 공고의 본문·첨부를 읽어 올림/제외/확인 필요로 나눈다
import { readFile, writeFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { readQueue, writeQueue, confirmedJobs } from './review-lib.mjs'
import { readAttachment } from './attach-lib.mjs'
import { BASE, bodyLines } from './kead-lib.mjs'
import { isDisabledOnlyTitle } from './gojobs-lib.mjs'
import { specificUrl } from './dedupe-lib.mjs'
import { applyHydrogenGate } from './hydrogen-gate.mjs'
import { KOREA, judgeAll, alreadyOnSite, isKoreaCandidate, parseKorea, koreaBody, siteTitle, JOBABA, isJobabaCandidate, parseJobaba } from './queue-check-lib.mjs'

const UA = 'modupum-bot (+https://modupum.kr)'
const PAGES = Number(process.env.KOREA_PAGES || 20)
const dry = process.argv.includes('--dry')
const rules = JSON.parse(await readFile(new URL('./keywords.json', import.meta.url), 'utf8'))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const jobsUrl = new URL('../public/data/jobs.json', import.meta.url)
const get = async (url) => {
  const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20000) })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.text()
}

const textsOf = async (q) => {
  const html = await get(q.url)
  if (q.source === '정책브리핑') return [koreaBody(html)]
  if (q.source === '경기도 잡아바') return [html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ')]
  if (q.source !== 'KEAD') return []
  const out = [bodyLines(html).join(' ')]
  const links = [...new Set([...html.matchAll(/\/cmm\/fms\/downloadDirect\.do\?key=[A-Za-z0-9]+/g)].map((m) => BASE + m[0]))].slice(0, 3)
  for (const l of links) {
    await sleep(700)
    out.push((await readAttachment(l, UA)).text)
  }
  return out
}

export async function main() {
  const now = new Date()
  const today = new Date(now.getTime() + 9 * 3600 * 1000).toISOString().slice(0, 10)
  const data = JSON.parse(await readFile(jobsUrl, 'utf8'))
  let queue = await readQueue()
  const known = new Set(queue.items.map((q) => q.id))
  let koreaOk = false
  try {
    const rows = []
    for (let p = 1; p <= PAGES; p += 1) {
      const got = parseKorea(await get(`${KOREA}/archive/recruitInfoList.do?pageIndex=${p}`))
      if (!got.length) break
      rows.push(...got)
      await sleep(400)
    }
    koreaOk = rows.length > 0
    const add = rows.filter((r, i) => r.end >= today && isKoreaCandidate(r.title) && !known.has(r.id) && rows.findIndex((x) => x.id === r.id) === i && !alreadyOnSite(r, data.items))
    queue = { ...queue, items: [...queue.items, ...add.map((r) => ({ ...r, status: 'pending', addedAt: now.toISOString() }))] }
    console.log(`[점검] 정책브리핑 ${rows.length}건 대조, 새 후보 ${add.length}건`)
  } catch (e) {
    console.error(`[점검] 정책브리핑 읽기 실패(건너뜀): ${e.message}`)
  }

  try {
    const rows = []
    for (let p = 1; p <= 6; p += 1) {
      const res = await fetch(`${JOBABA}/pblcEmpmn/listAjax.do`, {
        method: 'POST',
        headers: { 'User-Agent': UA, 'X-Requested-With': 'XMLHttpRequest', 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
        body: new URLSearchParams({ srchTxt: '장애', currentPageNo: String(p), recordCountPerPage: '16' }),
        signal: AbortSignal.timeout(20000),
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const got = parseJobaba(await res.json())
      rows.push(...got)
      if (got.length < 10) break
      await sleep(500)
    }
    const have = new Set(queue.items.map((q) => q.id))
    const limit = `${Number(today.slice(0, 4)) + 1}${today.slice(4)}`
    const add = rows.filter((r) => r.end >= today && r.end <= limit && isJobabaCandidate(r.title) && !have.has(r.id) && !alreadyOnSite(r, data.items))
    queue = { ...queue, items: [...queue.items, ...add.map((r) => ({ ...r, status: 'pending', addedAt: now.toISOString() }))] }
    console.log(`[점검] 잡아바 ${rows.length}건 대조, 새 후보 ${add.length}건`)
  } catch (e) {
    console.error(`[점검] 잡아바 읽기 실패(건너뜀): ${e.message}`)
  }

  const items = []
  for (const q of queue.items) {
    if (q.status !== 'pending' && q.status !== 'needs-haiku') { items.push(q); continue }
    if (q.end < today) continue
    const stamp = { ...q, judge: 'rule', judgedAt: now.toISOString() }
    const same = alreadyOnSite(q, data.items)
    if (same) { items.push({ ...stamp, status: 'hidden', verdict: `이미 있음(${same.id})` }); continue }
    if (q.checkedOn === today) { items.push(q); continue }
    let r
    // 정책브리핑 제목은 기관이 쓴 것이라 제한경쟁·특별전형이 분명하면 그대로 근거로 쓴다(우선채용은 본문 자격까지 확인).
    if (q.source !== 'KEAD' && specificUrl(q.url) && isDisabledOnlyTitle(q.title, rules)) r = { state: 'yes', evidence: q.title }
    else try { r = judgeAll(await textsOf(q)) } catch (e) { r = { state: 'error', why: e.message } }
    await sleep(700)
    if (r.state === 'yes') items.push({ ...stamp, title: siteTitle(q.title), status: 'confirmed', verdict: '확실', evidence: r.evidence, evidenceUrl: q.url, ...(r.mixed ? { mixed: true } : {}) })
    else if (r.state === 'no') items.push({ ...stamp, status: 'hidden', verdict: '일반 채용(장애인 우대·가점만)' })
    else items.push({ ...q, checkedOn: r.state === 'error' ? q.checkedOn : today, verdict: r.state === 'error' ? `읽기 실패(${r.why})` : '확인 필요' })
    console.log(`[점검] ${q.id} ${r.state} ${q.title.slice(0, 45)} ${r.evidence ? `← ${r.evidence.slice(0, 90)}` : ''}`)
  }
  queue = { ...queue, items, checkedAt: now.toISOString(), ...(koreaOk ? { koreaAt: now.toISOString() } : {}) }

  const add = confirmedJobs(queue).filter((j) => j.end >= today && !alreadyOnSite(j, data.items))
  const next = [...data.items, ...add].sort((a, b) => (a.end < b.end ? -1 : a.end > b.end ? 1 : 0))
  const gated = await applyHydrogenGate(next, { today, dry })
  console.log(`[점검] 올림 후보 ${add.length}건(하이드로젠 대기 ${gated.newlyHeld}건), 확인 필요 ${items.filter((q) => q.status === 'pending').length}건${dry ? ' (시험: 저장 안 함)' : ''}`)
  if (dry) return
  await writeQueue(queue)
  if (add.length) await writeFile(jobsUrl, `${JSON.stringify({ ...data, items: gated.published }, null, 2)}\n`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { await main() } catch (e) { console.error(`[점검] 실패(기존 데이터 유지): ${e.message}`) }
}
