// 2D overlay drawing: the top-down lane meter and the "reference view" annotations.

export const ZONE_COLORS = { green: '#3ddc84', yellow: '#f5c542', red: '#ff5a5a' };

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const hex = (n) => '#' + n.toString(16).padStart(6, '0');

/**
 * Top-down view of the car inside its lane.
 * o: { cx, bottom, e, headErr, laneW, carW, carL, eyeX, green, lines:[{lat,color,dashed}], s, zone, label }
 */
export function drawLaneMeter(ctx, o) {
  const W = 360, H = 128;
  const x0 = o.cx - W / 2, y0 = o.bottom - H;
  ctx.save();
  ctx.fillStyle = 'rgba(12,16,24,0.66)';
  ctx.beginPath(); ctx.roundRect(x0, y0, W, H, 14); ctx.fill();

  const top = y0 + 10, bot = y0 + H - 36;
  const span = o.laneW + 1.4;
  const sc = (W - 24) / span; // px per meter
  const X = (m) => o.cx + m * sc;

  ctx.fillStyle = '#3a3d42';
  ctx.fillRect(X(-span / 2), top, span * sc, bot - top);
  ctx.fillStyle = 'rgba(61,220,132,0.22)';
  ctx.fillRect(X(-o.green), top, 2 * o.green * sc, bot - top);

  ctx.lineWidth = 1.5;
  ctx.strokeStyle = 'rgba(61,220,132,0.85)';
  ctx.setLineDash([4, 4]);
  ctx.beginPath(); ctx.moveTo(X(0), top); ctx.lineTo(X(0), bot); ctx.stroke();

  for (const l of o.lines) {
    if (Math.abs(l.lat) > span / 2) continue;
    ctx.strokeStyle = hex(l.color);
    ctx.lineWidth = 4;
    ctx.setLineDash(l.dashed ? [12, 36] : []);
    ctx.lineDashOffset = l.dashed ? -((o.s * 4) % 48) : 0;
    ctx.beginPath(); ctx.moveTo(X(l.lat), top); ctx.lineTo(X(l.lat), bot); ctx.stroke();
  }
  ctx.setLineDash([]);

  // Car
  const cw = o.carW * sc, cl = Math.min(bot - top - 10, o.carL * sc * 0.6);
  ctx.save();
  ctx.beginPath(); ctx.rect(x0, top, W, bot - top); ctx.clip();
  ctx.translate(X(o.e), (top + bot) / 2);
  ctx.rotate(clamp(o.headErr * 8, -0.6, 0.6));
  ctx.fillStyle = ZONE_COLORS[o.zone];
  ctx.beginPath(); ctx.roundRect(-cw / 2, -cl / 2, cw, cl, 6); ctx.fill();
  ctx.fillStyle = 'rgba(20,30,45,0.85)';
  ctx.fillRect(-cw / 2 + 3, -cl / 2 + cl * 0.22, cw - 6, cl * 0.16);
  // where YOU sit
  ctx.fillStyle = '#fff';
  ctx.beginPath(); ctx.arc(o.eyeX * sc, -cl / 2 + cl * 0.5, 4, 0, Math.PI * 2); ctx.fill();
  ctx.restore();

  ctx.fillStyle = '#fff';
  ctx.font = '600 16px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(o.label, o.cx, y0 + H - 13);
  ctx.restore();
}

/** ann: { lines:[{pts:[[x,y]|null], color, width, dash}], labels:[{at:[x,y]|null, text, color, dx, dy}] } */
export function drawReference(ctx, ann, vw, vh) {
  ctx.save();
  ctx.lineCap = 'round';
  for (const ln of ann.lines) {
    const pts = ln.pts.filter(Boolean);
    if (pts.length < 2) continue;
    ctx.strokeStyle = ln.color;
    ctx.lineWidth = ln.width;
    ctx.setLineDash(ln.dash || []);
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (const p of pts.slice(1)) ctx.lineTo(p[0], p[1]);
    ctx.stroke();
  }
  ctx.setLineDash([]);
  ctx.font = '600 15px system-ui, -apple-system, sans-serif';
  for (const lb of ann.labels) {
    if (!lb.at) continue;
    const [x, y] = lb.at;
    const tw = ctx.measureText(lb.text).width + 18;
    const tx = clamp(x + lb.dx, 8 + tw / 2, vw - 8 - tw / 2), ty = clamp(y + lb.dy, 20, vh - 20);
    ctx.strokeStyle = lb.color; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(tx, ty); ctx.stroke();
    ctx.fillStyle = lb.color;
    ctx.beginPath(); ctx.arc(x, y, 6, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(12,16,24,0.85)';
    ctx.beginPath(); ctx.roundRect(tx - tw / 2, ty - 15, tw, 30, 8); ctx.fill();
    ctx.strokeStyle = lb.color; ctx.stroke();
    ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(lb.text, tx, ty + 1);
  }
  ctx.restore();
}
