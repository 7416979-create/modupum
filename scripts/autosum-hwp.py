# HWP5 에서 표 안 글자까지 뽑는다(hwp5html -> hwp5proc xml -> hwp5txt).
# 사용: <venv>\python autosum-hwp.py <파일>   (일반 python -I 은 venv 패키지를 못 찾으므로 venv 의 python 으로 실행)
import sys, os, re, subprocess, tempfile, html
import xml.etree.ElementTree as ET

sys.stdout.reconfigure(encoding='utf8')
f = sys.argv[1]
scripts = os.path.dirname(sys.executable)
env = dict(os.environ, PYTHONUTF8='1')


def run_bounded(cmd, timeout_s):
    p = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env)
    try:
        out, err = p.communicate(timeout=timeout_s)
        return p.returncode, out, err
    except subprocess.TimeoutExpired:
        p.kill()
        p.communicate()
        raise


def extract_via_html():
    d = tempfile.mkdtemp(prefix='hwp_')
    out = os.path.join(d, 'o')
    rc, _, _ = run_bounded([os.path.join(scripts, 'hwp5html.exe'), '--output', out, f], 20)
    if rc != 0:
        raise RuntimeError('hwp5html failed')
    x = open(os.path.join(out, 'index.xhtml'), encoding='utf8').read()
    x = re.sub(r'<style[\s\S]*?</style>', '', x)
    x = re.sub(r'</(p|tr|div|h\d|li)>|<br\s*/?>', '\n', x)
    x = re.sub(r'</t[dh]>', ' | ', x)
    x = html.unescape(re.sub(r'<[^>]+>', '', x))
    x = '\n'.join(re.sub(r'[ \t\xa0]+', ' ', l).strip() for l in x.split('\n'))
    x = re.sub(r'\n{3,}', '\n\n', x)
    if len(x.strip()) < 50:
        raise RuntimeError('too short')
    return x


def extract_via_xml():
    rc, out_b, _ = run_bounded([os.path.join(scripts, 'hwp5proc.exe'), 'xml', f], 45)
    if rc != 0 or not out_b:
        raise RuntimeError('hwp5proc xml failed')
    root = ET.fromstring(out_b)
    out = []

    def walk(el):
        tag = el.tag.split('}')[-1]
        if tag == 'Text':
            if el.text:
                out.append(el.text)
            return
        if tag == 'TableCell':
            before = len(out)
            for ch in el:
                walk(ch)
            cell_txt = re.sub(r'[ \t\xa0\r\n]+', ' ', ''.join(out[before:])).strip()
            del out[before:]
            if cell_txt:
                out.append(cell_txt + ' | ')
            return
        if tag == 'TableRow':
            for ch in el:
                walk(ch)
            out.append('\n')
            return
        if tag == 'Paragraph':
            before = len(out)
            for ch in el:
                walk(ch)
            if len(out) > before:
                out.append('\n')
            return
        for ch in el:
            walk(ch)

    bt = root.find('BodyText')
    walk(bt if bt is not None else root)
    txt = ''.join(out)
    txt = '\n'.join(re.sub(r'[ \t\xa0]+', ' ', l).strip() for l in txt.split('\n'))
    txt = re.sub(r'\n{3,}', '\n\n', txt).strip()
    if len(txt) < 50:
        raise RuntimeError('xml too short')
    return txt


for extractor in (extract_via_html, extract_via_xml):
    try:
        print(extractor())
        sys.exit(0)
    except Exception:
        pass

r = subprocess.run([os.path.join(scripts, 'hwp5txt.exe'), f], capture_output=True, timeout=30, env=env)
sys.stdout.write(r.stdout.decode('utf8', 'ignore'))
