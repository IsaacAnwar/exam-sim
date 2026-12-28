const still = matchMedia('(prefers-reduced-motion: reduce)');
let finish = () => {};

function snapshot(page) {
  const box = page.getBoundingClientRect();
  const top = Math.max(0, box.top);
  const bottom = Math.min(innerHeight, box.bottom);
  const copy = page.cloneNode(true);
  copy.querySelectorAll('[id], [name]').forEach((node) => { node.removeAttribute('id'); node.removeAttribute('name'); });
  copy.removeAttribute('id');
  copy.style.cssText = `position:absolute;left:0;top:${box.top - top}px;width:${box.width}px;height:${box.height}px;margin:0`;
  const frame = document.createElement('div');
  frame.style.cssText = `left:${box.left}px;top:${top}px;width:${box.width}px;height:${bottom - top}px`;
  return { copy, frame };
}

function sheet({ copy, frame }) {
  frame.className = 'turning';
  const front = document.createElement('div');
  front.className = 'face front';
  front.append(copy);
  const back = document.createElement('div');
  back.className = 'face back';
  frame.append(front, back);
  return frame;
}

export function turnPage(page, direction, draw) {
  finish();
  if (!direction || still.matches || document.hidden) {
    draw();
    if (direction) scrollTo(0, 0);
    return;
  }
  const stage = document.createElement('div');
  stage.className = 'stage';
  stage.setAttribute('aria-hidden', 'true');
  stage.inert = true;
  const before = snapshot(page);
  let moving;
  if (direction > 0) {
    moving = sheet(before);
    stage.append(moving);
    draw();
    scrollTo(0, 0);
  } else {
    before.frame.className = 'under';
    before.frame.append(before.copy);
    draw();
    scrollTo(0, 0);
    moving = sheet(snapshot(page));
    stage.append(before.frame, moving);
  }
  document.body.append(stage);
  const timing = { duration: 720, easing: 'cubic-bezier(.4, .05, .25, 1)', fill: 'both' };
  const flat = { transform: 'rotateY(0deg)' };
  const over = { transform: 'rotateY(-176deg)' };
  const turn = moving.animate(direction > 0 ? [flat, over] : [over, flat], timing);
  stage.animate(direction > 0 ? [{ opacity: 1 }, { opacity: 1, offset: .72 }, { opacity: 0 }] : [{ opacity: 0 }, { opacity: 1, offset: .16 }, { opacity: 1 }], { duration: 720, fill: 'both' });
  finish = () => { stage.remove(); finish = () => {}; };
  const mine = finish;
  turn.finished.then(() => { if (finish === mine) mine(); else stage.remove(); }, () => stage.remove());
}
