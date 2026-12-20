export function contains(point, polygon) {
  const [x,y] = point;
  let inside = false;
  for (let i=0,j=polygon.length-1;i<polygon.length;j=i++) {
    const [ax,ay]=polygon[j], [bx,by]=polygon[i];
    const cross=(x-ax)*(by-ay)-(y-ay)*(bx-ax);
    if (Math.abs(cross)<1e-10 && x>=Math.min(ax,bx)-1e-10 && x<=Math.max(ax,bx)+1e-10 && y>=Math.min(ay,by)-1e-10 && y<=Math.max(ay,by)+1e-10) return true;
    if ((ay>y)!==(by>y) && x < (bx-ax)*(y-ay)/(by-ay)+ax) inside=!inside;
  }
  return inside;
}
export function locate(clientX,clientY,rect) {
  return [(clientX-rect.left)/rect.width,(clientY-rect.top)/rect.height];
}
export function hit(point,targets,found=new Set()) {
  if (point.some(v=>!Number.isFinite(v)||v<0||v>1)) return null;
  return targets.find(t=>!found.has(t.id)&&contains(point,t.points)) || null;
}
