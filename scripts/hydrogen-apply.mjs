// 하이드로젠 판정 결과 적용(12-22, 12-30 근거 직결·정책제외 분리 확장): scripts/hydrogen-result.json 을 읽어
// - 전용(원문 인용 4자 이상): hydrogen-confirmed.json + jobs.json(disabledEvidence/mixedEvidence 직결) + evidence.json 장부 + 캐시 확정
// - 제외(청소·미화·연주단 등 운영 방침 제외): 보호 규칙 강등 없이 policyExcluded 숨김·통계 분리
// - 아님(수동/제목 보호 제외): ai-review-hide.json 숨김 + jobs.json/대기열 제외 + 캐시 'no'
// - 애매: 게시하지 않고 대기 상태 유지
// 사용: node scripts/hydrogen-apply.mjs [--dry-run]
import { readFile, writeFile } from 'node:fs/promises'
import { isDisabledOnlyTitle } from './gojobs-lib.mjs'
import {
  JOBS_FILE, LOG_FILE, HIDE_FILE, QUEUE_FILE, DEDICATED_RE,
  readJsonOr, loadManualIds, removeHidden, isArtMember,
} from './ai-review-lib.mjs'
import { CONFIRMED_FILE, PENDING_FILE } from './hydrogen-gate.mjs'
import { confirmedJobs } from './review-lib.mjs'
import { isPolicyExcludedJob, selectAssociationRoles, textEvidence } from './evidence-lib.mjs'
import { MIXED_RULE_VER } from './mixed-lib.mjs'

export const RESULT_FILE = process.env.HYDROGEN_RESULT_FILE || new URL('./hydrogen-result.json', import.meta.url)
export const MIXED_CACHE_FILE = process.env.CLEANEYE_MIXED_CACHE_FILE || new URL('./cleaneye-mixed-cache.json', import.meta.url)
export const ALIO_MIXED_CACHE_FILE = process.env.MIXED_CACHE_FILE || new URL('./mixed-cache.json', import.meta.url)
export const EVIDENCE_FILE = process.env.EVIDENCE_LEDGER_FILE || new URL('./evidence.json', import.meta.url)
const VERDICTS = new Set(['전용', '아님', '애매', '제외'])
const MILD_ONLY_RE = /경증\s*(?:장애인)?\s*(?:만\s*(?:채용|지원|응시|모집|선발|가능)|(?:으로|에)\s*한정|한정|제한\s*채용)/
const normLen = (s) => String(s ?? '').replace(/\s+/g, '').length
const byEnd = (a, b) => String(a?.end ?? '').localeCompare(String(b?.end ?? ''))

export const applyHydrogenResults = (
  results,
  {
    jobsData,
    confirmedData,
    pendingData,
    hideData,
    logData,
    queueData,
    mixedCacheData,
    alioMixedData = { items: {} },
    evidenceData = { items: {} },
    manualIds = new Set(),
    rules = null,
    today,
    nowIso,
  },
) => {
  const jobs = [...(Array.isArray(jobsData?.items) ? jobsData.items : [])]
  const jobById = new Map(jobs.map((j) => [j.id, j]))
  const confirmed = { ...(confirmedData?.items && !Array.isArray(confirmedData.items) ? confirmedData.items : {}) }
  const pendingMap = new Map((Array.isArray(pendingData?.items) ? pendingData.items : []).map((p) => [p.id, p]))
  const hideItems = [...(Array.isArray(hideData?.items) ? hideData.items : [])]
  const hideIds = new Set(hideItems.map((x) => x.id))
  const log = { ...(logData && typeof logData === 'object' ? logData : {}) }
  const queueItems = [...(Array.isArray(queueData?.items) ? queueData.items : [])]
  const mixedItems = { ...(mixedCacheData?.items && typeof mixedCacheData.items === 'object' ? mixedCacheData.items : {}) }
  const alioMixedItems = { ...(alioMixedData?.items && typeof alioMixedData.items === 'object' ? alioMixedData.items : {}) }
  const ledger = { ...(evidenceData?.items && typeof evidenceData.items === 'object' ? evidenceData.items : {}) }

  // 확정 공고용 변환(review-queue 항목이 jobs.json 에 없을 때)
  const queueConfirmedMap = new Map(
    confirmedJobs({
      items: queueItems.map((q) => {
        const hit = results.find((r) => r.id === q.id && r.verdict === '전용' && normLen(r.quote) >= 4)
        return hit ? { ...q, status: 'confirmed', evidence: hit.quote, evidenceUrl: q.url } : q
      }),
    }).map((j) => [j.id, j]),
  )

  const summary = { confirmed: [], hidden: [], excluded: [], pending: [], downgraded: [] }

  for (const raw of results) {
    if (!raw?.id || !VERDICTS.has(raw.verdict)) continue
    const id = String(raw.id)
    const reason = String(raw.reason ?? '').trim().slice(0, 150)
    const quote = String(raw.quote ?? '').trim().slice(0, 120)
    const pendingItem = pendingMap.get(id)
    const existingJob = jobById.get(id)
    const sourceJob = pendingItem || existingJob || queueItems.find((j) => j.id === id) || mixedItems[id] || {}
    const targetTitle = sourceJob.title || mixedItems[id]?.title || ''
    const targetOrg = sourceJob.org || existingJob?.org || ''
    const targetEnd = pendingItem?.end || existingJob?.end || mixedItems[id]?.end || alioMixedItems[id]?.end || ''
    const probeJob = {
      ...sourceJob, id, org: targetOrg, title: targetTitle, policyQuote: quote,
      ...(Array.isArray(raw.mixedFields) && raw.mixedFields.length ? { mixedFields: raw.mixedFields } : {}),
    }
    const policyExcludedTarget = isPolicyExcludedJob(probeJob) || isArtMember(targetTitle)

    let verdict = raw.verdict
    // 청소·미화·연주단 등 운영 방침 제외 직종은 '전용'/'아님'/'제외' 어느 쪽으로 들어와도 보호 규칙 강등 없이 '제외'로 처리한다.
    if (policyExcludedTarget && (verdict === '제외' || verdict === '아님' || verdict === '전용')) {
      verdict = '제외'
    }
    if (verdict === '전용' && normLen(quote) < 4) {
      verdict = '애매'
      summary.downgraded.push(`${id}(인용문 부족)`)
    }
    if (verdict === '아님') {
      const protectedTitle = DEDICATED_RE.test(targetTitle) || (rules && isDisabledOnlyTitle(targetTitle, rules))
      if (manualIds.has(id) || existingJob?.verified === true || protectedTitle || DEDICATED_RE.test(quote)) {
        verdict = '애매'
        summary.downgraded.push(`${id}(보호 규칙)`)
      }
    }

    log[id] = {
      verdict,
      reason,
      quote,
      title: targetTitle,
      at: nowIso,
      by: 'hydrogen',
      ...(verdict === '제외' ? { policyExcluded: true } : {}),
    }

    if (verdict === '전용') {
      const isMild = raw.mildOnly === true || MILD_ONLY_RE.test(`${quote} ${reason} ${targetTitle}`)
      const rawMixedFields = Array.isArray(raw.mixedFields) && raw.mixedFields.length > 0
        ? raw.mixedFields.map((x) => String(x).trim()).filter(Boolean)
        : null
      const rawDisHires = typeof raw.disabledHires === 'number' && raw.disabledHires > 0
        ? raw.disabledHires
        : (typeof raw.hires === 'number' && raw.hires > 0 ? raw.hires : undefined)
      const rawDisRegion = String(raw.disabledRegion ?? raw.region ?? '').trim()

      let itemToPublish = pendingItem || existingJob || queueConfirmedMap.get(id)
      const prevTotalHires = itemToPublish?.totalHires ?? (itemToPublish?.mixed === true && !itemToPublish?.mixedSliced && typeof itemToPublish?.hires === 'number' ? itemToPublish.hires : undefined)
      const prevTotalRegion = itemToPublish?.totalRegion ?? (itemToPublish?.mixed === true && !itemToPublish?.mixedSliced && itemToPublish?.region ? itemToPublish.region : undefined)

      confirmed[id] = {
        at: today,
        verdict: '전용',
        quote,
        reason,
        org: targetOrg,
        title: targetTitle,
        end: targetEnd,
        ...(isMild ? { mildOnly: true } : {}),
        ...(rawMixedFields ? { mixedFields: rawMixedFields } : {}),
        ...(rawDisHires !== undefined ? { disabledHires: rawDisHires } : {}),
        ...(rawDisRegion ? { disabledRegion: rawDisRegion } : {}),
      }
      if (itemToPublish) {
        const nextItem = { ...itemToPublish }
        delete nextItem.suspect
        if (isMild) nextItem.mildOnly = true
        if (prevTotalHires !== undefined) nextItem.totalHires = prevTotalHires
        if (prevTotalRegion) nextItem.totalRegion = prevTotalRegion
        // 혼합(mixed) 공고 직무 단위 슬라이싱 정보 반영
        if (rawMixedFields) {
          nextItem.mixed = true
          nextItem.mixedFields = rawMixedFields
          nextItem.mixedSliced = true
        }
        if (rawDisHires !== undefined && (nextItem.mixed === true || nextItem.hires == null)) {
          nextItem.disabledHires = rawDisHires
          nextItem.hires = rawDisHires
          if (nextItem.mixed === true) nextItem.mixedSliced = true
        } else if (nextItem.mixed === true && nextItem.disabledHires === undefined && !nextItem.mixedSliced) {
          // 장애인 전형 인원이 불분명한 혼합공고는 전체 모집인원을 hires 에 대신 노출하지 않는다.
          nextItem.hires = null
        }
        if (rawDisRegion && (!nextItem.region || nextItem.mixed === true)) {
          nextItem.disabledRegion = rawDisRegion
          nextItem.region = rawDisRegion
          if (nextItem.mixed === true) nextItem.mixedSliced = true
        }
        // 출구(evidence-gate)와 근거 단일 파이프 직결: 확정 인용문을 공고 데이터에도 기록
        if (quote) {
          if (nextItem.mixed === true) {
            if (!textEvidence(nextItem.mixedEvidence)) {
              nextItem.mixedEvidence = nextItem.mixedEvidence ? `${nextItem.mixedEvidence} / ${quote}`.slice(0, 140) : quote
            }
          } else if (!textEvidence(nextItem.disabledEvidence)) {
            nextItem.disabledEvidence = quote
          }
        }
        itemToPublish = selectAssociationRoles(nextItem)
      }
      if (quote && textEvidence(quote) && ledger[id]?.by !== 'user') {
        ledger[id] = {
          quote,
          ...(itemToPublish?.url ? { url: itemToPublish.url } : {}),
          by: 'hydrogen',
          at: today,
        }
      }
      if (itemToPublish && (!itemToPublish.end || itemToPublish.end >= today)) {
        jobById.set(id, itemToPublish)
      }
      pendingMap.delete(id)
      if (mixedItems[id]) {
        mixedItems[id] = { ...mixedItems[id], state: 'yes', hydrogen: '전용', why: reason || quote, ruleVer: MIXED_RULE_VER }
      }
      if (alioMixedItems[id]) {
        alioMixedItems[id] = { ...alioMixedItems[id], state: 'yes', evidence: alioMixedItems[id].evidence || quote, hydrogen: '전용', ruleVer: MIXED_RULE_VER }
      }
      for (let i = 0; i < queueItems.length; i += 1) {
        if (queueItems[i].id === id) {
          queueItems[i] = { ...queueItems[i], status: 'confirmed', judge: 'hydrogen', judgedAt: nowIso, verdict: '확실', evidence: quote, evidenceUrl: queueItems[i].url }
        }
      }
      summary.confirmed.push(id)
    } else if (verdict === '제외') {
      pendingMap.delete(id)
      jobById.delete(id)
      if (!hideIds.has(id)) {
        hideIds.add(id)
        hideItems.push({ id, title: targetTitle, reason: reason || '운영 방침에 따른 제외 직종', quote, at: nowIso, by: 'hydrogen', policyExcluded: true })
      }
      if (mixedItems[id]) {
        mixedItems[id] = { ...mixedItems[id], state: 'excluded', hydrogen: '제외', excludeKind: 'policy_excluded', why: reason || '운영 방침 제외', ruleVer: MIXED_RULE_VER }
      }
      if (alioMixedItems[id]) {
        alioMixedItems[id] = { ...alioMixedItems[id], state: 'excluded', hydrogen: '제외', excludeKind: 'policy_excluded', ruleVer: MIXED_RULE_VER }
      }
      for (let i = 0; i < queueItems.length; i += 1) {
        if (queueItems[i].id === id) {
          queueItems[i] = { ...queueItems[i], status: 'excluded', judge: 'hydrogen', judgedAt: nowIso, verdict: reason || '운영 방침 제외' }
        }
      }
      summary.excluded.push(id)
    } else if (verdict === '아님') {
      pendingMap.delete(id)
      jobById.delete(id)
      if (!hideIds.has(id)) {
        hideIds.add(id)
        hideItems.push({ id, title: targetTitle, reason, quote, at: nowIso, by: 'hydrogen' })
      }
      if (mixedItems[id]) {
        mixedItems[id] = { ...mixedItems[id], state: 'no', hydrogen: '아님', excludeKind: 'not_disabled', why: reason || quote, ruleVer: MIXED_RULE_VER }
      }
      if (alioMixedItems[id]) {
        alioMixedItems[id] = { ...alioMixedItems[id], state: 'no', hydrogen: '아님', excludeKind: 'not_disabled', ruleVer: MIXED_RULE_VER }
      }
      for (let i = 0; i < queueItems.length; i += 1) {
        if (queueItems[i].id === id) {
          queueItems[i] = { ...queueItems[i], status: 'hidden', judge: 'hydrogen', judgedAt: nowIso, verdict: reason || '일반 채용' }
        }
      }
      summary.hidden.push(id)
    } else {
      if (pendingItem) {
        pendingMap.set(id, { ...pendingItem, hydrogenNote: reason || '애매', checkedOn: today })
      }
      if (mixedItems[id]) {
        mixedItems[id] = { ...mixedItems[id], state: 'review', hydrogen: '애매', why: reason || '애매' }
      }
      for (let i = 0; i < queueItems.length; i += 1) {
        if (queueItems[i].id === id) {
          queueItems[i] = { ...queueItems[i], status: 'pending', judge: 'hydrogen', judgedAt: nowIso, verdict: reason || '확인 필요' }
        }
      }
      summary.pending.push(id)
    }
  }

  // 마감 지난 confirmed/pending 정리
  for (const [k, v] of Object.entries(confirmed)) {
    if (v?.end && v.end < today) delete confirmed[k]
  }
  const nextPending = [...pendingMap.values()].filter((p) => !p.end || p.end >= today).sort(byEnd)
  const nextJobsList = removeHidden({ ...jobsData, items: [...jobById.values()].sort(byEnd) }, hideIds).data.items
  const stamp = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 16).replace('T', ' ')

  return {
    summary,
    jobsData: { ...jobsData, updatedAt: stamp, items: nextJobsList },
    confirmedData: { updatedAt: stamp, items: confirmed },
    pendingData: { updatedAt: stamp, items: nextPending },
    hideData: { items: hideItems },
    logData: log,
    queueData: { ...queueData, lastRunAt: nowIso, items: queueItems },
    mixedCacheData: { ...mixedCacheData, updatedAt: today, items: mixedItems },
    alioMixedData: { ...alioMixedData, updatedAt: today, ruleVer: MIXED_RULE_VER, items: alioMixedItems },
    evidenceData: { ...evidenceData, items: ledger },
  }
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/'))) {
  const dry = process.argv.includes('--dry-run')
  const rawText = await readFile(RESULT_FILE, 'utf8').catch(() => '')
  if (!rawText.trim()) {
    console.log('hydrogen-result.json 이 없습니다. 아무것도 바꾸지 않습니다')
    process.exit(0)
  }
  const m = rawText.match(/\[[\s\S]*\]/)
  if (!m) throw new Error('JSON 배열을 찾지 못했습니다')
  const results = JSON.parse(m[0])
  const today = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10)
  const nowIso = new Date().toISOString()
  const [jobsData, confirmedData, pendingData, hideData, logData, queueData, mixedCacheData, alioMixedData, evidenceData, manualIds, rules] = await Promise.all([
    readJsonOr(JOBS_FILE, { items: [] }),
    readJsonOr(CONFIRMED_FILE, { items: {} }),
    readJsonOr(PENDING_FILE, { items: [] }),
    readJsonOr(HIDE_FILE, { items: [] }),
    readJsonOr(LOG_FILE, {}),
    readJsonOr(QUEUE_FILE, { lastRunAt: null, items: [] }),
    readJsonOr(MIXED_CACHE_FILE, { items: {} }),
    readJsonOr(ALIO_MIXED_CACHE_FILE, { items: {} }),
    readJsonOr(EVIDENCE_FILE, { note: '근거 장부. by: page · code · hydrogen · user. quote 는 원문 글자 그대로.', items: {} }),
    loadManualIds(),
    readJsonOr(new URL('./keywords.json', import.meta.url), null),
  ])
  const out = applyHydrogenResults(results, {
    jobsData,
    confirmedData,
    pendingData,
    hideData,
    logData,
    queueData,
    mixedCacheData,
    alioMixedData,
    evidenceData,
    manualIds,
    rules,
    today,
    nowIso,
  })
  console.log(
    `하이드로젠 적용: 확정 ${out.summary.confirmed.length}건, 숨김 ${out.summary.hidden.length}건, 정책제외 ${out.summary.excluded.length}건, 대기 ${out.summary.pending.length}건${out.summary.downgraded.length ? ` (보호/보류 전환: ${out.summary.downgraded.join(', ')})` : ''}`,
  )
  if (!dry) {
    const save = (f, d, sp = 2) => writeFile(f, `${JSON.stringify(d, null, sp)}\n`)
    await Promise.all([
      save(JOBS_FILE, out.jobsData),
      save(CONFIRMED_FILE, out.confirmedData),
      save(PENDING_FILE, out.pendingData),
      save(HIDE_FILE, out.hideData),
      save(LOG_FILE, out.logData),
      save(QUEUE_FILE, out.queueData),
      save(MIXED_CACHE_FILE, out.mixedCacheData),
      save(ALIO_MIXED_CACHE_FILE, out.alioMixedData, 1),
      save(EVIDENCE_FILE, out.evidenceData),
    ])
  }
}
