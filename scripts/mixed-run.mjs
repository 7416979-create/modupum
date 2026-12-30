// 제목에 "장애"가 없는 ALIO 공고 중 일부 모집분야가 장애인 제한경쟁인 공고(mixed)를 찾는다.
// 1단계: API 행의 글(자격·전형·모집단계 이름)로 판정. 2단계: 첨부(PDF·HWP·HWPX)를 받아 글자를 뽑아 판정.
// 판정 결과는 scripts/mixed-cache.json 에 저장해 같은 공고를 다시 받지 않고, 실행당 첨부 확인 건수에 상한을 둔다.
// 실패해도 예외를 던지지 않는다(수집 본체와 기존 jobs.json 을 건드리지 않는다).
import { existsSync } from 'node:fs'
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { HOME, convert, extractAttachment, htmlToText, kindOf, nameFromHeaders } from './autosum-extract.mjs'
import { judgeRow, judgeAttachText, pickCandidates, needsFetch, pruneCache, toMixedJob, hasRowDisWord, MIXED_RULE_VER, MAX_TRIES } from './mixed-lib.mjs'

const run = promisify(execFile)
const here = path.dirname(fileURLToPath(import.meta.url))
const UA = 'modupum-bot (+https://modupum.kr)'
export const CACHE_FILE = process.env.MIXED_CACHE_FILE || new URL('./mixed-cache.json', import.meta.url)
export const MAX_ROWS_PER_RUN = Number(process.env.MIXED_MAX_ROWS || 40) // 실행당 첨부를 받아 보는 공고 수 상한
const MAX_FILES = 4
const MAX_BYTES = 15 * 1024 * 1024
const BUDGET_MS = Number(process.env.MIXED_BUDGET_MIN || 8) * 60 * 1000 // 첨부 확인에 쓰는 총 시간 상한
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const readCache = async () => {
  try {
    const c = JSON.parse(await readFile(CACHE_FILE, 'utf8'))
    return c && typeof c === 'object' && c.items && typeof c.items === 'object' ? c.items : {}
  } catch {
    return {}
  }
}

const findBin = (name) => {
  if (process.platform === 'win32') {
    const local = path.join(HOME, 'venv', 'Scripts', `${name}.exe`)
    if (existsSync(local)) return local
  }
  return name
}

// HWP(5.x): hwp5html(표 포함) → 실패하면 hwp5txt. 리눅스 러너에서는 pip 의 pyhwp 가 있어야 한다.
const hwpText = async (file, dir) => {
  const opt = { timeout: 100000, maxBuffer: 64 * 1024 * 1024, encoding: 'utf8', windowsHide: true }
  try {
    const out = path.join(dir, 'html')
    await run(findBin('hwp5html'), ['--output', out, file], opt)
    const x = await readFile(path.join(out, 'index.xhtml'), 'utf8')
    const t = x
      .replace(/<style[\s\S]*?<\/style>/g, '')
      .replace(/<\/(p|tr|div|h\d|li)>|<br\s*\/?>/gi, '\n')
      .replace(/<\/t[dh]>/gi, ' | ')
      .replace(/<[^>]+>/g, '')
      .replace(/&#(\d+);/g, (_, n) => (n === '13' || n === '10' ? '\n' : String.fromCharCode(Number(n))))
      .replace(/&nbsp;/g, ' ')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&')
    if (t.trim().length >= 50) return t
  } catch { /* hwp5txt 로 대신한다 */ }
  return (await run(findBin('hwp5txt'), [file], opt)).stdout
}

const hwpxText = async (file) => {
  const winPy = path.join(HOME, 'venv', 'Scripts', 'python.exe')
  const py = process.platform === 'win32' ? (existsSync(winPy) ? winPy : 'python') : 'python3'
  return (await run(py, ['-I', path.join(here, 'autosum-hwpx.py'), file], { timeout: 100000, maxBuffer: 64 * 1024 * 1024, encoding: 'utf8', windowsHide: true, env: { ...process.env, PYTHONUTF8: '1' } })).stdout
}

// 내려받은 첨부 바이트(PDF·HWP·HWPX·DOCX·ZIP)에서 텍스트를 뽑는다. ZIP 은 내부 문서들을 풀어 모두 합친다.
export const bufferToText = async (buf, name, workDir, n) => {
  if (!Buffer.isBuffer(buf) || buf.length > MAX_BYTES) return { error: '첨부가 너무 큼' }
  const kind = kindOf(`${name}`, buf)
  if (!kind) return { error: `지원 안 하는 형식(${name})` }
  const f = path.join(workDir, `att${n}.${kind}`)
  await writeFile(f, buf)
  if (kind === 'zip') {
    const items = await extractAttachment('zip', f, name)
    const combined = items.map((x) => x.text).filter(Boolean).join('\n')
    return { text: combined, name }
  }
  const text = kind === 'pdf' ? await convert('pdf', f) : kind === 'hwp' ? await hwpText(f, workDir) : kind === 'hwpx' ? await hwpxText(f) : await convert(kind, f)
  return { text, name }
}

// 첨부 글자를 뽑지 못했을 때 기관 외부 공고 URL(srcUrl) 본문으로 한 번 더 확인한다.
export const fallbackExternalUrl = async (url, fetchFn = fetch) => {
  const u = String(url ?? '').trim()
  if (!/^https?:\/\//i.test(u)) return null
  try {
    const parsed = new URL(u)
    if (parsed.pathname.replace(/\/+$/, '') === '' && !parsed.search) return null // 단순 기관 첫 화면은 건너뜀
    const res = await fetchFn(u, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(25000), redirect: 'follow' })
    if (!res.ok) return null
    const ctype = res.headers.get('content-type') || ''
    if (!/html|text/i.test(ctype) && ctype) return null
    const txt = htmlToText(await res.text())
    const v = judgeAttachText(txt, '기관 공고 페이지')
    return v.state === 'noText' ? null : v
  } catch {
    return null
  }
}

// 첨부 한 개의 글자(ALIO 전용 다운로드 URL). 지원하지 않는 형식·실패는 { error } 로 돌려준다.
export const attachText = async (file, workDir, n) => {
  // 응답의 opendata 주소는 /new 로 되돌려 보내므로, 파일 번호가 있으면 항상 www 다운로드 주소로 받는다.
  let url = String(file?.url ?? '')
  if (file?.recrutAtchFileNo) url = `https://www.alio.go.kr/download/download.json?fileNo=${encodeURIComponent(file.recrutAtchFileNo)}`
  url = url.replace(/^http:\/\//i, 'https://')
  if (!/^https:\/\/([a-z0-9-]+\.)?alio\.go\.kr\//.test(url)) return { error: `지원하지 않는 첨부 주소(${String(file?.url ?? '').slice(0, 90)})` }
  const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(60000) })
  if (!res.ok) return { error: `HTTP ${res.status}` }
  if (Number(res.headers.get('content-length') || 0) > MAX_BYTES) return { error: '첨부가 너무 큼' }
  const buf = Buffer.from(await res.arrayBuffer())
  const name = file.atchFileNm || nameFromHeaders(res, url)
  return bufferToText(buf, name, workDir, n)
}

// 여러 첨부 목록을 순서대로 받아 글자 판정한다. 분명한 근거(yes)를 찾으면 바로 끝내고, 의심 후보(suspect)는 뒤 첨부에 yes 가 없을 때 돌려준다.
export const judgeAttachFiles = async (files, fetchEntry, { maxFiles = MAX_FILES, sleepMs = 1000 } = {}) => {
  const list = (Array.isArray(files) ? files : []).slice(0, maxFiles)
  if (list.length === 0) return { state: 'noText', why: '첨부 없음', ruleVer: MIXED_RULE_VER }
  const dir = await mkdtemp(path.join(tmpdir(), 'mixed-'))
  let anyText = false
  let anyDisWord = false
  let firstSuspect = null
  let why = ''
  try {
    for (const [i, f] of list.entries()) {
      try {
        const r = await fetchEntry(f, dir, i + 1)
        if (r?.halt) return { state: 'halt', why: r.error || 'HTTP 429' }
        if (r?.error) { why = r.error; continue }
        const text = r?.buf ? await bufferToText(r.buf, r.name || 'file', dir, i + 1) : r
        if (text?.error) { why = text.error; continue }
        const v = judgeAttachText(text.text, `첨부: ${text.name}`)
        if (v.state === 'yes') return v
        if (v.state === 'suspect') {
          anyText = true
          anyDisWord = true
          if (!firstSuspect) firstSuspect = v
        } else if (v.state === 'no') {
          anyText = true
          if (v.hasDisWord) anyDisWord = true
        } else why = `글자를 못 읽음(${text.name})`
      } catch (e) {
        const msg = String(e?.message ?? e)
        if (/\b429\b/.test(msg)) return { state: 'halt', why: 'HTTP 429' }
        why = `첨부 처리 실패: ${msg.slice(0, 60)}`
      }
      if (sleepMs > 0 && i + 1 < list.length) await sleep(sleepMs)
    }
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {})
  }
  if (firstSuspect) return firstSuspect
  return anyText ? { state: 'no', ruleVer: MIXED_RULE_VER, hasDisWord: anyDisWord } : { state: 'noText', why: why || '글자 없음', ruleVer: MIXED_RULE_VER }
}

// 첨부들에서 판정. 근거를 찾으면 바로 끝낸다. 반환 { state, evidence?, source?, why? }
const judgeAttachments = (it) => judgeAttachFiles(it.files, attachText)

// rows: 전체 ALIO 행. excludeIds: 이미 제목 규칙으로 올라가는 공고 id. 반환: { jobs, stats }
// getDetail(sn): 상세 응답의 result(첨부 files·모집단계 steps 포함)를 돌려주는 함수. 목록 응답에는 첨부가 없다.
export const collectMixed = async (rows, { today, excludeIds = new Set(), getDetail, log = console.log } = {}) => {
  const items = pruneCache(await readCache(), today)
  const stats = { 후보: 0, 행근거: 0, 의심후보: 0, 첨부확인: 0, 근거없음: 0, 글자없음: 0, 미확인대기: 0 }
  const cands = pickCandidates(rows, { today, excludeIds })
  stats.후보 = cands.length
  const started = Date.now()
  let fetched = 0
  let halted = false
  let detailFails = 0 // 하루 호출 한도(429) 같은 오류가 연달아 나면 더 부르지 않는다
  const jobs = []
  for (const it of cands) {
    const id = String(it.recrutPblntSn)
    const end = String(it.pbancEndYmd).replace(/\D/g, '').replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3')
    const rowHasDisWord = hasRowDisWord(it)
    let e = items[id]
    if ((!e || (e.state !== 'yes' && e.state !== 'suspect')) && e?.hydrogen !== '아님' && e?.hydrogen !== '제외') {
      const r1 = judgeRow(it)
      if (r1) e = { ...r1, end, tries: 0, checkedAt: today }
    }
    if (needsFetch(e, { recheckStale: true, ruleVer: MIXED_RULE_VER, rowHasDisWord })) {
      if (halted || fetched >= MAX_ROWS_PER_RUN || Date.now() - started > BUDGET_MS) { stats.미확인대기 += 1; continue }
      let detail
      try {
        detail = await getDetail(id)
        if (!detail || typeof detail !== 'object') throw new Error('상세 응답 없음')
      } catch (err) {
        detailFails += 1
        log(`[mixed] 상세 조회 실패(다음에 다시 시도) ${id}: ${String(err.message).slice(0, 60)}`)
        stats.미확인대기 += 1
        if (detailFails >= 3 && !halted) { halted = true; log('[mixed] 상세 조회가 연달아 실패해 이번 실행의 새 확인을 멈춥니다(이미 판정한 공고는 그대로 게시)') }
        continue
      }
      detailFails = 0
      fetched += 1
      const merged = { ...it, ...detail }
      let { context: _context, ...v } = judgeRow(merged) ?? (await judgeAttachments(merged)) // 문맥 글은 검수 참고용이라 캐시에 저장하지 않는다
      if (v.state === 'noText' && merged.srcUrl) {
        const extVerdict = await fallbackExternalUrl(merged.srcUrl)
        if (extVerdict) {
          const { context: _c2, ...restV } = extVerdict
          v = restV
        }
      }
      await sleep(500)
      const nextTries = v.state === 'noText' ? (e?.tries ?? 0) + 1 : 0
      const hasFiles = Array.isArray(merged.files) && merged.files.length > 0
      const disHint = Boolean(v.hasDisWord || rowHasDisWord || hasRowDisWord(merged))
      // 스캔본 이미지 PDF 등으로 텍스트 추출이 끝까지 안 되더라도 첨부가 있거나 장애 키워드가 있으면 조용히 누락시키지 않고 하이드로젠 시각 검수 대기열로 승격한다.
      if (v.state === 'noText' && nextTries >= MAX_TRIES && (hasFiles || disHint)) {
        v = {
          state: 'suspect',
          noTextReview: true,
          evidence: `[첨부 판독 필요(${v.why || '스캔본·비정형'}) — 하이드로젠 원문 직접 확인]`,
          source: v.why || '첨부 판독 필요',
        }
        log(`[mixed] 첨부 판독 실패 승격(하이드로젠 검토 대기) ${id} ${it.instNm} ${String(it.recrutPbancTtl).slice(0, 40)}`)
      }
      e = {
        ...v,
        ruleVer: MIXED_RULE_VER,
        hasDisWord: Boolean(disHint || v.state === 'suspect'),
        end,
        tries: v.state === 'noText' ? nextTries : 0,
        checkedAt: today,
      }
      stats.첨부확인 += 1
      if (v.state === 'noText') log(`[mixed] 탈락(본문 글자 없음) ${id} ${it.instNm} ${String(it.recrutPbancTtl).slice(0, 40)} - ${v.why} (시도 ${e.tries}/${MAX_TRIES})`)
    }
    items[id] = e
    if (e.state === 'yes' || e.state === 'suspect') {
      const mj = toMixedJob(it, e)
      if (e.noTextReview) mj.noTextReview = true
      jobs.push(mj)
      if (e.state === 'suspect') stats.의심후보 += 1
      if (e.source === '공고 정보') stats.행근거 += 1
    } else if (e.state === 'no' || e.state === 'excluded') stats.근거없음 += 1
    else stats.글자없음 += 1
  }
  await writeFile(CACHE_FILE, `${JSON.stringify({ updatedAt: today, ruleVer: MIXED_RULE_VER, items }, null, 1)}\n`)
  return { jobs, stats }
}
