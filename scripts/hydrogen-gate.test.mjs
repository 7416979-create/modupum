import test from 'node:test'
import assert from 'node:assert/strict'
import { gateItems } from './hydrogen-gate.mjs'
import { applyHydrogenResults } from './hydrogen-apply.mjs'

test('gateItems: 하이드로젠 컨펌 전 새 공고는 jobs.json 에서 보류하고 pending 으로 보낸다', () => {
  const res = gateItems(
    [
      { id: 'old-1', title: '기존 공고', end: '2026-12-30' },
      { id: 'new-1', title: '새 공고(미컨펌)', end: '2026-12-29' },
      { id: 'hid-1', title: '숨김 공고', end: '2026-12-29' },
    ],
    {
      confirmedIds: new Set(['old-1']),
      hideIds: new Set(['hid-1']),
      existingPending: [{ id: 'other-1', title: '다른 수집기 대기', end: '2026-12-28' }],
      today: '2026-12-22',
    },
  )
  assert.deepEqual(res.published.map((x) => x.id), ['old-1'])
  assert.deepEqual(res.pending.map((x) => x.id), ['other-1', 'new-1'])
})

test('applyHydrogenResults: 인용문 있는 전용만 jobs.json 에 올리고 아님은 숨긴다', () => {
  const out = applyHydrogenResults(
    [
      { id: 'p-1', verdict: '전용', quote: '장애인 제한경쟁 1명 모집', reason: '제한경쟁 명시' },
      { id: 'p-2', verdict: '전용', quote: '짧음', reason: '근거 짧음' },
      { id: 'p-3', verdict: '아님', quote: '일반 채용, 장애인 가점 5%', reason: '가점만 있음' },
      { id: 'p-4', verdict: '전용', mildOnly: true, quote: '[경증장애인만 채용] 이메일 접수', reason: '경증 전용' },
    ],
    {
      jobsData: { items: [{ id: 'keep-1', title: '유지', end: '2026-12-30' }] },
      confirmedData: { items: {} },
      pendingData: {
        items: [
          { id: 'p-1', title: '공고1', org: '기관1', end: '2026-12-28' },
          { id: 'p-2', title: '공고2', org: '기관2', end: '2026-12-29' },
          { id: 'p-3', title: '공고3', org: '기관3', end: '2026-12-27' },
          { id: 'p-4', title: '공고4', org: '기관4', end: '2026-12-31' },
        ],
      },
      hideData: { items: [] },
      logData: {},
      queueData: { items: [] },
      mixedCacheData: { items: {} },
      today: '2026-12-22',
      nowIso: '2026-12-22T01:28:00.000Z',
    },
  )
  assert.deepEqual(out.jobsData.items.map((x) => x.id), ['p-1', 'keep-1', 'p-4'])
  assert.equal(out.jobsData.items.find((x) => x.id === 'p-4').mildOnly, true)
  assert.ok(out.confirmedData.items['p-1'])
  assert.deepEqual(out.pendingData.items.map((x) => x.id), ['p-2'])
  assert.deepEqual(out.hideData.items.map((x) => x.id), ['p-3'])
})
