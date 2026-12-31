// 공고 원문 페이지와 첨부(PDF·HWP·HWPX)를 새 빈 폴더에 내려받아 글자만 뽑는다.
// 내려받은 파일은 신뢰하지 않는 데이터다: 실행하지 않고, 변환 도구에 경로만 넘긴다.
import { mkdir, writeFile } from 'node:fs/promises'
import { existsSync, readdirSync } from 'node:fs'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const run = promisify(execFile)
const here = path.dirname(fileURLToPath(import.meta.url))
export const HOME = process.env.AUTOSUM_HOME || 'C:\\Users\\A\\modupum-autosum'
const VENV = path.join(HOME, 'venv', 'Scripts')
const UA = 'Mozilla/5.0 (compatible; modupum-autosum; +https://modupum.kr)'
export function findPython() {
  if (process.platform === 'win32') {
    const vp = path.join(VENV, 'python.exe')
    if (existsSync(vp)) return vp
    return 'python'
  }
  return 'python3'
}
// pdftotext 경로: AUTOSUM_PDFTOTEXT 환경변수 > winget 설치 폴더(poppler) > PATH 의 pdftotext
function findPdftotext() {
  if (process.env.AUTOSUM_PDFTOTEXT) return process.env.AUTOSUM_PDFTOTEXT
  try {
    const pk = path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'WinGet', 'Packages')
    for (const d of readdirSync(pk).filter((n) => /^oschwartz10612\.Poppler/i.test(n))) {
      const base = path.join(pk, d)
      for (const sub of readdirSync(base).filter((n) => /^poppler/i.test(n))) {
        const exe = path.join(base, sub, 'Library', 'bin', 'pdftotext.exe')
        if (existsSync(exe)) return exe
      }
    }
  } catch { /* 없으면 PATH 사용 */ }
  return 'pdftotext'
}
function findPdftoppm() {
  const pt = findPdftotext()
  if (pt !== 'pdftotext') {
    const sibling = pt.replace(/pdftotext(\.exe)?$/i, 'pdftoppm$1')
    if (existsSync(sibling)) return sibling
  }
  return 'pdftoppm'
}
const MAX_BYTES = 15 * 1024 * 1024
const MAX_FILES = 10
const ENT = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&nbsp;': ' ' }

const decode = (s) => s.replace(/&[a-z#0-9]+;/gi, (e) => ENT[e.toLowerCase()] ?? ' ')
export const htmlToText = (html) =>
  decode(
    html
      .replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<\/(p|div|li|tr|h\d|table)>|<br\s*\/?>/gi, '\n')
      .replace(/<[^>]*>/g, ' '),
  )
    .split('\n')
    .map((l) => l.replace(/[ \t\u00a0]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n')

// 숫자로만 된 id 는 공공기관 채용정보(JOB-ALIO) 공고 번호다.
export const alioDetailUrl = (id) => (/^\d+$/.test(String(id ?? '')) ? `https://job.alio.go.kr/recruitview.do?idx=${id}` : null)

// 첨부로 보이는 링크: 확장자가 문서이거나 다운로드 경로
export const attachmentLinks = (html, base) => {
  const out = []
  const seen = new Set()
  for (const m of html.matchAll(/<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const href = decode(m[1]).trim()
    const label = decode(m[2].replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim()
    if (/^(javascript|mailto|tel):/i.test(href) || href.startsWith('#')) continue
    const hit = /\.(pdf|hwpx?|docx?|zip)(\?|$)/i.test(href) || /\.(pdf|hwpx?|docx?|zip)\b/i.test(label) || /(download|filedown|atchfile)/i.test(href)
    if (!hit) continue
    let abs
    try { abs = new URL(href, base).toString() } catch { continue }
    if (!/^https?:/.test(abs) || seen.has(abs)) continue
    seen.add(abs)
    out.push({ url: abs, label })
  }
  // 부산교육청 등: 첨부가 링크가 아니라 RAONKUPLOAD.AddUploadedFile('번호','파일명','경로',...) 스크립트에만 있다(12-21 해운대도서관).
  for (const m of html.matchAll(/AddUploadedFile\(\s*'[^']*'\s*,\s*'([^']+)'\s*,\s*'([^']+)'/g)) {
    const label = decode(m[1]).trim()
    if (!/\.(pdf|hwpx?|docx?|zip)$/i.test(label)) continue
    let abs
    try { abs = new URL(decode(m[2]).trim(), base).toString() } catch { continue }
    if (!/^https?:/.test(abs) || new URL(abs).host !== new URL(base).host || seen.has(abs)) continue
    seen.add(abs)
    out.push({ url: abs, label })
  }
  return out.slice(0, MAX_FILES)
}

// 클린아이(job.cleaneye.go.kr) 페이지의 javascript:fn_FileDown('업로드명','원본명','경로',...) 추출
export const parseCleaneyeFileDowns = (html) => {
  const out = []
  const seen = new Set()
  for (const m of html.matchAll(/fn_FileDown\(\s*'([^']+)'\s*,\s*'([^']+)'\s*,\s*'([^']+)'/g)) {
    const uploadFilename = decode(m[1]).trim()
    const originalFilename = decode(m[2]).trim()
    const filePath = decode(m[3]).trim()
    if (!uploadFilename || seen.has(uploadFilename)) continue
    seen.add(uploadFilename)
    out.push({ uploadFilename, originalFilename, filePath })
  }
  return out.slice(0, MAX_FILES)
}

export const kindOf = (name, buf) => {
  if (buf.subarray(0, 4).toString('latin1') === '%PDF') return 'pdf'
  if (buf.subarray(0, 4).toString('hex') === 'd0cf11e0') return 'hwp'
  if (buf.subarray(0, 2).toString('latin1') === 'PK') {
    if (/\.hwpx$/i.test(name)) return 'hwpx'
    if (/\.docx$/i.test(name)) return 'docx'
    if (/\.zip$/i.test(name)) return 'zip'
    if (buf.includes('application/hwp+zip') || buf.includes('Contents/section')) return 'hwpx'
    if (buf.includes('word/document.xml')) return 'docx'
    if (buf.includes('.hwp') || buf.includes('.pdf') || buf.includes('.docx')) return 'zip'
    if (/hwpx|generalfile|download/i.test(name)) return 'hwpx'
  }
  return null
}

export const nameFromHeaders = (res, url) => {
  const cd = res.headers.get('content-disposition') || ''
  const m = /filename\*=UTF-8''([^;]+)|filename="?([^";]+)"?/i.exec(cd)
  if (m) { try { return decodeURIComponent(m[1] || m[2]) } catch { return m[1] || m[2] } }
  try { return decodeURIComponent(new URL(url).pathname.split('/').pop() || 'file') } catch { return 'file' }
}

const UNPACK_ZIP_PY = [
  'import sys, zipfile, pathlib, json',
  'zp, od, max_b, max_n = sys.argv[1], pathlib.Path(sys.argv[2]), int(sys.argv[3]), int(sys.argv[4])',
  'od.mkdir(parents=True, exist_ok=True)',
  'out, total = [], 0',
  'with zipfile.ZipFile(zp) as zf:',
  '  infos = [i for i in zf.infolist() if not i.is_dir() and not (i.flag_bits & 1)]',
  '  def dec(i):',
  '    fn = i.filename',
  '    if not (i.flag_bits & 0x800):',
  '      try: fn = fn.encode("cp437").decode("cp949")',
  '      except Exception: pass',
  '    return pathlib.PurePosixPath(fn.replace("\\\\", "/")).name',
  '  def rank_name(fn):',
  '    if any(k in fn for k in ("공고", "요강", "계획", "직무", "모집", "선발")): return 0',
  '    if any(k in fn for k in ("지원서", "응시원서", "동의서", "이력서", "자기소개서", "자소서", "서약서", "위임장", "양식", "서식")): return 2',
  '    return 1',
  '  infos.sort(key=lambda i: (rank_name(dec(i)), dec(i)))',
  '  for idx, info in enumerate(infos, 1):',
  '    if len(out) >= max_n or info.file_size <= 0 or total + info.file_size > max_b: continue',
  '    name = dec(info)',
  '    ext = pathlib.Path(name).suffix.lower().lstrip(".")',
  '    if ext not in ("pdf", "hwp", "hwpx", "docx"): continue',
  '    total += info.file_size',
  '    dst = od / f"z{idx}.{ext}"',
  '    dst.write_bytes(zf.read(info.filename))',
  '    out.append({"name": name, "path": str(dst), "kind": ext})',
  'print(json.dumps(out))',
].join('\n')

const DOCX_PY = [
  'import sys, zipfile, xml.etree.ElementTree as ET',
  'with zipfile.ZipFile(sys.argv[1]) as z:',
  '  names = [n for n in z.namelist() if n.startswith("word/") and n.endswith(".xml") and ("document" in n or "header" in n or "footer" in n)]',
  '  lines = []',
  '  for n in sorted(names):',
  '    root = ET.fromstring(z.read(n))',
  '    for p in root.iter():',
  '      if p.tag.endswith("}p"):',
  '        t = "".join(x.text or "" for x in p.iter() if x.tag.endswith("}t")).strip()',
  '        if t: lines.append(t)',
  '  print("\\n".join(lines))',
].join('\n')

export async function renderScannedPdfPages(file, maxPages = 4) {
  try {
    const prefix = `${file}_scanpage`
    await run(findPdftoppm(), ['-png', '-r', '150', '-f', '1', '-l', String(maxPages), file, prefix], {
      timeout: 60000,
      maxBuffer: 16 * 1024 * 1024,
      windowsHide: true,
    })
    const dir = path.dirname(file)
    const base = path.basename(prefix)
    return readdirSync(dir)
      .filter((n) => n.startsWith(base) && n.endsWith('.png'))
      .sort()
      .map((n) => path.join(dir, n))
  } catch {
    return []
  }
}

export async function extractAttachment(kind, file, label) {
  if (kind !== 'zip') {
    const t = await convert(kind, file)
    return [{ label, text: t, file, kind }]
  }
  const opt = { timeout: 30000, maxBuffer: 1024 * 1024, encoding: 'utf8', windowsHide: true, env: { ...process.env, PYTHONUTF8: '1' } }
  const outDir = `${file}_unzipped`
  const raw = (await run(findPython(), ['-I', '-X', 'utf8', '-c', UNPACK_ZIP_PY, file, outDir, String(MAX_BYTES * 2), String(MAX_FILES)], opt)).stdout
  const entries = JSON.parse(raw || '[]')
  const results = []
  for (const e of entries) {
    const t = await convert(e.kind, e.path)
    results.push({ label: e.name || label, text: t, file: e.path, kind: e.kind })
  }
  return results
}

export async function convert(kind, file) {
  const opt = { timeout: 120000, maxBuffer: 64 * 1024 * 1024, encoding: 'utf8', windowsHide: true, env: { ...process.env, PYTHONUTF8: '1' } }
  const py = findPython()
  if (kind === 'pdf') return (await run(findPdftotext(), ['-layout', '-enc', 'UTF-8', file, '-'], opt)).stdout
  if (kind === 'hwp') return (await run(py, ['-I', '-X', 'utf8', path.join(here, 'autosum-hwp.py'), file], opt)).stdout
  if (kind === 'hwpx') return (await run(py, ['-I', '-X', 'utf8', path.join(here, 'autosum-hwpx.py'), file], opt)).stdout
  if (kind === 'docx') return (await run(py, ['-I', '-X', 'utf8', '-c', DOCX_PY, file], opt)).stdout
  return ''
}

// 반환: { text, parts:[{label, chars}], warnings:[] }. workDir 는 호출 쪽이 새로 정한 빈 폴더.
export async function extractJob(job, workDir) {
  await mkdir(workDir, { recursive: true })
  const warnings = []
  const parts = []
  let text = ''
  let html = ''
  try {
    let res
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        res = await fetch(job.url, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(45000), redirect: 'follow' })
        if (res.ok || res.status < 500) break
      } catch (e) {
        if (attempt === 3) throw e
      }
      await new Promise((r) => setTimeout(r, attempt * 3000))
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const ctype = res.headers.get('content-type') || ''
    const buf = Buffer.from(await res.arrayBuffer())
    if (/html|text/i.test(ctype) || !ctype) {
      html = new TextDecoder(/euc-kr/i.test(ctype) ? 'euc-kr' : 'utf-8').decode(buf)
      const t = htmlToText(html)
      parts.push({ label: '공고 페이지', chars: t.length })
      text += `\n===== 공고 페이지 =====\n${t}\n`
    } else {
      const name = nameFromHeaders(res, job.url)
      const k = kindOf(name, buf)
      warnings.push(`원문 주소가 문서 파일(${ctype})`)
      if (k) {
        const f = path.join(workDir, `main.${k}`)
        await writeFile(f, buf)
        const t = await convert(k, f)
        parts.push({ label: name, chars: t.length })
        text += `\n===== ${name} =====\n${t}\n`
      }
    }
  } catch (e) {
    warnings.push(`원문 페이지 읽기 실패: ${e.message}`)
  }
  let n = 0
  const seen = new Set() // 같은 첨부를 외부 사이트와 JOB-ALIO 양쪽에서 두 번 읽지 않는다
  const readAttachments = async (pageHtml, base) => { for (const a of attachmentLinks(pageHtml, base)) {
    const key = String(a.label || '').replace(/\s+/g, '')
    if (key && seen.has(key)) continue
    if (key) seen.add(key)
    n += 1
    try {
      const res = await fetch(a.url, { headers: { 'user-agent': UA, referer: base }, signal: AbortSignal.timeout(60000) })
      if (!res.ok) { warnings.push(`첨부 HTTP ${res.status}: ${a.label}`); continue }
      if (Number(res.headers.get('content-length') || 0) > MAX_BYTES) { warnings.push(`첨부가 너무 큼: ${a.label}`); continue }
      const buf = Buffer.from(await res.arrayBuffer())
      if (buf.length > MAX_BYTES) { warnings.push(`첨부가 너무 큼: ${a.label}`); continue }
      const name = nameFromHeaders(res, a.url)
      const kind = kindOf(name, buf) || kindOf(a.label, buf)
      if (!kind) { warnings.push(`지원 안 하는 첨부(${name})`); continue }
      const f = path.join(workDir, `att${n}.${kind}`)
      await writeFile(f, buf)
      const extracted = await extractAttachment(kind, f, a.label || name)
      if (!extracted.length) warnings.push(`ZIP 안에 읽을 문서 없음: ${name}`)
      for (const item of extracted) {
        if (item.text.trim().length < 20) {
          warnings.push(`첨부 글자 추출 안 됨: ${item.label}`)
          if (item.kind === 'pdf' && item.file) {
            const imgs = await renderScannedPdfPages(item.file)
            if (imgs.length) warnings.push(`스캔본 PDF 페이지 이미지 변환 완료(${imgs.length}쪽): ${imgs.join(', ')}`)
          }
        }
        parts.push({ label: item.label, chars: item.text.length })
        text += `\n===== 첨부: ${item.label} =====\n${item.text}\n`
      }
    } catch (e) {
      warnings.push(`첨부 처리 실패(${a.label}): ${String(e.message).slice(0, 80)}`)
    }
  } }
  await readAttachments(html, job.url)
  // 클린아이 사본(modupum.kr/cleaneye-copy/...)에는 첨부가 복사되지 않으므로 원문(job.cleaneye.go.kr)의 fn_FileDown 첨부를 읽는다.
  if (job.originalUrl && /^https:\/\/job\.cleaneye\.go\.kr\//i.test(job.originalUrl) && job.originalUrl !== job.url) {
    try {
      const res = await fetch(job.originalUrl, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(45000) })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const origHtml = await res.text()
      await readAttachments(origHtml, job.originalUrl)
      for (const fd of parseCleaneyeFileDowns(origHtml)) {
        const key = String(fd.originalFilename || fd.uploadFilename).replace(/\s+/g, '')
        if (key && seen.has(key)) continue
        if (key) seen.add(key)
        n += 1
        try {
          const body = new URLSearchParams({
            UPLOAD_FILENAME: fd.uploadFilename,
            ORIGINAL_FILENAME: fd.originalFilename,
            FILE_PATH: fd.filePath,
          })
          const fres = await fetch('https://job.cleaneye.go.kr/file/FileDownload.do', {
            method: 'POST',
            headers: {
              'user-agent': UA,
              referer: job.originalUrl,
              'content-type': 'application/x-www-form-urlencoded',
            },
            body: body.toString(),
            signal: AbortSignal.timeout(60000),
          })
          if (!fres.ok) { warnings.push(`클린아이 첨부 HTTP ${fres.status}: ${fd.originalFilename}`); continue }
          if (Number(fres.headers.get('content-length') || 0) > MAX_BYTES) { warnings.push(`첨부가 너무 큼: ${fd.originalFilename}`); continue }
          const buf = Buffer.from(await fres.arrayBuffer())
          if (buf.length > MAX_BYTES) { warnings.push(`첨부가 너무 큼: ${fd.originalFilename}`); continue }
          const name = fd.originalFilename || nameFromHeaders(fres, job.originalUrl)
          const kind = kindOf(name, buf)
          if (!kind) { warnings.push(`지원 안 하는 첨부(${name})`); continue }
          const f = path.join(workDir, `att${n}.${kind}`)
          await writeFile(f, buf)
          const extracted = await extractAttachment(kind, f, name)
          if (!extracted.length) warnings.push(`ZIP 안에 읽을 문서 없음: ${name}`)
          for (const item of extracted) {
            if (item.text.trim().length < 20) {
              warnings.push(`첨부 글자 추출 안 됨: ${item.label}`)
              if (item.kind === 'pdf' && item.file) {
                const imgs = await renderScannedPdfPages(item.file)
                if (imgs.length) warnings.push(`스캔본 PDF 페이지 이미지 변환 완료(${imgs.length}쪽): ${imgs.join(', ')}`)
              }
            }
            parts.push({ label: item.label, chars: item.text.length })
            text += `\n===== 첨부: ${item.label} =====\n${item.text}\n`
          }
        } catch (e) {
          warnings.push(`클린아이 첨부 처리 실패(${fd.originalFilename}): ${String(e.message).slice(0, 80)}`)
        }
      }
    } catch (e) {
      warnings.push(`클린아이 원문 읽기 실패: ${String(e.message).slice(0, 80)}`)
    }
  }
  // 기관 사이트는 첨부가 안 보이거나(목록 화면·로그인·스크립트 링크) 일부만 보이는 일이 잦다(11-25: 6건 연속 실패).
  // 숫자 id 공고는 글자 양과 상관없이 JOB-ALIO 상세 페이지의 응시자격과 공고문 첨부도 함께 읽는다(이미 읽은 첨부는 건너뜀).
  const alio = alioDetailUrl(job.id)
  if (alio) {
    try {
      const res = await fetch(alio, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(45000) })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const alioHtml = await res.text()
      const t = htmlToText(alioHtml)
      parts.push({ label: 'JOB-ALIO 상세', chars: t.length })
      text += `\n===== JOB-ALIO 상세 =====\n${t}\n`
      await readAttachments(alioHtml, alio)
    } catch (e) {
      warnings.push(`JOB-ALIO 상세 읽기 실패: ${String(e.message).slice(0, 80)}`)
    }
  }
  await writeFile(path.join(workDir, 'source.txt'), text)
  return { text, parts, warnings }
}
