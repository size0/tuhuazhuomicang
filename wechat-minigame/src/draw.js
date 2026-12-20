const { formatTime, remaining, waitingTargets } = require('./logic');
const { drawRanking } = require('./draw-ranking');
const { unclearedScenes, resumableBoard, resumableLevel } = require('./rounds');
const uiPacks = require('../assets/ui-packs');
const uiArt = new Map();
for (const [pack, items] of Object.entries(uiPacks)) {
  for (const [id, item] of Object.entries(items)) uiArt.set(id, { path: pack + '/' + id + '.png', bounds: item.bounds });
}

const colors = {
  paper: '#f9e9c8', light: '#fff0d1', ink: '#39251a', muted: '#735944',
  rim: '#bc793b', gold: '#ffc24b', red: '#b63823', redShadow: '#762819', green: '#274d36',
  blue: '#075ee8', white: '#fff',
};
const aspect = 3 / 4;
const minMapTitleSize = 13;
const textFont = (size, bold, serif) => (bold ? 'bold ' : '') + size + 'px ' + (serif ? 'serif' : 'sans-serif');
const isInside = (rect, p) => Boolean(rect && p.x >= rect.x && p.x <= rect.x + rect.width
  && p.y >= rect.y && p.y <= rect.y + rect.height);

// Hit areas in home-reference.jpg, measured from the top-left of the exported artwork.
const homeButtons = [
  { id: 'start', x: 105, y: 1235, width: 621, height: 139 },
  { id: 'album', x: 20, y: 1396, width: 191, height: 169 },
  { id: 'ranking', x: 222, y: 1396, width: 190, height: 169 },
  { id: 'help', x: 421, y: 1396, width: 189, height: 169 },
  { id: 'settings', x: 622, y: 1396, width: 189, height: 169 },
];

function layoutFor({ width, height, top, headerHeight, bottom, homeTop }) {
  const lane = Math.min(width, Math.max(300, height * .68));
  const scale = Math.max(1, Math.min(lane / 420, height / 766, 1.7));
  return { x: (width - lane) / 2, scale, width: lane / scale, height: height / scale,
    top: top / scale, headerHeight: headerHeight / scale, bottom: bottom / scale, homeTop: homeTop / scale };
}

function fitImage(board) {
  const imageAspect = board.imageAspect || aspect;
  const width = (board.contain ? Math.min : Math.max)(board.width, board.height * imageAspect);
  const height = width / imageAspect;
  return { x: board.x + (board.width - width) / 2, y: board.y + (board.height - height) / 2, width, height };
}

function minimumZoom(board) {
  const image = fitImage(board);
  return Math.min(board.width / image.width, board.height / image.height);
}

function clampZoom(board, zoom) {
  return Math.max(minimumZoom(board), Math.min(Math.max(4, (board.overviewZoom ?? 0) * 2), zoom));
}

function clampView(view, board) {
  const base = fitImage(board);
  function clamp(position, boardStart, boardSize, imageStart, imageSize) {
    const scaled = imageSize * view.zoom;
    if (scaled <= boardSize) return boardStart + (boardSize - scaled) / 2 - imageStart;
    return Math.min(boardStart - imageStart, Math.max(boardStart + boardSize - imageStart - scaled, position));
  }
  return {
    zoom: view.zoom,
    x: clamp(view.x, board.x, board.width, base.x, base.width),
    y: clamp(view.y, board.y, board.height, base.y, base.height),
  };
}

function centerMapView(board, zoom, x, y) {
  const image = fitImage(board);
  return clampView({
    zoom,
    x: board.x + board.width / 2 - image.x - x * image.width * zoom,
    y: board.y + board.height / 2 - image.y - y * image.height * zoom,
  }, board);
}

function captureMapView(board, view) {
  const image = fitImage(board);
  const minimum = minimumZoom(board);
  return {
    x: (board.x + board.width / 2 - image.x - view.x) / (image.width * view.zoom),
    y: (board.y + board.height / 2 - image.y - view.y) / (image.height * view.zoom),
    zoomFactor: view.zoom / (board.overviewZoom ?? minimum),
    fullImage: view.zoom <= minimum + 1e-6,
  };
}

function makeRenderer(ctx, createOffscreenCanvas) {
  const targetBounds = new WeakMap();
  let overviewCache;

  function boundsFor(target) {
    let bounds = targetBounds.get(target);
    if (!bounds) {
      bounds = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
      for (const [x, y] of target.points) {
        bounds.left = Math.min(bounds.left, x);
        bounds.top = Math.min(bounds.top, y);
        bounds.right = Math.max(bounds.right, x);
        bounds.bottom = Math.max(bounds.bottom, y);
      }
      targetBounds.set(target, bounds);
    }
    return bounds;
  }

  function overviewImage(scene, rect, density) {
    if (!createOffscreenCanvas) return scene;
    const width = Math.max(1, Math.round(rect.width * density));
    const height = Math.max(1, Math.round(rect.height * density));
    if (overviewCache?.scene !== scene || overviewCache.width !== width || overviewCache.height !== height) {
      let image = scene;
      try {
        const canvas = createOffscreenCanvas();
        if (!canvas) throw new Error('Offscreen canvas unavailable');
        canvas.width = width;
        canvas.height = height;
        const surface = canvas.getContext('2d');
        surface.imageSmoothingQuality = 'high';
        surface.drawImage(scene, 0, 0, width, height);
        image = canvas;
      } catch (_) {}
      overviewCache = { scene, width, height, image };
    }
    return overviewCache.image;
  }

  function path(rect, radius = 0) {
    const { x, y, width: w, height: h } = rect;
    if (!radius) { ctx.beginPath(); ctx.rect(x, y, w, h); return; }
    const r = Math.min(radius, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  function box(rect, fill, border, radius = 12, weight = 1) {
    path(rect, radius);
    ctx.fillStyle = fill;
    ctx.fill();
    if (border) {
      ctx.strokeStyle = border;
      ctx.lineWidth = weight;
      ctx.stroke();
    }
  }

  function text(value, x, y, { size = 14, bold = false, color = colors.ink, align = 'left', width,
    serif = false, inkWeight = 0, fit = false } = {}) {
    ctx.fillStyle = color;
    ctx.font = textFont(size, bold, serif);
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    if (fit && width > 0) {
      width = Math.max(1, width - inkWeight - 2);
      const measured = ctx.measureText(value)?.width;
      if (measured > width) {
        const minSize = Math.min(size, minMapTitleSize);
        let fittedSize = Math.max(minSize, Math.floor(size * width / measured));
        ctx.font = textFont(fittedSize, bold, serif);
        let fittedWidth = ctx.measureText(value).width;
        while (fittedSize > minSize && fittedWidth > width) {
          fittedSize = Math.max(minSize, fittedSize - 1);
          ctx.font = textFont(fittedSize, bold, serif);
          fittedWidth = ctx.measureText(value).width;
        }
        if (fittedWidth > width) {
          const characters = Array.from(value);
          let left = 0;
          let right = characters.length;
          while (left < right) {
            const end = Math.ceil((left + right) / 2);
            const candidate = characters.slice(0, end).join('').trimEnd() + '…';
            if (ctx.measureText(candidate).width <= width) left = end;
            else right = end - 1;
          }
          value = characters.slice(0, left).join('').trimEnd() + '…';
        }
      }
    }
    if (inkWeight > 0) {
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = inkWeight;
      ctx.lineJoin = 'round';
      if (width) ctx.strokeText(value, x, y, width);
      else ctx.strokeText(value, x, y);
      ctx.restore();
    }
    if (width) ctx.fillText(value, x, y, width);
    else ctx.fillText(value, x, y);
  }

  function line(x1, y1, x2, y2, color = colors.rim) {
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  function glyph(name, x, y, size, color = colors.ink) {
    ctx.save();
    ctx.translate(x - size / 2, y - size / 2);
    ctx.scale(size / 24, size / 24);
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    const stroke = points => {
      ctx.beginPath();
      points.forEach(([px, py], index) => index ? ctx.lineTo(px, py) : ctx.moveTo(px, py));
      ctx.stroke();
    };
    const ring = (px, py, radius) => {
      ctx.beginPath();
      ctx.arc(px, py, radius, 0, Math.PI * 2);
      ctx.stroke();
    };
    if (name === 'pause') {
      ctx.fillRect(7, 4, 3, 16);
      ctx.fillRect(14, 4, 3, 16);
    } else if (name === 'play') {
      ctx.beginPath();
      ctx.moveTo(8, 5); ctx.lineTo(19, 12); ctx.lineTo(8, 19); ctx.closePath();
      ctx.fill();
    } else if (name === 'trophy') {
      stroke([[7, 3], [17, 3], [16, 12], [13, 15], [11, 15], [8, 12], [7, 3]]);
      stroke([[7, 5], [3, 5], [4, 10], [8, 12]]);
      stroke([[17, 5], [21, 5], [20, 10], [16, 12]]);
      stroke([[12, 15], [12, 20]]); stroke([[7, 21], [17, 21]]);
    } else if (name === 'people') {
      ring(9, 7, 3); ring(17, 8, 2.5);
      stroke([[2, 20], [2, 17], [4, 14], [8, 13], [11, 13], [15, 16], [15, 20]]);
      stroke([[15, 14], [19, 14], [22, 17], [22, 20]]);
    } else if (name === 'person') {
      ring(12, 7, 3.6);
      ctx.beginPath();
      ctx.moveTo(5, 20);
      ctx.quadraticCurveTo(5, 13, 12, 13);
      ctx.quadraticCurveTo(19, 13, 19, 20);
      ctx.closePath();
      ctx.stroke();
    } else if (name === 'book') {
      stroke([[12, 7], [7, 4], [2, 4], [2, 18], [8, 18], [12, 20], [16, 18], [22, 18], [22, 4], [17, 4], [12, 7], [12, 20]]);
    } else if (name === 'settings') {
      ring(12, 12, 4); ring(12, 12, 8);
      for (let index = 0; index < 8; index++) {
        const a = index * Math.PI / 4;
        stroke([[12 + 8 * Math.cos(a), 12 + 8 * Math.sin(a)], [12 + 10 * Math.cos(a), 12 + 10 * Math.sin(a)]]);
      }
    } else if (name === 'bag') {
      stroke([[4, 7], [20, 7], [22, 21], [2, 21], [4, 7]]);
      stroke([[8, 7], [8, 3], [16, 3], [16, 7]]);
      stroke([[4, 10], [7, 15], [17, 15], [20, 10]]);
      stroke([[12, 13], [12, 17]]);
    } else if (name === 'lock') {
      ctx.beginPath(); ctx.arc(12, 9.5, 4.7, Math.PI, 0); ctx.stroke();
      stroke([[7.3, 9.5], [7.3, 12], [16.7, 12], [16.7, 9.5]]);
      ctx.fillRect(5, 11, 14, 11);
      ctx.fillStyle = colors.light; ctx.beginPath(); ctx.arc(12, 15.5, 1.45, 0, Math.PI * 2); ctx.fill();
      ctx.fillRect(11.3, 16, 1.4, 2.8);
    } else if (name === 'list') {
      stroke([[4, 3], [20, 3], [20, 21], [4, 21], [4, 3]]);
      stroke([[7, 8], [9, 8]]); stroke([[12, 8], [17, 8]]);
      stroke([[7, 13], [9, 13]]); stroke([[12, 13], [17, 13]]);
      stroke([[7, 17], [9, 17]]); stroke([[12, 17], [17, 17]]);
    } else if (name === 'clock') {
      ring(12, 12, 9.5);
      stroke([[12, 6], [12, 12], [16, 14]]);
    } else if (name === 'shield') {
      stroke([[12, 2], [21, 5], [20, 14], [17, 19], [12, 22], [7, 19], [4, 14], [3, 5], [12, 2]]);
      stroke([[8, 12], [11, 15], [16, 9]]);
    } else if (name === 'hint') {
      ring(12, 9, 5.5);
      stroke([[9, 14], [10, 18], [14, 18], [15, 14]]);
      stroke([[10, 21], [14, 21]]);
      stroke([[12, 0], [12, 2]]); stroke([[3, 4], [5, 5]]); stroke([[19, 5], [21, 4]]);
    } else if (name === 'search') {
      ring(10, 10, 6.1);
      stroke([[14.5, 14.5], [21, 21]]);
    } else if (name === 'zoom') {
      stroke([[2, 8], [2, 2], [8, 2]]); stroke([[16, 2], [22, 2], [22, 8]]);
      stroke([[2, 16], [2, 22], [8, 22]]); stroke([[16, 22], [22, 22], [22, 16]]);
      stroke([[8, 12], [16, 12]]); stroke([[12, 8], [12, 16]]);
    }
    ctx.restore();
  }

  function cropImage(image, rect, radius, source) {
    box(rect, colors.light, colors.rim, radius);
    if (!image) return;
    const iw = source?.width ?? image.width;
    const ih = source?.height ?? image.height;
    const scale = Math.max(rect.width / iw, rect.height / ih);
    const sw = rect.width / scale;
    const sh = rect.height / scale;
    ctx.save();
    path(rect, radius);
    ctx.clip();
    ctx.drawImage(image, (source?.x ?? 0) + (iw - sw) / 2, (source?.y ?? 0) + (ih - sh) * .42,
      sw, sh, rect.x, rect.y, rect.width, rect.height);
    ctx.restore();
  }

  function traceTarget(target, displayed) {
    ctx.beginPath();
    target.points.forEach(([x, y], index) => {
      const px = displayed.x + x * displayed.width;
      const py = displayed.y + y * displayed.height;
      if (index === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    });
    ctx.closePath();
    ctx.lineJoin = 'round';
  }

  return function render(state) {
    const { width, height, top, headerHeight, bottom, screenName, levels, selected, round, offsets, overlay, picture, now, feedback } = state;
    const { coop, coopToast, guest, modes, catalog, profile, tutorialGuide, finishProgress, volumes } = state;
    const margin = 14;
    const inner = width - margin * 2;
    const usableBottom = height - bottom - 10;
    const headerEnd = top + headerHeight;
    const resultTop = headerEnd + 8;
    const resultHeadingHeight = Math.min(152, width * .44, (usableBottom - resultTop) * .27);
    const buttons = [];
    const sliders = [];
    const skills = [];
    let accountButton;
    let board = null;
    let displayed = null;
    let view = state.view;
    let initialMapView;
    let trayIds = [];
    const scrollAreas = [];
    if (screenName !== 'play') overviewCache = undefined;

    function drawMap(level, scene, found, mapBoard = board, mapView = view) {
      const base = fitImage(mapBoard);
      displayed = { x: base.x + mapView.x, y: base.y + mapView.y,
        width: base.width * mapView.zoom, height: base.height * mapView.zoom };
      ctx.drawImage(scene, displayed.x, displayed.y, displayed.width, displayed.height);
      const targets = level.targets ?? [];
      const atlas = level.layered && picture(level.icons);
      if (atlas) {
        const columns = level.iconColumns;
        for (const { mark, atlasIndex } of targets) {
          const size = mark.width * displayed.width;
          ctx.save();
          ctx.translate(displayed.x + mark.x * displayed.width, displayed.y + mark.y * displayed.height);
          ctx.rotate(mark.angle);
          ctx.drawImage(atlas, atlasIndex % columns * 96, (level.markRow + Math.floor(atlasIndex / columns)) * 96,
            96, 96, -size / 2, -size / 2, size, size);
          ctx.restore();
        }
      }
      if (!found.size) return;
      // Include the outer stroke where a target intersects the edge of the visible image.
      const left = (mapBoard.x - 3 - displayed.x) / displayed.width;
      const top = (mapBoard.y - 3 - displayed.y) / displayed.height;
      const right = (mapBoard.x + mapBoard.width + 3 - displayed.x) / displayed.width;
      const bottom = (mapBoard.y + mapBoard.height + 3 - displayed.y) / displayed.height;
      for (const target of targets) {
        if (!found.has(target.id)) continue;
        const bounds = boundsFor(target);
        if (bounds.right < left || bounds.left > right || bounds.bottom < top || bounds.top > bottom) continue;
        traceTarget(target, displayed);
        ctx.lineWidth = 6;
        ctx.strokeStyle = colors.white;
        ctx.stroke();
        ctx.fillStyle = 'rgba(7,94,232,0.17)';
        ctx.fill();
        ctx.strokeStyle = colors.blue;
        ctx.lineWidth = 3;
        ctx.stroke();
      }
    }


    function showCoopToast() {
      if (!coopToast || !board || guest || state.tapFeedback || state.skillHelp) return;
      const toast = { x: width * .22, y: board.y + 8, width: width * .56, height: 31 };
      box(toast, '#fff3d6', '#977043', 16);
      text(coopToast, width / 2, toast.y + 15.5, { size: 13, bold: true, align: 'center', width: toast.width - 12 });
    }

    function artInBox(name, rect) {
      const item = uiArt.get(name);
      const image = item && picture(item.path);
      if (!image) return false;
      const bounds = item.bounds;
      const scale = Math.min(rect.width / bounds.width, rect.height / bounds.height);
      const x = rect.x + (rect.width - bounds.width * scale) / 2 - bounds.x * scale;
      const y = rect.y + (rect.height - bounds.height * scale) / 2 - bounds.y * scale;
      ctx.drawImage(image, x, y, image.width * scale, image.height * scale);
      return bounds.width * scale;
    }

    function art(name, y, w, h) {
      return artInBox(name, { x: (width - w) / 2, y, width: w, height: h });
    }

    function meadow() {
      const h = Math.min(56, width * .125);
      art('meadow', height - h, width, h);
    }

    function btn(id, label, rect, { red = false, light = false, size = 15, badge, disabled = false, interactive = true,
      icon, iconSize = 16, stacked = false, radius = 12 } = {}) {
      const fill = red ? colors.red : light ? colors.light : colors.gold;
      const foreground = red ? '#fff5dc' : light ? colors.green : colors.ink;
      if (!disabled) box({ ...rect, y: rect.y + 3 }, light || red ? colors.green : '#a75222', null, radius);
      box(rect, disabled ? '#e7d9bf' : fill, disabled ? '#cab698' : light ? colors.green : colors.ink, radius, 1.5);
      if (!disabled) box({ x: rect.x + 3, y: rect.y + 3, width: rect.width - 6, height: rect.height - 6 },
        fill, red ? '#f3bc62' : '#f6d89d', Math.max(3, radius - 3), .75);
      const cx = rect.x + rect.width / 2;
      const cy = rect.y + rect.height / 2;
      if (icon) {
        const gx = !label || stacked ? cx : cx - Math.min(rect.width * .31, label.length * size / 2 + 10);
        glyph(icon, gx, stacked ? cy - 10 : cy, stacked ? 22 : iconSize, foreground);
      }
      if (label) text(label, icon && !stacked ? cx + 8 : cx, stacked ? cy + 12 : cy, {
        size, bold: true, color: foreground, align: 'center', width: rect.width - (icon && !stacked ? 26 : 12),
      });
      if (badge != null) {
        const tag = { x: rect.x + rect.width - 24, y: rect.y - 4, width: 23, height: 23 };
        box(tag, '#ffda61', colors.ink, 13);
        text(String(badge), tag.x + tag.width / 2, tag.y + tag.height / 2, { bold: true, align: 'center' });
      }
      if (!disabled && interactive) buttons.push({ id, ...rect });
    }

    function feedbackSwitch(id, label, rect) {
      const enabled = feedback[id];
      btn(id, '', rect, { light: true });
      const centerY = rect.y + rect.height / 2;
      const track = { x: rect.x + rect.width - 39, y: centerY - 9, width: 31, height: 18 };
      text(label, rect.x + 9, centerY, { size: 12, bold: true, width: track.x - rect.x - 13 });
      box(track, enabled ? colors.green : '#a18c75', null, 9);
      box({ x: track.x + (enabled ? 16 : 3), y: track.y + 3, width: 12, height: 12 }, colors.light, null, 6);
    }

    function volumeSlider(id, label, rect) {
      const value = volumes[id];
      const centerY = rect.y + rect.height / 2;
      const track = { x: rect.x + 78, y: centerY - 4, width: rect.width - 135, height: 8 };
      const knobX = track.x + track.width * value / 100;
      box(rect, '#fff5dd', colors.rim, 10);
      box(track, '#dcc49e', null, 4);
      if (value) box({ ...track, width: knobX - track.x }, colors.green, null, 4);
      box({ x: knobX - 9, y: centerY - 9, width: 18, height: 18 }, colors.gold, colors.green, 9, 1.3);
      text(label, rect.x + 9, centerY, { size: 13, bold: true });
      text(value + '%', rect.x + rect.width - 12, centerY, { size: 13, bold: true, align: 'right' });
      sliders.push({ id, x: track.x - 9, y: rect.y, width: track.width + 18, height: rect.height,
        start: track.x, span: track.width });
    }

    function audioControls(wide, y) {
      const gap = 7;
      const col = (wide.width - 2 * gap) / 3;
      [['music', '音乐'], ['sound', '音效'], ['vibration', '震动']].forEach(([id, label], index) => {
        feedbackSwitch(id, label, { x: wide.x + index * (col + gap), y, width: col, height: 41 });
      });
      volumeSlider('music', '音乐音量', { ...wide, y: y + 52 });
      volumeSlider('sound', '音效音量', { ...wide, y: y + 99 });
    }

    function panel(rect, color = colors.light, radius = 10) {
      box(rect, color, colors.rim, radius);
    }

    function storyPanel(rect, radius = 17) {
      box({ ...rect, y: rect.y + 4 }, colors.green, null, radius);
      box(rect, colors.light, colors.red, radius, 2);
      box({ x: rect.x + 5, y: rect.y + 5, width: rect.width - 10, height: rect.height - 10 },
        colors.light, '#df9b43', Math.max(4, radius - 5), 1);
    }

    function playQuestion(rect) {
      box(rect, '#ffebc4', '#d99342', 15, 1.2);
      box({ x: rect.x + 2, y: rect.y + 2, width: rect.width - 4, height: rect.height - 4 },
        '#ffebc4', '#fff9e9', 13);
      const centerY = rect.y + rect.height / 2;
      for (const side of [-1, 1]) {
        ctx.save();
        ctx.translate(side === -1 ? rect.x - 7 : rect.x + rect.width + 7, centerY);
        ctx.scale(side, 1);
        ctx.fillStyle = colors.red;
        for (const [tipX, tipY, endX, endY] of [[1, -2, 7, -9], [5, 0, 17, -4], [3, 2, 13, 8]]) {
          ctx.beginPath();
          ctx.moveTo(tipX, tipY);
          ctx.quadraticCurveTo(endX, endY - 3, endX + 1, endY);
          ctx.quadraticCurveTo(endX + 2, endY + 2, tipX, tipY);
          ctx.fill();
        }
        ctx.restore();
      }
      text('你能找到这些藏起来的东西吗？', rect.x + rect.width / 2, centerY,
        { size: Math.min(16, rect.width / 15), serif: true, bold: true, inkWeight: .38,
          align: 'center', width: rect.width - 12 });
    }

    function playTray(rect) {
      box({ ...rect, y: rect.y + 3 }, '#d5a15d', null, 12);
      box(rect, '#fae1ab', colors.green, 12, 1.8);
      box({ x: rect.x + 3, y: rect.y + 3, width: rect.width - 6, height: rect.height - 6 },
        '#fff0d1', '#efd297', 10);
      const stitch = { x: rect.x + 5.5, y: rect.y + 5.5, width: rect.width - 11, height: rect.height - 11 };
      ctx.save();
      path(stitch, 8);
      ctx.strokeStyle = '#db9851';
      ctx.lineWidth = .8;
      if (typeof ctx.setLineDash === 'function') ctx.setLineDash([2.4, 1.6]);
      ctx.stroke();
      ctx.restore();
      for (const x of [rect.x + 11, rect.x + rect.width - 11]) {
        for (const y of [rect.y + 9, rect.y + rect.height - 9]) {
          ctx.beginPath();
          ctx.arc(x, y, 1.75, 0, Math.PI * 2);
          ctx.fillStyle = '#b36b31';
          ctx.fill();
        }
      }
    }

    function labelRibbon(label, rect, main = false, fit = false) {
      box({ ...rect, y: rect.y + 3 }, main ? colors.green : colors.red, null, 9);
      box(rect, main ? colors.red : colors.gold, main ? colors.ink : colors.red, 9, 1.5);
      text(label, rect.x + rect.width / 2, rect.y + rect.height / 2,
        { size: Math.min(23, rect.height * .64), serif: true, bold: true, align: 'center',
          color: main ? '#fff0d1' : colors.ink, width: rect.width - 14, fit });
    }

    function framedHeading(name, label, y, w, h) {
      const rect = { x: (width - w) / 2, y, width: w, height: h };
      if (name && artInBox(name, rect)) return;
      const fallback = { x: rect.x + w * .06, y: y + h * .18, width: w * .88, height: h * .64 };
      labelRibbon(label, fallback, true);
    }

    function victoryHeading(y, scale = 1) {
      framedHeading(state.victoryArt === false ? null : 'victory-title',
        '全部找齐！', y, inner * scale, resultHeadingHeight * scale);
    }

    function finishTransition() {
      // Let the hit outline read first, then move the same badge into its result-page position.
      const fade = Math.max(0, Math.min(1, (finishProgress - .19) / .37));
      const rise = Math.max(0, (finishProgress - .59) / .41);
      const eased = 1 - (1 - rise) ** 3;
      const scale = .86 + .14 * fade;
      const centerY = (height - resultHeadingHeight * scale) * .46;
      box({ x: 0, y: 0, width, height }, 'rgba(249,233,200,' + fade + ')', null, 0);
      if (fade === 0) return;
      ctx.save();
      ctx.globalAlpha = fade;
      victoryHeading(centerY + (resultTop - centerY) * eased, scale);
      ctx.restore();
    }

    function plaque(label, y, w, h, kind = 'gold-plaque', gameTitle = false, difficulty) {
      const drawnWidth = art(kind, y, w, h);
      const playPlaque = kind === 'play-plaque';
      const heading = difficulty ? difficulty + ' · ' + label : label;
      if (!drawnWidth) {
        labelRibbon(heading, { x: (width - w) / 2, y: y + 4, width: w, height: h - 8 }, kind === 'red-ribbon', playPlaque);
        return;
      }
      const centreWidth = playPlaque ? drawnWidth * .70 : w * .69;
      if (difficulty) {
        ctx.font = textFont(minMapTitleSize, true, true);
        if (ctx.measureText(heading)?.width > centreWidth - 2.8) {
          const titleStyle = { bold: true, align: 'center', color: colors.red, width: centreWidth, fit: true };
          text(difficulty, width / 2, y + h * .29, { ...titleStyle, size: Math.min(12, h * .27) });
          text(label, width / 2, y + h * .64, { ...titleStyle, size: Math.min(18, h * .38), serif: true, inkWeight: .45 });
          return;
        }
      }
      text(heading, width / 2, y + h * (kind === 'red-ribbon' ? .45 : .5),
        { size: Math.min(23, h * (gameTitle ? .46 : .435)), bold: true, serif: gameTitle,
          inkWeight: gameTitle ? .8 : 0, align: 'center',
          color: kind === 'red-ribbon' ? colors.light : kind === 'play-plaque' ? colors.red : colors.green,
          width: centreWidth, fit: playPlaque });
    }

    const currentAtlas = () => picture(selected.icons);
    function item(target, index, tile, skin = 'cell', trayScale = .81) {
      const tray = skin === 'tray';
      const found = !tray && round.found.has(target.id);
      if (skin === 'cell') box(tile, found ? '#f1ebdb' : '#fff7e5', null, 5);
      const atlas = currentAtlas();
      const iconSize = Math.max(13, Math.min(tray ? tile.width * trayScale : 26, tile.width - 5, tile.height - (tray ? 4 : 15)));
      if (atlas) {
        ctx.save();
        if (found) ctx.globalAlpha *= .61;
        const columns = selected.iconColumns ?? selected.targets.length;
        const atlasIndex = target.atlasIndex ?? index;
        ctx.drawImage(atlas, atlasIndex % columns * 96, Math.floor(atlasIndex / columns) * 96, 96, 96,
          tile.x + (tile.width - iconSize) / 2, tile.y + (tray ? (tile.height - iconSize) / 2 : 3), iconSize, iconSize);
        ctx.restore();
      }
      if (!tray) text(target.label, tile.x + tile.width / 2, tile.y + tile.height - 8, { size: 11, align: 'center', width: tile.width - 3 });
      if (found) {
        const check = { x: tile.x + tile.width - 14, y: tile.y + 3, width: 12, height: 12 };
        box(check, '#487f37', null, 7);
        text('✓', check.x + 6, check.y + 6, { size: 9, color: colors.white, bold: true, align: 'center' });
      }
    }

    function referenceHome(image) {
      const menuBottom = homeButtons[1].y + homeButtons[1].height;
      const top = Math.max(8, state.homeTop);
      const scale = Math.min(width / image.width, (height - top) / image.height,
        (height - top - bottom) / menuBottom);
      if (scale <= 0) return false;
      const x = (width - image.width * scale) / 2;
      const y = Math.min(height - image.height * scale, height - bottom - menuBottom * scale);
      ctx.fillStyle = '#feefc8';
      ctx.fillRect(0, 0, width, height);
      const hideRanking = state.offline;
      const items = hideRanking ? homeButtons.filter(item => item.id !== 'ranking') : homeButtons;
      const first = homeButtons[1];
      const menuTop = first.y - 8;
      const menuEnd = menuBottom + 14;
      const menuHeight = menuEnd - menuTop;
      if (hideRanking) {
        ctx.drawImage(image, 0, 0, image.width, menuTop, x, y, image.width * scale, menuTop * scale);
        const footerHeight = image.height - menuEnd;
        ctx.drawImage(image, 0, menuEnd, image.width, footerHeight,
          x, y + menuEnd * scale, image.width * scale, footerHeight * scale);
      } else ctx.drawImage(image, x, y, image.width * scale, image.height * scale);
      for (const [index, item] of items.entries()) {
        let left = item.x;
        if (hideRanking && index > 0) {
          const column = (image.width - first.x * 2) / (items.length - 1);
          left = first.x + column * (index - .5) - item.width / 2;
          const margin = 7;
          const imageWidth = item.width + margin * 2;
          ctx.drawImage(image, item.x - margin, menuTop, imageWidth, menuHeight,
            x + (left - margin) * scale, y + menuTop * scale, imageWidth * scale, menuHeight * scale);
        }
        buttons.push({ id: item.id, x: x + left * scale, y: y + item.y * scale,
          width: item.width * scale, height: item.height * scale });
      }
      return true;
    }

    function homePage() {
      const reference = picture(state.homeArtwork?.design);
      if (reference && referenceHome(reference)) return;

      const footerH = Math.min(47, width * .108);
      const menuH = Math.min(63, inner * .178);
      const startH = Math.min(58, inner * .153);
      const menuY = usableBottom - menuH - footerH * .32;
      const startY = menuY - startH - 10;
      const mastY = Math.max(8, state.homeTop);
      const mastH = Math.min(width * .33, (startY - mastY) * .32);
      const heroY = mastY + mastH + 6;
      const heroHeight = Math.max(36, startY - heroY - 10);
      const heroWidth = Math.min(width - 12, heroHeight * 1.16);
      const hero = { x: (width - heroWidth) / 2, y: heroY, width: heroWidth, height: heroHeight };
      if (!art('masthead', mastY, width * .95, mastH)) {
        text('图画捉迷藏 · 怀旧', width / 2, mastY + mastH / 2,
          { size: 27, serif: true, bold: true, align: 'center', width: inner });
      }
      const cover = state.homeArtwork ?? levels[0];
      cropImage(picture(cover.artwork) || picture(cover.thumb), hero, 10);
      path(hero, 10); ctx.lineWidth = 1.75; ctx.strokeStyle = colors.green; ctx.stroke();
      meadow();
      const startW = Math.min(inner - 30, width * .82);
      const start = { x: (width - startW) / 2, y: startY, width: startW, height: startH };
      for (const direction of [-1, 1]) {
        const x = width / 2 + direction * (startW / 2 + 10);
        for (let ray = -1; ray <= 1; ray++) {
          line(x, startY + startH / 2 + ray * 5, x + direction * (10 - Math.abs(ray) * 2),
            startY + startH / 2 + ray * 11, colors.red);
        }
      }
      btn('start', '开始游戏', start, { red: true, icon: 'play', iconSize: 29, size: Math.min(25, startH * .5), radius: startH / 2 });
      const menu = [['album', '图鉴', 'book'], ['help', '玩法', 'list'], ['settings', '设置', 'settings']];
      if (!state.offline) menu.splice(1, 0, ['ranking', '排行榜', 'trophy']);
      const gap = 7;
      const buttonWidth = (inner - gap * (menu.length - 1)) / menu.length;
      menu.forEach(([id, label, icon], index) => {
        const rect = { x: margin + index * (buttonWidth + gap), y: menuY, width: buttonWidth, height: menuH };
        btn(id, label, rect, { light: true, icon, stacked: true, size: 12, radius: 10 });
      });
    }

    function albumPage() {
      const artworkY = headerEnd + 4;
      const artworkH = Math.min(140, width * .372);
      framedHeading('album-title', '地图图鉴', artworkY, inner, artworkH);
      btn('home', '‹', { x: margin, y: top, width: 40, height: headerHeight - 2 }, { size: 24, radius: 9 });
      const counter = { x: width * .18, y: artworkY + artworkH + 7, width: width * .64, height: 32 };
      if (state.catalogConfirmed === false) {
        const collected = '已收录 ' + profile.clearedMaps.size + ' 张';
        labelRibbon(collected + (state.albumCatalogLoading ? ' · 正在同步' : ' · 重试同步'), counter);
        if (!state.albumCatalogLoading) buttons.push({ id: 'album-refresh', ...counter });
      } else {
        const collected = catalog.filter(entry => profile.clearedMaps.has(entry.id)).length;
        const label = collected === profile.clearedMaps.size ? '已收录 ' + collected + ' / ' + catalog.length + ' 张地图'
          : '当前收录 ' + collected + '/' + catalog.length + ' · 累计 ' + profile.clearedMaps.size + ' 张';
        labelRibbon(label, counter);
      }
      const areaY = counter.y + 48;
      const grid = { id: 'album', axis: 'y', x: margin, y: areaY, width: inner, height: usableBottom - areaY - 21 };
      const columns = 3, gap = 7;
      const cellWidth = (grid.width - (columns - 1) * gap) / columns;
      const cellHeight = Math.round(cellWidth * 1.25);
      const rowHeight = cellHeight + gap;
      grid.maxOffset = Math.max(0, Math.ceil(catalog.length / columns) * rowHeight - gap - grid.height);
      scrollAreas.push(grid);
      const offset = Math.min(offsets.album || 0, grid.maxOffset);
      const refreshing = state.albumRefreshStatus === 'loading';
      const pullSpace = offset === 0 ? Math.max(refreshing ? 22 : 0, Math.min(34, (state.albumPull ?? 0) * .45)) : 0;
      if (!state.offline && (offset === 0 || refreshing)) {
        const refreshLabel = refreshing ? '正在刷新地图…' : state.albumPullReady ? '松手刷新'
          : state.albumPull ? '下拉刷新' : state.albumRefreshStatus === 'error' ? '刷新失败，下拉重试'
            : state.albumRefreshStatus === 'done' ? '地图目录已更新' : '下拉刷新';
        text(refreshLabel, width / 2, (counter.y + counter.height + grid.y + pullSpace) / 2 + 1,
          { size: 11, align: 'center', color: state.albumRefreshStatus === 'error' ? colors.red : colors.green });
      }
      const first = Math.floor(offset / rowHeight) * columns;
      const end = Math.min(catalog.length, Math.ceil((offset + grid.height - pullSpace) / rowHeight) * columns);
      const visible = catalog.slice(first, end);
      const nearby = [...catalog.slice(end, end + columns), ...catalog.slice(Math.max(0, first - columns), first)];
      state.requestThumbnails?.([
        ...visible.filter(entry => profile.clearedMaps.has(entry.id)),
        ...visible.filter(entry => !profile.clearedMaps.has(entry.id)), ...nearby,
      ].map(entry => entry.thumb));
      ctx.save(); path(grid); ctx.clip();
      visible.forEach((entry, position) => {
        const index = first + position;
        const x = grid.x + index % columns * (cellWidth + gap);
        const y = grid.y + pullSpace + Math.floor(index / columns) * rowHeight - offset;
        if (y + cellHeight < grid.y || y >= grid.y + grid.height) return;
        const cleared = profile.clearedMaps.has(entry.id);
        const edge = cleared ? colors.red : '#ac9273';
        box({ x, y: y + 1, width: cellWidth, height: cellHeight - 2 }, colors.light, edge, 11, 1.8);
        const image = { x: x + 4, y: y + 5, width: cellWidth - 8, height: cellHeight - 34 };
        const preview = state.albumPreview?.(entry.thumb);
        const thumbnail = preview?.image ?? picture(entry.thumb);
        cropImage(thumbnail, image, 7, preview?.tile);
        if (cleared) {
          if (!thumbnail) glyph('book', image.x + image.width / 2, image.y + image.height / 2, 21, '#a5815f');
          const top = Math.max(y, grid.y);
          const bottom = Math.min(y + cellHeight, grid.y + grid.height);
          buttons.push({ id: 'album-map:' + entry.id, x, y: top, width: cellWidth, height: bottom - top });
        } else {
          box(image, 'rgba(238,218,184,.55)', null, 7);
          box({ x: x + cellWidth / 2 - 12, y: y + image.height / 2 - 9, width: 24, height: 24 }, '#f9e8c8', null, 12);
          glyph('lock', x + cellWidth / 2, y + image.height / 2 + 3, 16, '#785f4a');
        }
        box({ x: x + 4, y: y + cellHeight - 25, width: cellWidth - 8, height: 20 }, cleared ? colors.red : '#8b7663', null, 6);
        text(entry.title, x + cellWidth / 2, y + cellHeight - 15,
          { size: 12, bold: true, color: colors.light, align: 'center', width: cellWidth - 12 });
      });
      ctx.restore();
      line(margin + 8, usableBottom - 9, width / 2 - 22, usableBottom - 9, colors.green);
      line(width / 2 + 22, usableBottom - 9, width - margin - 8, usableBottom - 9, colors.green);
      glyph('book', width / 2, usableBottom - 9, 25, colors.red);
    }

    function albumMapPage() {
      const { level, found, status } = state.albumDetail;
      btn('album-back', '‹', { x: margin, y: top, width: 40, height: headerHeight - 2 }, { size: 24, radius: 9 });
      plaque(level.title, headerEnd + 5, inner, 43, 'play-plaque');
      const statusY = headerEnd + 64;
      const caption = status === 'loading' ? '正在打开地图…' : status === 'error' ? '地图加载失败'
        : found.size ? '已找到 ' + found.size + ' 件' : '旧存档未保留藏品标记';
      if (state.albumDetail.canReplay) {
        text('重新通关可核对排名，不影响续关', margin, statusY,
          { size: 12, color: colors.green, width: inner - 104 });
        btn('album-replay', '重新挑战', { x: width - margin - 92, y: statusY - 17, width: 92, height: 32 }, { size: 14 });
      } else text(caption, width / 2, statusY, { align: 'center', size: 14, bold: true, color: colors.green });
      if (status === 'error') {
        btn('album-retry', '重新加载', { x: width * .25, y: statusY + 22, width: width * .5, height: 39 });
      }
      const artTop = statusY + 18;
      const available = Math.max(1, usableBottom - artTop);
      const imageAspect = level.width > 0 && level.height > 0 ? level.width / level.height : aspect;
      const artWidth = Math.min(width - 14, available * imageAspect);
      const artHeight = artWidth / imageAspect;
      const mapRect = { x: (width - artWidth) / 2, y: artTop,
        width: artWidth, height: artHeight, imageAspect, contain: true };
      if (status !== 'ready') {
        if (status === 'loading') {
          const preview = picture(level.artwork) || picture(level.thumb);
          if (preview) cropImage(preview, mapRect, 9);
        }
        return;
      }
      board = mapRect;
      panel(board, colors.light, 9);
      ctx.save();
      path(board, 9);
      ctx.clip();
      drawMap(level, picture(level.artwork), found);
      ctx.restore();
      path(board, 9);
      ctx.strokeStyle = colors.green;
      ctx.lineWidth = 1.75;
      ctx.stroke();
    }

    function difficultyPicker() {
      const compact = modes.length < 3;
      const source = uiArt.get('difficulty-frame')?.bounds;
      const aspect = source ? source.width / source.height : 1.21;
      const available = usableBottom - headerEnd - 16;
      const cardW = Math.min(width * .926, 480, available * aspect / 1.09);
      const cardH = cardW / aspect * (compact ? .79 : 1);
      const card = { x: (width - cardW) / 2, y: height / 2 - cardH * .47, width: cardW, height: cardH };
      const area = (x, y, w, h) => ({ x: card.x + x * cardW, y: card.y + y * cardH, width: w * cardW, height: h * cardH });

      // Measurements are relative to the blank frame so art and touch areas scale together.
      ctx.save();
      ctx.shadowColor = 'rgba(64,37,20,.34)';
      ctx.shadowBlur = 11;
      ctx.shadowOffsetY = 5;
      const framed = !compact && artInBox('difficulty-frame', card);
      ctx.restore();
      if (!framed) storyPanel(card);
      for (const [x, y, rotation] of [[.045, .105, -.72], [.955, .105, .72], [.047, .938, .72], [.953, .938, -.72]]) {
        ctx.save();
        ctx.translate(card.x + x * cardW, card.y + y * cardH);
        ctx.rotate(rotation);
        const tapeW = cardW * (y < .2 ? .065 : .054);
        const tapeH = tapeW * .38;
        const tape = { x: -tapeW / 2, y: -tapeH / 2, width: tapeW, height: tapeH };
        if (!artInBox('difficulty-tape', tape)) box(tape, colors.gold, colors.rim, 1.5);
        ctx.restore();
      }

      const title = area(.18, compact ? -.098 : -.071, .64, compact ? .29 : .23);
      if (!artInBox('difficulty-heading', title)) {
        plaque('选择难度', title.y, title.width, title.height);
      }

      const icons = { 8: 'difficulty-books', 20: 'difficulty-magnifier', 40: 'difficulty-satchel' };
      const fallbackIcons = { 8: 'book', 20: 'search', 40: 'bag' };
      const tileArt = uiArt.get('difficulty-tile');
      const tileImage = picture(tileArt.path);
      const rowGap = cardH * .03;
      const rowSpace = cardH * (compact ? .53 : .62);
      const rowHeight = Math.min(70, (rowSpace - (modes.length - 1) * rowGap) / modes.length);
      const rowsHeight = modes.length * rowHeight + (modes.length - 1) * rowGap;
      const rowsTop = card.y + (compact ? .19 : .17) * cardH + (rowSpace - rowsHeight) / 2;
      modes.forEach((mode, index) => {
        const tile = { x: card.x + cardW * .073, y: rowsTop + index * (rowHeight + rowGap),
          width: cardW * .854, height: rowHeight };
        const pool = unclearedScenes(levels, mode.count, profile.clearedMaps);
        const remaining = pool.length;
        const empty = remaining === 0;
        const exhausted = empty && state.catalogConfirmed !== false;
        if (tileImage) {
          // Stretch the middle of the art, preserving the hand-drawn corners.
          const { x, y, width: artWidth, height: artHeight } = tileArt.bounds;
          const cap = Math.round(artHeight * .35);
          const endWidth = cap * tile.height / artHeight;
          ctx.drawImage(tileImage, x, y, cap, artHeight, tile.x, tile.y, endWidth, tile.height);
          ctx.drawImage(tileImage, x + cap, y, artWidth - cap * 2, artHeight,
            tile.x + endWidth, tile.y, tile.width - endWidth * 2, tile.height);
          ctx.drawImage(tileImage, x + artWidth - cap, y, cap, artHeight,
            tile.x + tile.width - endWidth, tile.y, endWidth, tile.height);
        } else box(tile, '#fff0d1', colors.green, 11, 1.8);
        const icon = { x: tile.x + tile.height * .23, y: tile.y + tile.height * .12,
          width: tile.height * .88, height: tile.height * .73 };
        ctx.save();
        if (exhausted) ctx.globalAlpha *= .65;
        if (!artInBox(icons[mode.count], icon)) {
          glyph(fallbackIcons[mode.count], icon.x + icon.width / 2, icon.y + icon.height / 2, icon.height * .65, colors.redShadow);
        }
        ctx.restore();
        const separator = tile.x + tile.height * 1.35;
        const midY = tile.y + tile.height * .48;
        line(separator, tile.y + tile.height * .19, separator, tile.y + tile.height * .77, '#ae7b3c');

        const board = resumableBoard(levels, mode.count, profile);
        const continuing = Boolean(resumableLevel(levels, mode.count, profile, state.definitions)
          || (board?.revision && board.items?.length));
        const label = empty ? (exhausted ? '已全通关' : '检查新图')
          : continuing ? '继续' : '开始';
        const badgeWidth = tile.width * .31;
        const badgeHeight = tile.height * .49;
        const badge = { x: tile.x + tile.width * .945 - badgeWidth, y: midY - badgeHeight / 2,
          width: badgeWidth, height: badgeHeight };
        const labelX = (separator + badge.x) / 2;
        const labelWidth = badge.x - separator - 12;
        text(mode.label, labelX, midY - tile.height * .115, {
          size: Math.min(29, tile.height * .51), color: exhausted ? '#786858' : '#47291a',
          serif: true, bold: true, align: 'center', width: labelWidth, inkWeight: tile.height * .013,
        });
        if (remaining > 0) {
          text('剩 ' + remaining + ' 张', labelX, midY + tile.height * .235, {
            size: Math.min(12, Math.max(9, tile.height * .17)), color: exhausted ? '#8a7f72' : '#8a6444',
            align: 'center', width: labelWidth,
          });
        }
        box(badge, exhausted ? '#786858' : '#b34428', exhausted ? '#66594b' : '#9c3c24', badge.height * .34, .7);
        text(label, badge.x + badge.width / 2, midY,
          { size: Math.min(16, badge.height * .59), bold: true,
            color: '#fff3dc', align: 'center', width: badgeWidth - 5 });
        if (!exhausted) buttons.push({ id: 'mode:' + mode.count, ...tile });
      });

      const cancel = area(.093, compact ? .793 : .83, .814, compact ? .145 : .108);
      const radius = cancel.height / 2;
      path({ ...cancel, y: cancel.y + 2.5 }, radius);
      ctx.strokeStyle = '#476149';
      ctx.lineWidth = 2.2;
      ctx.stroke();
      box(cancel, 'rgba(255,244,219,.26)', '#315646', radius, 1.6);
      text('取消', width / 2, cancel.y + cancel.height * .5,
        { size: cancel.height * .57, serif: true, bold: true, color: '#47291a', align: 'center', inkWeight: cancel.height * .022 });
      buttons.push({ id: 'close-overlay', ...cancel });
    }

    function howToPlay() {
      const bounds = uiArt.get('help-frame')?.bounds;
      const aspect = bounds ? bounds.width / bounds.height : .9;
      const available = usableBottom - headerEnd - 16;
      const cardW = Math.min(width * .843, 441, available * aspect / 1.1);
      const cardH = cardW / aspect;
      const card = { x: (width - cardW) / 2, y: height * .51 - cardH * .465, width: cardW, height: cardH };
      const area = (x, y, w, h) => ({ x: card.x + x * cardW, y: card.y + y * cardH, width: w * cardW, height: h * cardH });
      ctx.save();
      ctx.shadowColor = 'rgba(53,33,20,.32)';
      ctx.shadowBlur = 11;
      ctx.shadowOffsetY = 5;
      const framed = artInBox('help-frame', card);
      ctx.restore();
      if (!framed) storyPanel(card);

      const heading = area(.136, -.104, .728, .199);
      if (!artInBox('help-heading', heading)) plaque('玩法说明', heading.y, heading.width, heading.height);
      const rules = [
        ['help-find', 'search', '对照图标找物', '点中会描边，底栏补上下一件。'],
        ['help-zoom', 'zoom', '双指缩放画面', '放大后可拖动，暂停时可查看全图。'],
        ['help-hint', 'hint', '提示找出一件', '点「已找到」可查看全部清单。'],
        ['help-shield', 'shield', '点错优先用容错', '次数自动消耗，用完后点错扣 10 秒。'],
        ['help-map', 'book', '通关收藏地图', '同一张地图只收录一次。'],
      ];
      const rowH = cardH * .124;
      const titleSize = Math.min(cardW * .056, rowH * .395);
      const detailSize = Math.min(cardW * .034, rowH * .24);
      rules.forEach(([asset, icon, label, description], index) => {
        const y = card.y + cardH * .148 + index * rowH;
        if (index) line(card.x + cardW * .088, y, card.x + cardW * .912, y, '#98a286');
        const iconBox = { x: card.x + cardW * .105, y: y + rowH * .11, width: cardW * .20, height: rowH * .78 };
        if (!artInBox(asset, iconBox)) {
          const red = index === 1 || index === 4;
          box(iconBox, red ? colors.red : colors.gold, colors.green, 8, 1.45);
          glyph(icon, iconBox.x + iconBox.width / 2, iconBox.y + iconBox.height / 2, iconBox.height * .62, red ? colors.light : colors.ink);
        }
        const division = card.x + cardW * .326;
        line(division, y + rowH * .23, division, y + rowH * .78, colors.green);
        const labelX = card.x + cardW * .365;
        const maxWidth = cardW * .566;
        text(label, labelX, y + rowH * .335, { size: titleSize, serif: true, bold: true, inkWeight: titleSize * .038, width: maxWidth });
        text(description, labelX, y + rowH * .705, { size: detailSize, color: colors.muted, width: maxWidth });
      });

      const button = area(.056, .801, .888, .155);
      if (artInBox('help-button', button)) {
        const tap = area(.145, .814, .71, .126);
        text('我知道了', width / 2, button.y + button.height * .47,
          { size: Math.min(cardW * .076, button.height * .47), bold: true, color: '#fff7e6', align: 'center' });
        buttons.push({ id: 'close-overlay', ...tap });
      } else {
        btn('close-overlay', '我知道了', area(.145, .814, .71, .126), { red: true, radius: button.height / 2 });
      }
    }

    ctx.clearRect(0, 0, width, height);
    box({ x: 0, y: 0, width, height }, colors.paper, null, 0);


    if (screenName === 'home-loading') {
      text('正在打开画册…', width / 2, height * .48, { size: 16, serif: true, align: 'center', color: colors.muted });
    } else if (screenName === 'home') {
      homePage();
    } else if (screenName === 'album') {
      albumPage();
    } else if (screenName === 'album-detail') {
      albumMapPage();
    } else if (screenName === 'ranking') {
      drawRanking(ctx, state, { usableBottom, headerEnd, path, box, text, line, glyph, btn, artInBox, buttons, scrollAreas });
    } else if (screenName === 'loading' || screenName === 'load-error') {
      const error = screenName === 'load-error';
      if (!selected.tutorial) btn('home', '‹', { x: margin, y: top, width: 39, height: 33 }, { size: 22 });
      const y = headerEnd + 17;
      if (selected.tutorial) labelRibbon('新手教程', { x: width * .19, y, width: width * .62, height: 40 });
      else plaque(selected.title, y, width * .72, 44, 'play-plaque', true);
      const original = !error && picture(selected.artwork);
      const preview = original || (!error && picture(selected.thumb));
      const atlasPreview = !error && !preview && state.albumPreview?.(selected.thumb);
      const promptY = y + 67;
      text(error ? '地图加载失败' : original ? '正在准备藏品…' : '正在翻开图画…', width / 2, promptY,
        { size: 23, bold: true, serif: true, align: 'center', color: colors.redShadow });
      if (error) {
        btn('retry', '重新加载', { x: width * .18, y: promptY + 27, width: width * .64, height: 43 }, { red: true, radius: 22 });
      } else {
        const artY = promptY + 27;
        const ratio = selected.width > 0 && selected.height > 0 ? selected.width / selected.height : aspect;
        const availableHeight = Math.max(1, usableBottom - artY - 28);
        const previewWidth = Math.min(inner - 12, availableHeight * ratio);
        const artHeight = previewWidth / ratio;
        if (preview || atlasPreview) {
          cropImage(preview || atlasPreview.image,
            { x: (width - previewWidth) / 2, y: artY, width: previewWidth, height: artHeight }, 10, atlasPreview?.tile);
        } else {
          const bookH = Math.min(223, width * .55, artHeight * .6);
          const bookY = artY + (artHeight - bookH) * .27;
          if (state.loadingBook) {
            const scale = Math.min(width * .64 / state.loadingBook.width, bookH / state.loadingBook.height);
            const w = state.loadingBook.width * scale;
            ctx.drawImage(state.loadingBook, (width - w) / 2, bookY, w, state.loadingBook.height * scale);
          } else glyph('book', width / 2, bookY + bookH / 2, Math.min(bookH * .62, 96), colors.red);
        }
      }
      meadow();
    } else if (screenName === 'play') {
      const tutorial = Boolean(selected.tutorial);
      const compact = height < 740;
      const bannerY = tutorial ? headerEnd + 3 : Math.max(state.homeTop ?? top, headerEnd - 11);
      const bannerH = tutorial ? Math.round(Math.min(65, width * .152)) : Math.min(compact ? 44 : 51, width * .124);
      const heading = guest ? '好友协作' : tutorial ? '新手教程' : selected.title;
      if (tutorial) framedHeading('tutorial-title', heading, bannerY, width * .72, bannerH);
      else plaque(heading, bannerY, width * .68, bannerH, 'play-plaque', true, guest ? undefined : selected.difficulty);
      const statsY = bannerY + bannerH + (tutorial ? 5 : 7);

      const statsW = Math.min(width * (tutorial ? .76 : .83), 355);
      const statsGap = tutorial ? 16 : Math.round(width * .054);
      const pillW = (statsW - statsGap) / 2;
      const statsX = (width - statsW) / 2;
      const clockX = statsX + pillW + statsGap;
      const clockLabel = round.timeLimit === null ? '不限时' : '剩余 ' + formatTime(remaining(round, now));
      for (const x of [statsX, clockX]) {
        const pill = { x, y: statsY, width: pillW, height: 26 };
        if (!tutorial) box({ ...pill, y: pill.y + 2 }, '#e4be81', null, 9);
        box(pill, colors.light, colors.rim, 9);
      }
      if (!guest) {
        glyph('list', statsX + (tutorial ? 11 : pillW * .19), statsY + 13, tutorial ? 12 : 16, colors.rim);
        buttons.push({ id: 'inventory', x: statsX - 2, y: statsY - 2, width: pillW + 4, height: 30 });
      }
      if (!tutorial) glyph('clock', clockX + pillW * .21, statsY + 13, 18, colors.rim);
      const splitX = statsX + pillW * (tutorial ? .52 : .64);
      text('已找到', splitX - 3, statsY + 13, { size: 13, bold: true, align: 'right' });
      text(round.found.size + '/' + selected.targets.length, splitX + 2, statsY + 13,
        { size: 15, bold: true, color: colors.red, width: pillW - (splitX - statsX) - 6 });
      text(clockLabel, clockX + pillW * (tutorial ? .5 : .61), statsY + 13,
        { size: 13, bold: true, align: 'center', width: pillW * (tutorial ? .9 : .7) });
      line(clockX - statsGap / 2, statsY + 4, clockX - statsGap / 2, statsY + 22);

      const questionH = compact ? 22 : 25;
      const questionY = statsY + 33;
      const playMargin = tutorial ? 6 : Math.round(width * .043);
      const playWidth = width - playMargin * 2;
      const imageAspect = selected.width > 0 && selected.height > 0 ? selected.width / selected.height : aspect;
      const wideMap = !tutorial && imageAspect > 1;
      const overviewWidth = wideMap ? Math.min(118, playWidth * .33, 54 * imageAspect) : 0;
      const overview = wideMap ? {
        x: width - playMargin - overviewWidth, y: questionY, width: overviewWidth, height: overviewWidth / imageAspect,
      } : null;
      if (overview) {
        text('左右拖动 · 点小图定位', playMargin + 3, questionY + Math.max(questionH, overview.height) / 2,
          { size: 13, bold: true, color: colors.muted, width: playWidth - overviewWidth - 12 });
      }
      const trayHeight = Math.round(tutorial ? Math.min(60, Math.max(43, width * .122))
        : Math.min(compact ? 49 : 58, Math.max(46, width * .14)));
      const toolHeight = tutorial ? 38 : 42;
      const stripHeight = wideMap ? Math.max(questionH, overview.height) : 0;
      const playTop = tutorial ? questionY : questionY + stripHeight + (wideMap ? 6 : 4);
      const trayGap = tutorial ? 5 : 8;
      const toolGap = tutorial ? 7 : compact ? 12 : 16;
      const stageHeight = Math.max(28, usableBottom - toolHeight - trayHeight - playTop - trayGap - toolGap);
      const artWidth = wideMap ? playWidth : Math.min(playWidth, stageHeight * imageAspect);
      const artHeight = wideMap ? stageHeight : artWidth / imageAspect;
      const sceneY = playTop + (tutorial ? (stageHeight - artHeight) * .43 : 0);
      board = { x: (width - artWidth) / 2, y: sceneY, width: artWidth, height: artHeight, imageAspect, contain: true };
      if (overview) {
        board.overviewZoom = board.height / fitImage(board).height;
        if (state.initializeMapView) view = initialMapView = centerMapView(board, board.overviewZoom, 0, .5);
      }
      if (state.resizeMapView) {
        const { x, y, zoomFactor, fullImage } = state.resizeMapView;
        const minimum = minimumZoom(board);
        const zoom = fullImage ? minimum : clampZoom(board, zoomFactor * (board.overviewZoom ?? minimum));
        view = initialMapView = centerMapView(board, zoom, x, y);
      }
      const pauseSize = Math.round(Math.min(43, width * .107));
      const pause = { x: tutorial ? board.x + 4 : playMargin, y: bannerY + (bannerH - pauseSize) / 2, width: pauseSize, height: pauseSize };
      if (guest) btn('coop-leave', '‹', pause, { light: true, size: 23, radius: 9 });
      else btn('pause', '', pause, { red: true, icon: 'pause', iconSize: 23, radius: 9 });
      const trayY = sceneY + artHeight + trayGap;
      const toolY = trayY + trayHeight + toolGap;
      const trayWidth = tutorial ? board.width : Math.min(width * .93, Math.max(board.width + width * .022, 356));
      const toolWidth = Math.min(inner, Math.max(280, trayWidth));
      const toolX = (width - toolWidth) / 2;

      const boardRadius = tutorial ? 9 : 13;
      panel(board, colors.light, boardRadius);
      const scene = picture(selected.artwork);
      if (scene) {
        ctx.save();
        path(board, boardRadius);
        ctx.clip();
        drawMap(selected, scene, round.found);
        if (tutorialGuide) {
          const { target, hand, elapsedMs } = tutorialGuide;
          traceTarget(target, displayed);
          ctx.lineWidth = 5;
          ctx.strokeStyle = colors.white;
          ctx.stroke();
          ctx.lineWidth = 2.5;
          ctx.strokeStyle = colors.red;
          ctx.stroke();
          if (hand) {
            const x = displayed.x + target.hint[0] * displayed.width;
            const y = displayed.y + target.hint[1] * displayed.height;
            const handSize = Math.max(44, Math.min(63, board.width * .15));
            const offset = 4 * (1 + Math.cos(elapsedMs * Math.PI / 470));
            ctx.save();
            ctx.translate(x + offset, y + offset);
            if (x > board.x + board.width - handSize - 9) ctx.scale(-1, 1);
            ctx.drawImage(hand, 5, 0, handSize, handSize);
            ctx.restore();
          }
        }
        const marker = coop?.snapshot?.marker;
        if (marker) {
          const x = displayed.x + marker.x * displayed.width;
          const y = displayed.y + marker.y * displayed.height;
          ctx.beginPath();
          ctx.arc(x, y, 11, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(19,121,96,.23)';
          ctx.fill();
          ctx.strokeStyle = '#fff9e8';
          ctx.lineWidth = 5;
          ctx.stroke();
          ctx.strokeStyle = '#18755f';
          ctx.lineWidth = 2.5;
          ctx.stroke();
        }
        ctx.restore();
        if (overview) {
          ctx.save();
          path(overview, 5);
          ctx.clip();
          const image = overviewImage(scene, overview, state.displayDensity ?? 1);
          if (image === scene) ctx.imageSmoothingQuality = 'high';
          try {
            ctx.drawImage(image, overview.x, overview.y, overview.width, overview.height);
          } catch (error) {
            if (image === scene) throw error;
            overviewCache.image = scene;
            ctx.imageSmoothingQuality = 'high';
            ctx.drawImage(scene, overview.x, overview.y, overview.width, overview.height);
          }
          const left = Math.max(0, (board.x - displayed.x) / displayed.width);
          const top = Math.max(0, (board.y - displayed.y) / displayed.height);
          const right = Math.min(1, (board.x + board.width - displayed.x) / displayed.width);
          const bottom = Math.min(1, (board.y + board.height - displayed.y) / displayed.height);
          const visible = { x: overview.x + left * overview.width, y: overview.y + top * overview.height,
            width: (right - left) * overview.width, height: (bottom - top) * overview.height };
          box(visible, 'rgba(255,194,75,.26)', colors.red, 0, 2);
          ctx.restore();
          path(overview, 5);
          ctx.strokeStyle = colors.green;
          ctx.lineWidth = 1.5;
          ctx.stroke();
          buttons.push({ ...overview, id: 'map-overview' });
        }
      }
      path(board, boardRadius);
      ctx.strokeStyle = colors.green;
      ctx.lineWidth = tutorial ? 1.75 : 2.2;
      ctx.stroke();

      const tray = { x: (width - trayWidth) / 2, y: trayY, width: trayWidth, height: trayHeight };
      if (tutorial) box(tray, colors.light, colors.green, 9, 1.7);
      else playTray(tray);
      const trayInset = tutorial ? 4 : 10;
      const tileWidth = (tray.width - trayInset * 2) / 8;
      const trayLeft = tray.x + trayInset;
      const trayRight = trayLeft + 8 * tileWidth;
      const motion = state.trayMotion;
      const waiting = motion?.after ?? waitingTargets(selected.targets, state.trayFound || round.found, selected.targets.length);
      const scrollLimit = count => Math.max(0, (count - 8) * tileWidth);
      const maxOffset = scrollLimit(waiting.length);
      const trayScroll = (offsets.tray ?? 0) * tileWidth;
      const offset = Math.min(trayScroll, maxOffset);
      if (maxOffset > 0) scrollAreas.push({ ...tray, id: 'tray', axis: 'x', maxOffset, step: tileWidth });
      const first = Math.round(offset / tileWidth);
      trayIds = waiting.slice(first, first + 8).map(target => target.id);
      const earlierOffset = motion ? Math.min(trayScroll, scrollLimit(motion.before.length)) : offset;
      const shift = motion ? 1 - (1 - Math.max(0, (motion.progress - .38) / .62)) ** 3 : 1;
      const shownOffset = earlierOffset + (offset - earlierOffset) * shift;
      for (let index = 1; index <= 8; index++) {
        const x = trayLeft + index * tileWidth - shownOffset % tileWidth;
        const pad = tutorial ? 7 : 12;
        if (x < trayRight - 1) line(x, trayY + pad, x, trayY + tray.height - pad, '#d5aa72');
      }
      function trayItem(target, index, opacity = 1, scale = 1) {
        const tile = { x: trayLeft + index * tileWidth - shownOffset, y: tray.y + 3, width: tileWidth, height: tray.height - 6 };
        const left = Math.max(trayLeft, tile.x);
        const right = Math.min(trayRight, tile.x + tile.width);
        if (right <= left) return;
        if (!round.found.has(target.id)) buttons.push({ id: 'tray:' + target.id, x: left, y: tile.y, width: right - left, height: tile.height });
        if (state.trayPreview === target.id) box(tile, '#f9dda0', null, 6);
        ctx.save();
        ctx.globalAlpha = opacity;
        const cx = tile.x + tile.width / 2, cy = tile.y + tile.height / 2;
        ctx.translate(cx, cy); ctx.scale(scale, scale); ctx.translate(-cx, -cy);
        item(target, selected.targets.indexOf(target), tile, 'tray', tutorial ? .81 : .86);
        ctx.restore();
      }
      ctx.save();
      if (tutorial) path(tray, 9);
      else path({ x: trayLeft, y: tray.y + 7, width: tray.width - trayInset * 2, height: tray.height - 14 });
      ctx.clip();
      if (motion && motion.progress < .38) {
        const fade = motion.progress / .38;
        motion.before.forEach((target, index) => {
          if (target.id === motion.id) trayItem(target, index, 1 - fade, 1 - fade * .35);
          else trayItem(target, index);
        });
      } else {
        waiting.forEach((target, index) => {
          const from = motion?.before.indexOf(target) ?? index;
          trayItem(target, from + (index - from) * shift);
        });
      }
      ctx.restore();

      if (maxOffset > 0) {
        const span = trayRight - trayLeft;
        const indicatorWidth = span * 8 / waiting.length;
        const barY = trayY + tray.height - (tutorial ? 4 : 9);
        box({ x: trayLeft, y: barY, width: span, height: 3 }, 'rgba(169,111,55,.22)', null, 1.5);
        box({ x: trayLeft + (span - indicatorWidth) * offset / maxOffset, y: barY,
          width: indicatorWidth, height: 3 }, '#a96f37', null, 1.5);
      }

      const preview = selected.targets.find(target => target.id === state.trayPreview && !round.found.has(target.id));
      if (preview && !overlay && finishProgress == null) {
        const cardWidth = Math.min(225, tray.width - 18);
        const card = { x: (width - cardWidth) / 2, y: tray.y - 61, width: cardWidth, height: 54 };
        storyPanel(card, 12);
        item(preview, selected.targets.indexOf(preview), { x: card.x + 8, y: card.y, width: 55, height: 54 }, 'tray');
        text(preview.label, card.x + 69, card.y + 27, { size: 17, bold: true, width: card.width - 101 });
        text('×', card.x + card.width - 18, card.y + 27, { size: 20, bold: true, align: 'center', color: colors.muted });
        buttons.push({ id: 'dismiss-tray-preview', ...card });
      }

      if (state.tapFeedback && !overlay && finishProgress == null) {
        const { penalty, text: label } = state.tapFeedback;
        const feedbackW = penalty ? pillW : Math.min(158, inner);
        const feedback = { x: penalty ? Math.min(clockX, board.x + board.width - feedbackW - 6) : (width - feedbackW) / 2,
          y: penalty && tutorial ? statsY + 29 : board.y + 9, width: feedbackW, height: penalty ? 23 : 30 };
        box(feedback, penalty ? colors.red : colors.green, '#fff3d7', 15, 1.2);
        text(label, feedback.x + feedback.width / 2, feedback.y + feedback.height / 2,
          { size: penalty ? 12 : 14, bold: true, align: 'center', color: colors.light, width: feedback.width - 8 });
      }

      if (finishProgress != null) {
        buttons.length = 0;
        scrollAreas.length = 0;
        finishTransition();
        return { buttons, board, scrollAreas, trayIds };
      }
      const tolerance = Number.isInteger(round.mistakePasses) ? {
        id: 'tolerance', label: '容错', icon: 'shield', light: true, interactive: false,
        badge: round.mistakePasses, disabled: round.mistakePasses === 0,
      } : null;
      function skillButton({ id, label, ...options }, x, w) {
        const rect = { x, y: toolY, width: w, height: toolHeight };
        btn(id, label, rect, { ...options, size: w < 103 ? 11 : 14, iconSize: w < 103 ? 15 : 18, radius: 22 });
        skills.push({ id, ...rect });
      }
      if (guest) {
        const guestLabel = round.status === 'timeout' ? '本局时间到'
          : coop?.phase === 'reconnecting' ? '正在重连…' : !coop?.snapshot?.hostOnline ? '等待房主重连…'
          : coop?.snapshot?.progress.paused ? '房主已暂停' : '点击藏物，进度实时共享';
        const toleranceW = tolerance ? toolWidth * .26 : 0;
        const inventoryW = toolWidth * (tolerance ? .28 : .36);
        const inventoryX = toolX + toolWidth - inventoryW - (tolerance ? toleranceW + 6 : 0);
        const textW = inventoryX - toolX - 8;
        text(guestLabel, toolX + textW / 2, toolY + 21, { size: 13, bold: true, align: 'center', width: textW });
        btn('inventory', '物品清单', { x: inventoryX, y: toolY, width: inventoryW, height: 42 },
          { light: true, size: 12, radius: 20 });
        if (tolerance) skillButton(tolerance, toolX + toolWidth - toleranceW, toleranceW);
      } else if (round.status === 'completed') {
        buttons.length = 0;
      } else if (selected.tutorial) {
        const message = tutorialGuide?.first ? '先点红框里的苹果' : tutorialGuide ? '试着找找「' + tutorialGuide.target.label + '」'
          : '对照图标，找剩下的 ' + (selected.targets.length - round.found.size) + ' 件';
        labelRibbon(message, { x: board.x + board.width * .055, y: toolY, width: board.width * .89, height: toolHeight - 3 }, true);
      } else {
        const gap = 6;
        const tools = [
          { id: 'hint', label: '提示', icon: 'hint', badge: round.hints, disabled: round.hints === 0 },
        ];
        if (!state.offline) tools.push({ id: 'friend',
          label: coop?.role === 'host' && coop.phase === 'connecting' ? '正在连接' : '好友协作', icon: 'people', red: true });
        if (tolerance) tools.push(tolerance);
        const col = (toolWidth - gap * (tools.length - 1)) / tools.length;
        tools.forEach((tool, index) => skillButton(tool, toolX + (col + gap) * index, col));
      }
      const skill = !overlay && skills.find(item => item.id === state.skillHelp);
      if (skill) {
        const [title, ...description] = {
          hint: ['提示', '直接找出一件尚未找到的藏品。', '每次使用消耗一次提示。'],
          friend: ['好友协作', '邀请好友加入当前这局。', '同步找物进度，共用容错次数。'],
          tolerance: ['容错', '每次点错自动用掉 1 次。', '次数用完后，点错扣 10 秒。'],
        }[skill.id];
        const cardW = Math.min(255, inner);
        const cardH = 87;
        const center = skill.x + skill.width / 2;
        const card = { x: Math.max(margin, Math.min(width - margin - cardW, center - cardW / 2)),
          y: skill.y - cardH - 8 >= headerEnd ? skill.y - cardH - 8 : skill.y + skill.height + 8,
          width: cardW, height: cardH };
        storyPanel(card);
        const centerX = card.x + card.width / 2;
        text(title, centerX, card.y + 21, { size: 16, bold: true, color: colors.green, align: 'center' });
        description.forEach((label, index) => text(label, centerX, card.y + 44 + 18 * index,
          { size: 12, align: 'center', width: card.width - 18 }));
      }
    } else if (screenName === 'result') {
      const win = round.status === 'completed';
      const searchName = state.completedTrialSearch;
      const completedPool = state.completedMapPool;
      if (win) victoryHeading(resultTop);
      else labelRibbon('时间到', { x: width * .19, y: resultTop + 13, width: width * .62, height: 53 }, true);
      const controlsY = usableBottom - 52;
      const sceneY = resultTop + (win ? resultHeadingHeight : 74) + 5 + (completedPool ? 23 : 0);
      if (completedPool) text('所有地图都找齐了！', width / 2, sceneY - 12,
        { size: 15, bold: true, align: 'center', color: colors.green });
      const searchHeight = searchName ? Math.min(76, width * .21) : 0;
      const sceneH = controlsY - sceneY - 65 - searchHeight;
      const card = { x: margin + 4, y: sceneY, width: inner - 8, height: sceneH };
      storyPanel(card);
      labelRibbon(selected.title, { x: width * .25, y: sceneY + 10, width: width * .50, height: 28 });
      const mapArea = { x: card.x + 10, y: card.y + 48, width: card.width - 20, height: card.height - 60 };
      const scene = picture(selected.artwork);
      if (scene) {
        const resultBoard = { ...mapArea, contain: true, imageAspect: scene.width / scene.height };
        const image = fitImage(resultBoard);
        ctx.save();
        path(image, 10);
        ctx.clip();
        drawMap(selected, scene, round.found, resultBoard, { x: 0, y: 0, zoom: 1 });
        ctx.restore();
        box(image, 'rgba(0,0,0,0)', colors.green, 10);
      } else cropImage(picture(selected.thumb), mapArea, 10);
      const seconds = Math.max(0, Math.min(round.timeLimit ?? Infinity, Math.floor((round.ended - round.started) / 1000)));
      if (searchName) {
        const search = { x: card.x, y: card.y + card.height + 8, width: card.width, height: searchHeight - 8 };
        box(search, '#fff0ce', colors.green, 11, 1.5);
        text('更多地图请在微信搜索', width / 2, search.y + search.height * .30,
          { size: 14, color: colors.green, bold: true, align: 'center', width: search.width - 18 });
        text(searchName, width / 2, search.y + search.height * .71,
          { size: 21, color: colors.red, serif: true, bold: true, align: 'center', width: search.width - 18 });
      }
      const stats = { x: margin + 4, y: controlsY - 52, width: inner - 8, height: 38 };
      box(stats, colors.light, colors.rim, 16);
      text(round.found.size + ' / ' + selected.targets.length, width * .29, stats.y + 19,
        { size: 21, bold: true, align: 'center', color: colors.red });
      text('用时 ' + formatTime(seconds), width * .7, stats.y + 19, { size: 15, bold: true, align: 'center' });
      line(width / 2, stats.y + 7, width / 2, stats.y + 31);
      const col = (inner - 8) / 2;
      btn('home', '返回首页', { x: margin, y: controlsY, width: col, height: 43 }, { red: true, radius: 22 });
      const empty = unclearedScenes(levels, selected.modeCount, profile.clearedMaps).length === 0;
      const exhausted = empty && state.catalogConfirmed !== false;
      const nextLabel = empty ? (exhausted ? '本难度已全通关' : '检查新地图') : '开启新一局';
      const showAlbum = completedPool || Boolean(searchName);
      btn(showAlbum ? 'album' : 'retry', showAlbum ? '查看地图图鉴' : nextLabel,
        { x: margin + col + 8, y: controlsY, width: col, height: 43 }, { disabled: exhausted && !showAlbum, radius: 22 });
    }
    if (state.openingArt) {
      buttons.length = 0;
      scrollAreas.length = 0;
      if (state.openingArt.visible) {
        box({ x: 0, y: 0, width, height }, 'rgba(53,32,20,0.35)', null, 0);
        const w = Math.min(inner - 20, 300);
        const card = { x: (width - w) / 2, y: (height - 106) / 2, width: w, height: 106 };
        storyPanel(card, 16);
        text(state.openingArt.label, width / 2, card.y + 31, { size: 18, color: colors.redShadow, align: 'center', bold: true });
        btn('cancel-opening', '取消', { x: card.x + 20, y: card.y + 58, width: w - 40, height: 31 }, { light: true });
      }
      return { buttons, board: null, viewportBoard: board, initialMapView, scrollAreas, trayIds };
    }
    if (overlay) {
      buttons.length = 0;
      scrollAreas.length = 0;
      box({ x: 0, y: 0, width, height }, 'rgba(53,32,20,0.49)', null, 0);
      if (overlay === 'difficulty') {
        difficultyPicker();
        return { buttons, board, scrollAreas, trayIds };
      }
      if (overlay === 'all-maps' || overlay === 'catalog-loading' || overlay === 'catalog-error') {
        const all = overlay === 'all-maps';
        const loading = overlay === 'catalog-loading';
        const cardHeight = loading ? 154 : 265;
        const card = { x: margin + 6, y: (height - cardHeight) / 2, width: inner - 12, height: cardHeight };
        storyPanel(card, 20);
        glyph(all ? 'trophy' : 'book', width / 2, card.y + 43, 35, colors.red);
        const title = all ? '所有地图都找齐了！' : loading ? '正在检查新地图…' : '暂时无法检查新地图';
        text(title, width / 2, card.y + 85,
          { size: 24, bold: true, serif: true, align: 'center', color: colors.red, width: card.width - 26 });
        if (loading) {
          btn('close-overlay', '取消', { x: card.x + 18, y: card.y + 100, width: card.width - 36, height: 32 },
            { light: true, radius: 14 });
        } else {
          btn(all ? 'album' : 'start', all ? '查看地图图鉴' : '重新检查',
            { x: card.x + 18, y: card.y + 119, width: card.width - 36, height: 47 }, { red: true, radius: 22 });
          btn('home', '返回首页',
            { x: card.x + 18, y: card.y + 182, width: card.width - 36, height: 43 }, { light: true, radius: 21 });
        }
        return { buttons, board, scrollAreas, trayIds };
      }
      if (overlay === 'help') {
        howToPlay();
        return { buttons, board, scrollAreas, trayIds };
      }
      const inventory = overlay === 'inventory';
      const paused = overlay === 'pause';
      const pauseControls = selected.tutorial ? 2 : 3;
      const h = inventory ? Math.min(545, height - headerEnd - bottom - 40, 174 + Math.ceil(selected.targets.length / 4) * 59)
        : overlay === 'settings' ? (state.offline ? 282 : 359) : 237 + pauseControls * 54;
      const cardWidth = inner - 14;
      const ribbonWidth = Math.min(244, cardWidth * .76);
      const rabbitHeight = Math.min(70, ribbonWidth * .29);
      const centerY = (height - h) / 2;
      const cardY = paused ? Math.max(centerY, Math.min(headerEnd + rabbitHeight + 6, usableBottom - h - 4)) : centerY;
      const card = { x: margin + 7, y: cardY, width: cardWidth, height: h };
      storyPanel(card);
      if (paused) {
        const ribbonY = card.y - 13;
        const ribbonHeight = ribbonWidth * .30;
        if (art('red-ribbon', ribbonY, ribbonWidth, ribbonHeight)) {
          art('rabbit', ribbonY + 7 - rabbitHeight, ribbonWidth * .63, rabbitHeight);
          text('游戏已暂停', width / 2, ribbonY + ribbonHeight * .36, {
            size: Math.min(22, ribbonWidth * .085), bold: true, align: 'center', color: colors.light, width: ribbonWidth * .64,
          });
        } else {
          art('rabbit', card.y - rabbitHeight, ribbonWidth * .63, rabbitHeight);
          labelRibbon('游戏已暂停', { x: (width - ribbonWidth) / 2, y: card.y + 7, width: ribbonWidth, height: 38 }, true);
        }
      } else if (inventory) {
        art('inventory-friends', card.y - 43, card.width * .53, 65);
        plaque('全部清单', card.y + 8, card.width * .72, 54, 'red-ribbon');
      } else {
        plaque('设置', card.y, card.width * .62, 54);
      }
      const wide = { x: card.x + 15, width: card.width - 30, height: 41 };
      if (inventory) {
        const progress = { x: width * .33, y: card.y + 58, width: width * .34, height: 26 };
        labelRibbon('已找到 ' + round.found.size + '/' + selected.targets.length, progress);
        const grid = { x: card.x + 11, y: card.y + 99, width: card.width - 22,
          height: card.height - 156, id: 'catalog', axis: 'y' };
        const cols = 4;
        const cell = grid.width / cols;
        grid.maxOffset = Math.max(0, Math.ceil(selected.targets.length / cols) * 59 - grid.height);
        scrollAreas.push(grid);
        ctx.save();
        path(grid);
        ctx.clip();
        const ordered = [...waitingTargets(selected.targets, round.found, selected.targets.length),
          ...[...round.found].map(id => selected.targets.find(target => target.id === id))];
        ordered.forEach((target, index) => {
          const tile = { x: grid.x + index % cols * cell, y: grid.y + Math.floor(index / cols) * 59 - Math.min(offsets.catalog, grid.maxOffset),
            width: cell - 3, height: 56 };
          if (tile.y + tile.height <= grid.y || tile.y >= grid.y + grid.height) return;
          item(target, selected.targets.indexOf(target), tile);
        });
        ctx.restore();
        btn('close-overlay', '返回画面', { ...wide, y: card.y + card.height - 51 }, { radius: 20 });
      } else if (paused) {
        btn('close-overlay', '继续寻找', { ...wide, y: card.y + 66 }, { radius: 20 });
        btn('view-reset', '查看全图', { ...wide, y: card.y + 120 }, { light: true, radius: 20 });
        if (!selected.tutorial) {
          const row = { ...wide, y: card.y + 174 };
          const activeRoom = coop?.role === 'host' && ['connecting', 'ready', 'reconnecting'].includes(coop.phase);
          if (activeRoom) {
            const side = (row.width - 8) / 2;
            btn('home', '返回首页', { ...row, width: side }, { light: true, radius: 20 });
            btn('coop-leave', '结束协作', { ...row, x: row.x + side + 8, width: side }, { light: true, radius: 20 });
          } else btn('home', '返回首页', row, { light: true, radius: 20 });
        }
        const switchY = card.y + 74 + pauseControls * 54;
        line(wide.x, switchY - 10, wide.x + wide.width, switchY - 10);
        audioControls(wide, switchY);
      } else if (state.offline) {
        audioControls(wide, card.y + 58);
        btn('close-overlay', '完成', { ...wide, y: card.y + 217 }, { red: true, radius: 20 });
      } else {
        const loginLabels = { 'signed-out': '微信登录', pending: '正在确认微信账号…',
          failed: '微信登录未完成，点击重试', unavailable: '请在微信内登录' };
        const status = state.accountStatus ?? 'unavailable';
        const row = { ...wide, y: card.y + 62 };
        if (status === 'signed-in') {
          const own = state.accountProfile;
          const changeWidth = own ? 53 : 105;
          const clearWidth = own ? 49 : 0;
          const change = { ...row, x: row.x + row.width - changeWidth - clearWidth, width: changeWidth - 5 };
          if (own) {
            const icon = { x: row.x, y: row.y + 2, width: 36, height: 36 };
            cropImage(state.accountAvatar, icon, 18);
            if (!state.accountAvatar) glyph('people', icon.x + 18, icon.y + 18, 15, colors.green);
          }
          const labelX = row.x + (own ? 44 : 4);
          text(own?.nickName || '微信已登录', labelX, row.y + row.height / 2,
            { size: 15, bold: true, width: change.x - labelX - 7 });
          btn(null, own ? '更新' : '授权头像昵称', change,
            { light: true, radius: 12, size: 12, interactive: false, disabled: !state.accountProfileAvailable });
          if (state.accountProfileAvailable) accountButton = change;
          if (own) btn('clear-account-profile', '清除',
            { ...row, x: row.x + row.width - clearWidth, width: clearWidth }, { light: true, radius: 12, size: 12 });
          text('头像和昵称仅在本机设置中显示', row.x + 3, row.y + row.height + 13, { size: 11, color: colors.muted });
        } else {
          btn('wechat-login', loginLabels[status], row,
            { light: true, radius: 14, disabled: status !== 'signed-out' && status !== 'failed' });
        }
        audioControls(wide, card.y + 134);
        btn('close-overlay', '完成', { ...wide, y: card.y + 293 }, { red: true, radius: 20 });
      }
    }
    showCoopToast();
    return { buttons, board, displayed, initialMapView, scrollAreas, trayIds, sliders, skills, accountButton };
  };
}

module.exports = { makeRenderer, layoutFor, fitImage, minimumZoom, clampZoom, clampView, centerMapView, captureMapView, isInside };

