const el = id => document.getElementById(id);
const action = el('action');
const toggle = el('toggle');
let playing = false, holding = false, score = 0, bag = 0, best = 0;
let endAt, wakeAt, startHold, frame, pointer, key;
try { best = Number(localStorage.getItem('modupum-pearl-best')) || 0; } catch {}
el('best').textContent = best;

function sleep(now) {
  wakeAt = now + 1700 + Math.random() * 2200;
}
function release(bank) {
  if (!holding) return;
  if (bank) {
    score += bag;
    el('score').textContent = score;
    el('message').textContent = bag + '점을 챙겼어요.';
  }
  holding = false;
  bag = 0;
  el('bag').textContent = 0;
  action.textContent = toggle.checked ? '눌러서 줍기' : '꾹 눌러 줍기';
}
function finish() {
  release(false);
  playing = false;
  cancelAnimationFrame(frame);
  best = Math.max(best, score);
  try { localStorage.setItem('modupum-pearl-best', best); } catch {}
  el('best').textContent = best;
  el('time').textContent = 0;
  el('hint').textContent = '이번 판 끝!';
  el('message').textContent = '이번에 챙긴 점수는 ' + score + '점이에요.';
  toggle.disabled = false;
  action.textContent = '한 판 더 하기';
}
function update(now) {
  if (now >= endAt) { finish(); return; }
  if (now >= wakeAt && holding) {
    release(false);
    el('message').textContent = '문어가 깼어요! 잠들면 다시 주워요.';
  }
  if (now >= wakeAt + 850) sleep(now);
  el('hint').textContent = now >= wakeAt ? '번쩍! 문어가 깼어요' :
    now >= wakeAt - 750 ? '눈꺼풀이 씰룩! 곧 깨요' : '문어가 잠들었어요';
  if (holding) {
    const ticks = Math.floor((now - startHold) / 180);
    bag = ticks + (ticks >= 8 ? 7 : 0);
    el('bag').textContent = bag;
  }
  el('time').textContent = Math.ceil((endAt - now) / 1000);
}
function animate(now) {
  update(now);
  if (playing) frame = requestAnimationFrame(animate);
}
function press() {
  const now = performance.now();
  if (!playing) {
    playing = true;
    toggle.disabled = true;
    score = 0;
    el('score').textContent = 0;
    endAt = now + 20000;
    sleep(now);
    action.textContent = toggle.checked ? '눌러서 줍기' : '꾹 눌러 줍기';
    el('message').textContent = '길게 모으면 진주 보너스 7점!';
    animate(now);
    return;
  }
  update(now);
  if (!playing || now >= wakeAt) return;
  if (holding) { if (toggle.checked) release(true); return; }
  startHold = now;
  holding = true;
  action.textContent = toggle.checked ? '눌러서 챙기기' : '손 떼서 챙기기';
}
function lift() {
  if (!playing || toggle.checked) return;
  update(performance.now());
  release(true);
}
action.onpointerdown = event => {
  if (event.button !== 0 || pointer != null || key) return;
  pointer = event.pointerId;
  action.setPointerCapture(pointer);
  press();
};
action.onpointerup = event => {
  if (event.pointerId === pointer) { pointer = null; lift(); }
};
action.onlostpointercapture = () => { if (pointer != null) release(false); pointer = null; };
action.oncontextmenu = event => event.preventDefault();
action.onkeydown = event => {
  if (![' ', 'Enter'].includes(event.key)) return;
  event.preventDefault();
  if (!event.repeat && !key && pointer == null) { key = event.key; press(); }
};
action.onkeyup = event => {
  if (key === event.key) { event.preventDefault(); key = null; lift(); }
};
action.onclick = event => {
  if (event.detail === 0 && !key) {
    toggle.checked = true;
    press();
  }
};
action.onblur = () => { key = null; pointer = null; release(false); };
