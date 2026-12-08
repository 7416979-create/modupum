// 모두품 '소식' 신규 항목 자동 보강·동기화 러너 (my-scheduler 매일 1회 실행용, 토큰 0원).
// - origin/main 의 public/data/news.json 을 기준으로 미처리(!briefCheckedAt) 항목이 있을 때만
//   임시 git worktree 에서 news-brief.mjs 를 실행해 public/data/news.json 만 원자적으로 커밋·푸시한다.
// - 로컬 워킹트리(미승인 변경)에 간섭하지 않으며, 미처리 0건이면 API/git 변경 없이 즉시 종료한다.
// 사용 예:
//   node scripts/news-brief-sync.mjs --dry-run
//   node scripts/news-brief-sync.mjs --limit 8

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const REPO_DIR = path.resolve(__dirname, '..')

const args = process.argv.slice(2)
const dryRun = args.includes('--dry-run')
const limitIdx = args.indexOf('--limit')
const aiLimit = limitIdx >= 0 ? Math.max(1, Number(args[limitIdx + 1]) || 8) : 8

const run = (cmd, cmdArgs, cwd = REPO_DIR, opts = {}) =>
  execFileSync(cmd, cmdArgs, {
    cwd,
    encoding: 'utf8',
    windowsHide: true,
    stdio: opts.inherit ? 'inherit' : ['ignore', 'pipe', 'pipe'],
  })

const main = () => {
  run('git', ['fetch', 'origin', 'main'])
  const rawStr = run('git', ['show', 'origin/main:public/data/news.json'])
  const raw = JSON.parse(rawStr)
  const items = Array.isArray(raw.items) ? raw.items : []
  const unchecked = items.filter((x) => !x.briefCheckedAt)

  if (unchecked.length === 0) {
    console.log(`[news-brief-sync] 미처리 신규 소식 0건 (전체 ${items.length}건) — 종료`)
    return
  }

  console.log(`[news-brief-sync] 미처리 소식 ${unchecked.length}건 발견 (limit=${aiLimit})`)
  if (dryRun) {
    for (const it of unchecked.slice(0, 10)) {
      console.log(`  - ${it.date} | ${it.source} | ${it.id} | ${it.title.slice(0, 50)}`)
    }
    console.log('[news-brief-sync] DRY-RUN 종료 (변경 없음)')
    return
  }

  const wtDir = path.join(os.tmpdir(), `modupum-news-sync-${process.pid}-${Date.now()}`)
  try {
    run('git', ['worktree', 'add', '--detach', wtDir, 'origin/main'])
    run(process.execPath, ['scripts/news-brief.mjs', '--limit', String(aiLimit)], wtDir, { inherit: true })

    // 변경 여부 확인
    let hasDiff = false
    try {
      run('git', ['diff', '--quiet', '--', 'public/data/news.json'], wtDir)
    } catch {
      hasDiff = true
    }
    if (!hasDiff) {
      console.log('[news-brief-sync] public/data/news.json 변경 없음 — 푸시 생략')
      return
    }

    // 단위테스트 가드
    run(process.execPath, ['--test', 'scripts/news-brief-lib.test.mjs'], wtDir, { inherit: true })

    // 결과 통계 확인
    const after = JSON.parse(fs.readFileSync(path.join(wtDir, 'public', 'data', 'news.json'), 'utf8'))
    const remaining = (after.items || []).filter((x) => !x.briefCheckedAt).length
    const processed = Math.max(0, unchecked.length - remaining)
    if (processed === 0) {
      console.log('[news-brief-sync] 신규 처리 완료 0건 — 푸시 생략')
      return
    }
    const briefCnt = (after.items || []).filter((x) => x.briefVerified === true && x.brief).length

    run('git', ['add', 'public/data/news.json'], wtDir)
    run(
      'git',
      ['commit', '-m', `data(news): auto-enrich ${processed} news items (brief=${briefCnt})`],
      wtDir
    )
    run('git', ['push', 'origin', 'HEAD:main'], wtDir)

    // 로컬 news.json 도 최신본으로 동기화
    fs.copyFileSync(
      path.join(wtDir, 'public', 'data', 'news.json'),
      path.join(REPO_DIR, 'public', 'data', 'news.json')
    )
    console.log(
      `[news-brief-sync] 푸시 완료: 처리 ${processed}건, 잔여 ${remaining}건, 전체 AI 브리핑 ${briefCnt}건`
    )
  } finally {
    try {
      run('git', ['worktree', 'remove', '--force', wtDir])
    } catch {
      // ignore cleanup errors
    }
  }
}

try {
  main()
} catch (e) {
  const msg = String(e?.stderr || e?.message || e)
    .replace(/(?:AIza[0-9A-Za-z_-]{20,}|AQ\.[0-9A-Za-z._-]{15,})/g, '[REDACTED]')
    .slice(0, 400)
  console.error('[news-brief-sync] 오류:', msg)
  process.exit(1)
}
