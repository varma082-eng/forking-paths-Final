const app = document.querySelector(".app");
const wheel = document.getElementById("wheel");
const canvas = document.getElementById('canvas');
const pills = Array.from(document.querySelectorAll('.pill'));
const returnBtn = document.getElementById('returnBtn');
const stateLabel = document.getElementById('stateLabel');
const wheelTrack = document.getElementById('wheelTrack');
const wheelItems = Array.from(document.querySelectorAll('.wheel-item'));
const ghostLayer = document.getElementById('ghostLayer');
const pathCountEl = document.getElementById('pathCount');

const ITEM_GAP = 118;
const DRAG_THRESHOLD = 4;

app.dataset.mode = app.dataset.mode || "quiet";

const modeBtns = Array.from(document.querySelectorAll(".modeBtn"));
const historyBtn = document.getElementById("historyBtn");

// Utility: set active button styling
function syncModeButtons(){
  modeBtns.forEach(btn => {
    btn.classList.toggle("is-active", btn.dataset.mode === app.dataset.mode);
  });
}
syncModeButtons();

// Mode switching
modeBtns.forEach(btn => {
  btn.addEventListener("click", () => {
    app.dataset.mode = btn.dataset.mode;
    syncModeButtons();
  });
});

// History toggle (shake visited pills)
historyBtn.addEventListener("click", () => {
  app.classList.toggle("is-history-on");
});

function markVisited(pill) {
  if (!pill) return;
  pill.classList.add('is-visited');
}



const state = {
  mode: 'landing',
  selectedIndex: 0,
  pathCount: 0,
  drag: {
    active: false,
    type: null,
    pointerId: null,
    target: null,
    startX: 0,
    startY: 0,
    baseX: 0,
    baseY: 0,
    baseRotation: 0,
    offsetY: 0,
    moved: false,
  },
};

const landingPositions = new Map(
  pills.map((pill) => [pill, { x: 0, y: 0 }])
);

function scatterLandingPills() {
  // Distribute pills across the full viewport (no CSS hardcoding).
  // Keeps a safe margin so UI elements don't collide.
  const safe = { left: 90, right: 90, top: 90, bottom: 130 };
  const w = window.innerWidth;
  const h = window.innerHeight;

  pills.forEach((pill) => {
    // preserve any author-set positions if present
    if (pill.style.top || pill.style.left) return;

    const x = safe.left + Math.random() * Math.max(1, w - safe.left - safe.right);
    const y = safe.top + Math.random() * Math.max(1, h - safe.top - safe.bottom);

    // Use top/left as anchors; drag offsets remain separate via --pill-x/--pill-y
    pill.style.left = `${x}px`;
    pill.style.top = `${y}px`;
  });
}

const wheelStates = wheelItems.map(() => ({ x: 0, y: 0, rotation: 0 }));

let suppressClick = false;

const GHOST_LIMIT = 12;

function pad2(n) {
  return String(n).padStart(2, '0');
}

function addGhost(text) {
  if (!ghostLayer) return;
  const ghost = document.createElement('div');
  ghost.className = 'ghost';
  ghost.textContent = text;

  // scatter in a calm field (avoid very top-left UI zone)
  const w = window.innerWidth;
  const h = window.innerHeight;
  const safeLeft = 120;
  const safeTop = 90;
  const x = safeLeft + Math.random() * Math.max(1, w - safeLeft - 90);
  const y = safeTop + Math.random() * Math.max(1, h - safeTop - 120);
  const r = (Math.random() * 12 - 6).toFixed(2);

  ghost.style.left = `${x}px`;
  ghost.style.top = `${y}px`;
  ghost.style.transform = `translate(-50%, -50%) rotate(${r}deg)`;

  ghostLayer.appendChild(ghost);
  while (ghostLayer.children.length > GHOST_LIMIT) {
    ghostLayer.removeChild(ghostLayer.firstElementChild);
  }
}

function setPathCount(next) {
  state.pathCount = next;
  if (pathCountEl) pathCountEl.textContent = pad2(state.pathCount);
}

function noteSelectionChange(prevIndex, nextIndex) {
  if (prevIndex === nextIndex) return;
  const prevItem = wheelItems[prevIndex];
  if (prevItem) addGhost(prevItem.textContent.trim());
  setPathCount(state.pathCount + 1);
}

function snapAngle(deg) {
  const snaps = [0, 15, -15, 30, -30, 45, -45, 60, -60, 90, -90];
  let best = deg;
  let bestDist = 9999;
  for (const s of snaps) {
    const d = Math.abs(deg - s);
    if (d < bestDist) {
      bestDist = d;
      best = s;
    }
  }
  return bestDist <= 4 ? best : deg;
}

function markSuppressClick() {
  suppressClick = true;
  setTimeout(() => {
    suppressClick = false;
  }, 0);
}

function setState(nextMode, selectedIndex = state.selectedIndex) {
  const prevMode = state.mode;
  const prevIndex = state.selectedIndex;
  state.mode = nextMode;
  state.selectedIndex = selectedIndex;
  app.dataset.state = nextMode;
  stateLabel.textContent = nextMode;

  if (nextMode === 'focus') {
    if (prevMode !== 'focus') {
      setPathCount(state.pathCount + 1);
      const selectedText = wheelItems[selectedIndex]?.textContent?.trim();
      if (selectedText) addGhost(selectedText);
    } else if (prevIndex !== selectedIndex) {
      noteSelectionChange(prevIndex, selectedIndex);
    }
  }

  const isFocus = nextMode === 'focus';
  canvas.setAttribute('aria-hidden', isFocus ? 'true' : 'false');
  wheel.setAttribute('aria-hidden', isFocus ? 'false' : 'true');

  pills.forEach((pill) => {
    const isSelected = Number(pill.dataset.id) === selectedIndex;
    pill.setAttribute('aria-pressed', isSelected ? 'true' : 'false');
    pill.classList.toggle('is-active', isSelected);
  });

  if (!isFocus) {
    resetWheel();
    app.classList.remove('is-dragging');
  } else {
    renderWheel();
    const selectedItem = wheelItems[selectedIndex];
    if (selectedItem) {
      selectedItem.focus();
    }
  }
}

function resetWheel() {
  state.drag.offsetY = 0;
  state.drag.active = false;
  wheelStates.forEach((itemState) => {
    itemState.x = 0;
    itemState.y = 0;
    itemState.rotation = 0;
  });
  renderWheel();
}

function renderWheel() {
  const dragOffset = state.drag.active && state.drag.type === 'wheel'
    ? state.drag.offsetY / ITEM_GAP
    : 0;

  wheelItems.forEach((item, index) => {
    const offset = index - state.selectedIndex + dragOffset;
    const distance = Math.abs(offset);

    // Hierarchy: selected biggest, neighbors drop fast.
    // Hide far items so the wheel feels intentional.
    const visibleRange = 3.35;
    const opacity = distance > visibleRange ? 0 : Math.max(0, 1 - distance * 0.34);
    const blur = Math.min(10, distance * 2.0);
    const scale = 1 - Math.min(distance * 0.10, 0.32);

    const itemState = wheelStates[index];
    const dragX = index === state.selectedIndex ? itemState.x : 0;
    const dragY = index === state.selectedIndex ? itemState.y : 0;
    const rotation = index === state.selectedIndex ? itemState.rotation : 0;

    item.style.setProperty('--offset', offset.toFixed(3));
    item.style.setProperty('--opacity', opacity.toFixed(3));
    item.style.setProperty('--blur', `${blur.toFixed(2)}px`);
    item.style.setProperty('--scale', scale.toFixed(3));
    item.style.setProperty('--rotation', `${rotation.toFixed(2)}deg`);
    item.style.setProperty('--drag-x', `${dragX.toFixed(1)}px`);
    item.style.setProperty('--drag-y', `${dragY.toFixed(1)}px`);
    item.style.zIndex = `${100 - Math.round(distance * 10)}`;
    item.classList.toggle('is-selected', index === state.selectedIndex);
  });
}

function clampIndex(index) {
  return Math.max(0, Math.min(wheelItems.length - 1, index));
}

function beginDrag(event, type, target = null) {
  state.drag.active = true;
  state.drag.type = type;
  state.drag.pointerId = event.pointerId;
  state.drag.target = target;
  state.drag.startX = event.clientX;
  state.drag.startY = event.clientY;
  state.drag.offsetY = 0;
  state.drag.moved = false;

  if (type === 'move' || type === 'rotate') {
    const itemState = wheelStates[state.selectedIndex];
    state.drag.baseX = itemState.x;
    state.drag.baseY = itemState.y;
    state.drag.baseRotation = itemState.rotation;
  }

  if (type === 'landing' && target) {
    const landingState = landingPositions.get(target) || { x: 0, y: 0 };
    state.drag.baseX = landingState.x;
    state.drag.baseY = landingState.y;
  }

  if (target) {
    target.setPointerCapture(event.pointerId);
  }

  app.classList.add('is-dragging');
  if (state.mode === 'focus') {
    wheelTrack.classList.add('is-dragging');
    if (type === 'rotate') {
      wheelTrack.classList.add('is-rotating');
    }
  }
}

function updateDrag(event) {
  if (!state.drag.active) return;

  const deltaX = event.clientX - state.drag.startX;
  const deltaY = event.clientY - state.drag.startY;
  const moved = Math.hypot(deltaX, deltaY) > DRAG_THRESHOLD;
  if (moved) state.drag.moved = true;

  if (state.drag.type === 'wheel') {
    state.drag.offsetY = deltaY;
    renderWheel();
    return;
  }

  if (state.drag.type === 'move') {
    const itemState = wheelStates[state.selectedIndex];
    itemState.x = state.drag.baseX + deltaX;
    itemState.y = state.drag.baseY + deltaY;
    renderWheel();
    return;
  }

  if (state.drag.type === 'rotate') {
    const itemState = wheelStates[state.selectedIndex];
    itemState.rotation = snapAngle(state.drag.baseRotation + deltaX * 0.3);
    renderWheel();
    return;
  }

  if (state.drag.type === 'landing' && state.drag.target) {
    const nextX = state.drag.baseX + deltaX;
    const nextY = state.drag.baseY + deltaY;
    landingPositions.set(state.drag.target, { x: nextX, y: nextY });
    state.drag.target.style.setProperty('--pill-x', `${nextX.toFixed(1)}px`);
    state.drag.target.style.setProperty('--pill-y', `${nextY.toFixed(1)}px`);
  }
}

function endDrag() {
  if (!state.drag.active) return;

  if (state.drag.type === 'wheel') {
    const step = Math.round(state.drag.offsetY / ITEM_GAP);
    if (step !== 0) {
      const prevIndex = state.selectedIndex;
      state.selectedIndex = clampIndex(state.selectedIndex - step);
      noteSelectionChange(prevIndex, state.selectedIndex);
    }
  }

  if (state.drag.moved) {
    markSuppressClick();
  }

  if (state.drag.target && state.drag.pointerId !== null) {
    state.drag.target.releasePointerCapture(state.drag.pointerId);
  }

  state.drag.active = false;
  state.drag.pointerId = null;
  state.drag.target = null;
  state.drag.offsetY = 0;

  app.classList.remove('is-dragging');
  wheelTrack.classList.remove('is-dragging');
  wheelTrack.classList.remove('is-rotating');
  renderWheel();
}

pills.forEach((pill) => {
  pill.addEventListener('pointerdown', (event) => {
    if (state.mode !== 'landing') return;
    event.preventDefault();
    beginDrag(event, 'landing', pill);
  });

  pill.addEventListener('click', () => {
    if (suppressClick) return;
    markVisited(pill);
    setState('focus', Number(pill.dataset.id));
  });

  pill.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      markVisited(pill);
      setState('focus', Number(pill.dataset.id));
    }
  });
});

wheelItems.forEach((item) => {
  item.addEventListener('pointerdown', (event) => {
    if (state.mode !== 'focus') return;
    const index = Number(item.dataset.id);
    if (index !== state.selectedIndex) return;
    event.preventDefault();
    event.stopPropagation();
    beginDrag(event, event.altKey ? 'rotate' : 'move', item);
  });

  item.addEventListener('click', () => {
    if (suppressClick) return;
    const prevIndex = state.selectedIndex;
    state.selectedIndex = Number(item.dataset.id);
    noteSelectionChange(prevIndex, state.selectedIndex);
    renderWheel();
  });

  item.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      const prevIndex = state.selectedIndex;
      state.selectedIndex = Number(item.dataset.id);
      noteSelectionChange(prevIndex, state.selectedIndex);
      renderWheel();
    }
  });
});

wheelTrack.addEventListener('pointerdown', (event) => {
  if (state.mode !== 'focus') return;
  if (event.target.closest('.wheel-item.is-selected')) return;
  event.preventDefault();
  beginDrag(event, 'wheel', wheelTrack);
});

window.addEventListener('pointermove', updateDrag);
window.addEventListener('pointerup', endDrag);
window.addEventListener('pointercancel', endDrag);

returnBtn.addEventListener('click', () => setState('landing'));


window.addEventListener('resize', () => {
  if (state.mode === 'landing') scatterLandingPills();
});

window.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && state.mode === 'focus') {
    scatterLandingPills();
setState('landing');
  }
});

scatterLandingPills();
setState('landing');
