// 모두품 접수 중 공고 원문 링크 PC + 모바일(iPhone) 자동 검증 (토큰 0원).
// 사용: node scripts/check-job-links.mjs [--local] [--cloud] [--push-heartbeat] [--json] [--out <경로>]
// 기본은 라이브 https://modupum.kr/data/jobs.json 을 읽어 검사하고, 실패가 1건 이상이면 종료 코드 1.
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { execFile, execFileSync } from 'node:child_process'
import { promisify } from 'node:util'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  PC_UA,
  MOBILE_UA,
  targetUrlsForJob,
  evaluateResponse,
  sourceOfJob,
  formatSummary,
} from './check-job-links-lib.mjs'

const execFileAsync = promisify(execFile)

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const useLocal = args.includes('--local')
const cloudMode = args.includes('--cloud')
const pushHeartbeat = args.includes('--push-heartbeat')
const asJson = args.includes('--json')
const outIdx = args.indexOf('--out')
const outPath = outIdx >= 0 ? args[outIdx + 1] : ''
const SITE = (process.env.DAILY_CHECK_SITE || 'https://modupum.kr').replace(/\/$/, '')
const today = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10)
const TIMEOUT_MS = 15000
const CONCURRENCY = 4

function decodeBody(buf, contentType) {
  const isEucKr = /euc-kr|ks_c_5601/i.test(contentType || '')
  return new TextDecoder(isEucKr ? 'euc-kr' : 'utf-8', { fatal: false }).decode(buf)
}

// Node fetch(OpenSSL)가 서버의 중간 인증서 누락(UNABLE_TO_VERIFY_LEAF_SIGNATURE)으로 실패할 때
// OS TLS 스택(Schannel/AIA 추적)을 쓰는 curl로 인증서 검증을 유지한 채 재시도한다.
async function fetchViaCurl(url, ua) {
  const marker = '\n__CURL_META__:'
  const { stdout } = await execFileAsync(
    'curl',
    [
      '-sS',
      '-L',
      '--max-time',
      String(Math.ceil(TIMEOUT_MS / 1000)),
      '-A',
      ua,
      '-H',
      'Accept: text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      '-H',
      'Accept-Language: ko-KR,ko;q=0.9',
      '-w',
      `${marker}%{http_code}\t%{url_effective}\t%{content_type}`,
      url,
    ],
    { encoding: 'buffer', maxBuffer: 10 * 1024 * 1024 }
  )
  const idx = stdout.lastIndexOf(Buffer.from(marker, 'utf8'))
  if (idx < 0) throw new Error('CURL_META_MISSING')
  const meta = stdout.subarray(idx + marker.length).toString('utf8').trim()
  const [statusStr, finalUrl, ct = ''] = meta.split('\t')
  const status = Number(statusStr) || 0
  const html = decodeBody(stdout.subarray(0, idx), ct)
  return { status, finalUrl: finalUrl || url, html, error: null }
}

async function fetchOne(url, ua) {
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: {
        'user-agent': ua,
        accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'accept-language': 'ko-KR,ko;q=0.9',
      },
    })
    const buf = await res.arrayBuffer()
    const html = decodeBody(buf, res.headers.get('content-type') || '')
    return { status: res.status, finalUrl: res.url || url, html, error: null }
  } catch (e) {
    const code = e?.cause?.code || e?.name || e?.message || 'FETCH_ERROR'
    if (code === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE') {
      try {
        return await fetchViaCurl(url, ua)
      } catch {}
    }
    return { status: 0, finalUrl: url, html: '', error: code }
  }
}

async function checkJob(job) {
  const t = targetUrlsForJob(job)
  const source = sourceOfJob(job)
  const pcRaw = await fetchOne(t.pc, PC_UA)
  const pc = evaluateResponse({ mode: 'pc', requestedUrl: t.pc, ...pcRaw, job, cloudMode })

  // 모바일 URL 이 PC 와 같더라도 모바일 UA 에서의 튕김(mobileCheck 등)을 반드시 따로 검사한다.
  const mobRaw = await fetchOne(t.mobile, MOBILE_UA)
  const mobile = evaluateResponse({ mode: 'mobile', requestedUrl: t.mobile, ...mobRaw, job, cloudMode })

  return {
    id: job.id,
    org: job.org,
    title: job.title,
    end: job.end,
    source,
    rawUrl: t.raw,
    pcUrl: t.pc,
    mobileUrl: t.mobile,
    pc,
    mobile,
  }
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length)
  let next = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++
      out[i] = await fn(items[i], i)
    }
  })
  await Promise.all(workers)
  return out
}

async function loadJobs() {
  if (useLocal) {
    const raw = await readFile(path.join(root, 'public/data/jobs.json'), 'utf8')
    return JSON.parse(raw).items || []
  }
  const res = await fetch(`${SITE}/data/jobs.json`, { signal: AbortSignal.timeout(15000) })
  if (!res.ok) throw new Error(`jobs.json 로드 실패: HTTP ${res.status}`)
  const data = await res.json()
  return data.items || []
}

// PC 실행 기록을 전용 경량 브랜치(link-check-state)에 원자적 푸시한다.
// main 브랜치·워킹트리·Pages 배포를 건드리지 않아 로컬 작업본과 충돌하지 않는다.
function sendPcHeartbeat(report) {
  try {
    const payload =
      JSON.stringify(
        {
          date: today,
          checkedAt: report.checkedAt,
          sourceMode: report.sourceMode,
          total: report.total,
          ok: report.ok,
          warn: report.warn,
          fail: report.fail,
        },
        null,
        2
      ) + '\n'
    const git = (gitArgs, input) =>
      execFileSync('git', gitArgs, {
        cwd: root,
        input,
        encoding: 'utf8',
        stdio: ['pipe', 'pipe', 'pipe'],
      }).trim()
    const blob = git(['hash-object', '-w', '--stdin'], payload)
    const tree = git(['mktree'], `100644 blob ${blob}\tpc-heartbeat.json\n`)
    const commit = git(['commit-tree', tree, '-m', `chore: pc link-check heartbeat ${today}`])
    git(['push', '--force', 'origin', `${commit}:refs/heads/link-check-state`])
    return { ok: true, sha: commit.slice(0, 7) }
  } catch (e) {
    return { ok: false, error: (e?.stderr || e?.message || String(e)).trim().slice(0, 200) }
  }
}

const all = await loadJobs()
const active = all.filter((j) => !j.end || j.end >= today)
const started = Date.now()
const results = await mapLimit(active, CONCURRENCY, checkJob)
const elapsedSec = ((Date.now() - started) / 1000).toFixed(1)
const summary = formatSummary(results)

const report = {
  checkedAt: new Date().toISOString(),
  sourceMode: useLocal ? 'local' : SITE,
  elapsedSec: Number(elapsedSec),
  ...summary,
}

if (outPath) {
  await mkdir(path.dirname(path.resolve(outPath)), { recursive: true })
  await writeFile(outPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
}

if (asJson) {
  console.log(JSON.stringify(report, null, 2))
} else {
  console.log(
    `[모두품 링크 검증] 대상 ${summary.total}건 (${elapsedSec}초) · 정상 ${summary.ok} · 경고 ${summary.warn} · 오류 ${summary.fail}`
  )
  for (const [src, st] of Object.entries(summary.bySource)) {
    console.log(`  - ${src}: ${st.total}건 (정상 ${st.ok}, 경고 ${st.warn}, 오류 ${st.fail})`)
  }
  if (summary.fails.length) {
    console.log('\n[오류 상세]')
    for (const f of summary.fails) {
      console.log(`  FAIL [${f.source}] ${f.id} ${f.org} | PC=${f.pc.code}(${f.pc.detail}) | MOB=${f.mobile.code}(${f.mobile.detail}) | ${f.rawUrl}`)
    }
  }
  if (summary.warns.length) {
    console.log('\n[경고 상세]')
    for (const w of summary.warns) {
      console.log(`  WARN [${w.source}] ${w.id} ${w.org} | PC=${w.pc.code}(${w.pc.detail}) | MOB=${w.mobile.code}(${w.mobile.detail}) | ${w.rawUrl}`)
    }
  }
}

if (pushHeartbeat) {
  const hb = sendPcHeartbeat(report)
  if (!asJson) {
    console.log(
      hb.ok
        ? `[PC 하트비트] link-check-state 브랜치 갱신 완료 (${today}, ${hb.sha})`
        : `[PC 하트비트] 갱신 실패 (검증 결과는 유지): ${hb.error}`
    )
  }
}

if (summary.fail > 0) process.exit(1)
