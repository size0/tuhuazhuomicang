function pointInPolygon(x, y, points) {
  let inside = false;
  for (let index = 0, previous = points.length - 1; index < points.length; previous = index++) {
    const [ax, ay] = points[previous];
    const [bx, by] = points[index];
    const cross = (x - ax) * (by - ay) - (y - ay) * (bx - ax);
    if (Math.abs(cross) < 1e-10 && x >= Math.min(ax, bx) && x <= Math.max(ax, bx)
      && y >= Math.min(ay, by) && y <= Math.max(ay, by)) return true;
    if ((ay > y) !== (by > y) && x < ax + (bx - ax) * (y - ay) / (by - ay)) inside = !inside;
  }
  return inside;
}

function nearPolygon(x, y, points, { width, height }) {
  // Measure in displayed screen pixels so zoom does not enlarge the tap allowance.
  const tolerance = 7;
  for (let index = 0, previous = points.length - 1; index < points.length; previous = index++) {
    const [ax, ay] = points[previous];
    const [bx, by] = points[index];
    const px = (x - ax) * width;
    const py = (y - ay) * height;
    const dx = (bx - ax) * width;
    const dy = (by - ay) * height;
    const segment = dx * dx + dy * dy;
    const at = segment ? Math.max(0, Math.min(1, (px * dx + py * dy) / segment)) : 0;
    if ((px - at * dx) ** 2 + (py - at * dy) ** 2 <= tolerance ** 2) return true;
  }
  return false;
}

function resolveTargetTap(x, y, targets, found, inactive = [], size) {
  const inside = ({ points }) => pointInPolygon(x, y, points);
  const exact = targets.find(target => !found.has(target.id) && inside(target));
  if (exact) return { kind: 'hit', target: exact };
  if (targets.some(target => found.has(target.id) && inside(target))) return { kind: 'ignore' };
  if (inactive.some(inside)) return { kind: 'inactive' };
  if (size) {
    const near = ({ points }) => nearPolygon(x, y, points, size);
    const nearby = targets.filter(near);
    if (inactive.some(near)) return { kind: nearby.length ? 'ignore' : 'inactive' };
    if (nearby.length === 1 && !found.has(nearby[0].id)) return { kind: 'hit', target: nearby[0], snapped: true };
    if (nearby.length) return { kind: 'ignore' };
  }
  return { kind: 'miss' };
}

function createRound(level, now) {
  return {
    started: now, timeLimit: level.timeLimit, hints: level.hintCount, found: new Set(),
    status: 'playing', ended: null, hint: null,
    mistakePasses: level.mistakePasses ?? 0,
  };
}

function remaining(round, now) {
  if (round.timeLimit === null) return Infinity;
  const seconds = Math.floor(((round.ended ?? now) - round.started) / 1000);
  return Math.max(0, round.timeLimit - Math.max(0, seconds));
}

function formatTime(seconds) {
  const pad = value => String(value).padStart(2, '0');
  return pad(Math.floor(seconds / 60)) + ':' + pad(seconds % 60);
}

const missPenaltySeconds = 10;

function applyMiss(round, now) {
  if (round.status !== 'playing' || round.timeLimit === null || remaining(round, now) === 0) return null;
  if (round.mistakePasses > 0) {
    round.mistakePasses--;
    return 'protected';
  }
  round.started -= missPenaltySeconds * 1000;
  return 'penalty';
}

function waitingTargets(targets, found, count) {
  return targets.filter(target => !found.has(target.id)).slice(0, count);
}

module.exports = { applyMiss, missPenaltySeconds, waitingTargets, pointInPolygon, resolveTargetTap, createRound, remaining, formatTime };
