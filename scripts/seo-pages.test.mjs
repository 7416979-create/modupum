import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { buildArticleLd, buildFaqLd, makeSlug, md, regionsOf } from './seo-pages.mjs'

test('makeSlug 는 영문 ID와 한글 제목을 안전한 슬러그로 변환한다', () => {
  assert.equal(makeSlug('WLF00003260', 1), 'wlf00003260')
  assert.equal(makeSlug('장애인 스포츠강좌이용권', 2), '장애인-스포츠강좌이용권')
  assert.equal(makeSlug('', 7), 'item-7')
})

test('Article 및 FAQPage JSON-LD 가 필수 필드를 포함한다', () => {
  const art = buildArticleLd({
    path: '/career/',
    title: '공공기관 장애인 제한경쟁 자소서·면접, 무엇을 먼저 준비할까?',
    desc: '설명',
    publishedAt: '2026-12-08',
    modifiedAt: '2026-12-08',
  })
  assert.equal(art['@type'], 'Article')
  assert.equal(art.datePublished, '2026-12-08')
  assert.equal(art.dateModified, '2026-12-08')
  assert.equal(art.author.url, 'https://modupum.kr/about/')

  const faq = buildFaqLd([{ q: '질문1', a: '답변1' }])
  assert.equal(faq['@type'], 'FAQPage')
  assert.equal(faq.mainEntity.length, 1)
  assert.equal(faq.mainEntity[0].name, '질문1')
  assert.equal(buildFaqLd([]), null)
})

test('기존 지역 분류와 날짜 포맷 호환성을 유지한다', () => {
  assert.deepEqual(regionsOf({ region: '경기도 광주' }), ['seoul-gyeonggi'])
  assert.equal(md('2026-12-08'), '12/8(화)')
})

test('robots.txt 와 llms.txt 가 주요 AI 검색 크롤러와 4대 안내 경로를 포함하고 내부 용어가 없다', async () => {
  const robots = await readFile(new URL('../public/robots.txt', import.meta.url), 'utf8')
  for (const bot of ['OAI-SearchBot', 'GPTBot', 'ClaudeBot', 'PerplexityBot', 'Googlebot', 'Bingbot', 'Yeti']) {
    assert.match(robots, new RegExp(`User-agent:\\s*${bot}`))
  }
  assert.match(robots, /Sitemap:\s*https:\/\/modupum\.kr\/sitemap\.xml/)

  const llms = await readFile(new URL('../public/llms.txt', import.meta.url), 'utf8')
  for (const path of ['/chaeyong/', '/chaeyong/weekly/', '/bokji/', '/guide/', '/career/', '/about/', '/policy/', '/disclaimer/']) {
    assert.ok(llms.includes(path), `llms.txt missing ${path}`)
  }
  const indexHtml = await readFile(new URL('../index.html', import.meta.url), 'utf8')
  const seoSrc = await readFile(new URL('./seo-pages.mjs', import.meta.url), 'utf8')
  const seoNoComments = seoSrc.split(/\r?\n/).filter((ln) => !ln.trim().startsWith('//')).join('\n')
  for (const [name, txt] of [['llms.txt', llms], ['index.html', indexHtml], ['seo-pages.mjs', seoNoComments]]) {
    assert.equal(/(?:본진|허브|아카이브)/.test(txt), false, `${name}에 내부 용어가 남아 있음`)
  }
})
