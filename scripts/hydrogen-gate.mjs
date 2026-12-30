// 하이드로젠 사전 컨펌 게이트(12-22): 하이드로젠이 '전용'으로 확인하기 전에는 새 공고가 public/data/jobs.json 으로 나가지 않게 막는다.
// 기존 확인 공고(hydrogen-confirmed.json) · 수동 확정(mixed-manual.json) · 기존 verified 공고만 게시하고, 새 공고는 hydrogen-pending.json 에 보관한다.
import { activeCrossHoldIds, isExcludedRecruitment, selectAssociationRoles } from './evidence-lib.mjs'
import { readFile, writeFile } from 'node:fs/promises'
import { loadHideIds, loadManualIds, readJsonOr } from './ai-review-lib.mjs'

export const CONFIRMED_FILE = process.env.HYDROGEN_CONFIRMED_FILE || new URL('./hydrogen-confirmed.json', import.meta.url)
export const PENDING_FILE = process.env.HYDROGEN_PENDING_FILE || new URL('./hydrogen-pending.json', import.meta.url)
export const JOBS_FILE = process.env.HYDROGEN_JOBS_FILE || new URL('../public/data/jobs.json', import.meta.url)
export const CROSS_HOLD_FILE = process.env.CROSS_REVIEW_HOLD_FILE || new URL('./cross-review-holds.json', import.meta.url)

export const loadConfirmedMeta = async (file = CONFIRMED_FILE) => {
  const c = await readJsonOr(file, { items: {} })
  const items = c && typeof c.items === 'object' && !Array.isArray(c.items) ? c.items : {}
  const confirmedIds = new Set(Object.keys(items))
  const mildIds = new Set(Object.entries(items).filter(([, v]) => v?.mildOnly === true).map(([k]) => k))
  return { confirmedIds, mildIds }
}

export const loadConfirmedIds = async (file = CONFIRMED_FILE) => (await loadConfirmedMeta(file)).confirmedIds

const byEnd = (a, b) => String(a?.end ?? '').localeCompare(String(b?.end ?? ''))

export const gateItems = (
  candidateItems,
  {
    confirmedIds = new Set(),
    mildIds = new Set(),
    manualIds = new Set(),
    hideIds = new Set(),
    crossHoldIds = new Set(),
    extraConfirmedIds = new Set(),
    existingPending = [],
    today = '',
  } = {},
) => {
  const published = []
  const pendingMap = new Map()

  for (const p of Array.isArray(existingPending) ? existingPending : []) {
    if (!p?.id || hideIds.has(p.id) || crossHoldIds.has(p.id) || isExcludedRecruitment(p)) continue
    if (confirmedIds.has(p.id) || manualIds.has(p.id) || extraConfirmedIds.has(p.id)) continue
    if (today && p.end && p.end < today) continue
    pendingMap.set(p.id, p)
  }

  let newlyHeld = 0
  for (const j of Array.isArray(candidateItems) ? candidateItems : []) {
    if (!j?.id || hideIds.has(j.id) || crossHoldIds.has(j.id)) continue
    if (isExcludedRecruitment(j)) {
      pendingMap.delete(j.id)
      continue
    }
    if (confirmedIds.has(j.id) || manualIds.has(j.id) || extraConfirmedIds.has(j.id)) {
      published.push(mildIds.has(j.id) && j.mildOnly !== true ? { ...j, mildOnly: true } : j)
    } else if (!today || !j.end || j.end >= today) {
      if (!pendingMap.has(j.id)) newlyHeld += 1
      pendingMap.set(j.id, j)
    }
  }

  published.sort(byEnd)
  const pending = [...pendingMap.values()].sort(byEnd)
  return { published: published.map(selectAssociationRoles), pending, newlyHeld }
}

export const applyHydrogenGate = async (
  candidateItems,
  {
    today,
    dry = false,
    confirmedFile = CONFIRMED_FILE,
    pendingFile = PENDING_FILE,
    jobsFile = JOBS_FILE,
    crossHoldFile = CROSS_HOLD_FILE,
    manualIds: manualOverride,
    hideIds: hideOverride,
    crossHoldIds: crossHoldOverride,
  } = {},
) => {
  const [{ confirmedIds, mildIds }, manualIds, hideIds, pendingData, curJobs, crossHoldsRaw] = await Promise.all([
    loadConfirmedMeta(confirmedFile),
    manualOverride ?? loadManualIds(),
    hideOverride ?? loadHideIds(),
    readJsonOr(pendingFile, { items: [] }),
    readJsonOr(jobsFile, { items: [] }),
    crossHoldOverride ? null : readJsonOr(crossHoldFile, { items: {} }),
  ])
  const crossHoldIds = crossHoldOverride ?? activeCrossHoldIds(crossHoldsRaw, today)
  const extraConfirmedIds = new Set(
    (Array.isArray(curJobs?.items) ? curJobs.items : []).filter((j) => j?.verified === true && j?.id && !crossHoldIds.has(j.id)).map((j) => j.id),
  )
  const res = gateItems(candidateItems, {
    confirmedIds,
    mildIds,
    manualIds,
    hideIds,
    crossHoldIds,
    extraConfirmedIds,
    existingPending: pendingData?.items ?? [],
    today,
  })
  if (!dry) {
    const prevItems = Array.isArray(pendingData?.items) ? pendingData.items : []
    if (JSON.stringify(res.pending) !== JSON.stringify(prevItems)) {
      const stamp = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 16).replace('T', ' ')
      await writeFile(pendingFile, `${JSON.stringify({ updatedAt: stamp, items: res.pending }, null, 2)}\n`)
    }
  }
  return res
}
