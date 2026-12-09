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
import { mergeEnrichedNews } from './news-brief-lib.mjs'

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

    // 결과 통계 확인 및 이번 실행에서 새로 처리된 항목 확보
    const after = JSON.parse(fs.readFileSync(path.join(wtDir, 'public', 'data', 'news.json'), 'utf8'))
    const uncheckedSet = new Set(unchecked.map((x) => x.id))
    const newlyEnriched = (after.items || []).filter((x) => uncheckedSet.has(x.id) && x.briefCheckedAt)
    if (newlyEnriched.length === 0) {
      console.log('[news-brief-sync] 신규 처리 완료 0건 — 푸시 생략')
      return
    }

    // 푸시 충돌(fetch first) 시 최신 origin/main news.json에 AI 결과를 재병합해 최대 4회 재시도한다.
    let pushed = false
    for (let round = 1; round <= 4; round += 1) {
      if (round > 1) {
        run('git', ['fetch', 'origin', 'main'], wtDir)
        run('git', ['reset', '--hard', 'origin/main'], wtDir)
        const latestStr = run('git', ['show', 'origin/main:public/data/news.json'], wtDir)
        const latest = JSON.parse(latestStr)
        const latestItems = Array.isArray(latest.items) ? latest.items : []
        const merged = mergeEnrichedNews(latestItems, newlyEnriched)
        if (merged.length < latestItems.length) {
          throw new Error(`소식 건수 감소(${latestItems.length} -> ${merged.length})로 병합 중단`)
        }
        fs.writeFileSync(
          path.join(wtDir, 'public', 'data', 'news.json'),
          `${JSON.stringify({ ...latest, updatedAt: after.updatedAt || latest.updatedAt, items: merged }, null, 2)}\n`,
          'utf8'
        )
        let roundHasDiff = false
        try {
          run('git', ['diff', '--quiet', '--', 'public/data/news.json'], wtDir)
        } catch {
          roundHasDiff = true
        }
        if (!roundHasDiff) {
          console.log('[news-brief-sync] 최신 origin/main에 이미 반영됨 — 푸시 생략')
          return
        }
      }

      // 단위테스트 가드
      run(process.execPath, ['--test', 'scripts/news-brief-lib.test.mjs'], wtDir, { inherit: true })

      const cur = JSON.parse(fs.readFileSync(path.join(wtDir, 'public', 'data', 'news.json'), 'utf8'))
      const curItems = cur.items || []
      const remaining = curItems.filter((x) => !x.briefCheckedAt).length
      const briefCnt = curItems.filter((x) => x.briefVerified === true && x.brief).length

      run('git', ['add', 'public/data/news.json'], wtDir)
      run(
        'git',
        ['commit', '-m', `data(news): auto-enrich ${newlyEnriched.length} news items (brief=${briefCnt})`],
        wtDir
      )
      try {
        run('git', ['push', 'origin', 'HEAD:main'], wtDir)
        // 로컬 news.json 도 최신본으로 동기화
        fs.copyFileSync(
          path.join(wtDir, 'public', 'data', 'news.json'),
          path.join(REPO_DIR, 'public', 'data', 'news.json')
        )
        console.log(
          `[news-brief-sync] 푸시 완료(${round}회차): 처리 ${newlyEnriched.length}건, 잔여 ${remaining}건, 전체 AI 브리핑 ${briefCnt}건`
        )
        pushed = true
        break
      } catch (pushErr) {
        console.warn(`[news-brief-sync] 푸시 거절(${round}/4회): 최신 origin/main과 재병합 후 재시도`)
        if (round === 4) throw pushErr
      }
    }
    if (!pushed) throw new Error('푸시 재시도 4회 모두 실패')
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
