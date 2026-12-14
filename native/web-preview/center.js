// Alignment check, run in the preview's page: every card, button and field wider than 40 %
// of the screen, with its left and right distance to the screen's edge. Lists the uneven
// ones, and the set of margins each screen uses.
// Usage: (await import('/center.js')).center(360, [['plans', 'elder'], …])
export async function center(w, screens) {
  const out = {};
  for (const [name, role, more = ''] of screens) {
    const f = document.createElement('iframe');
    f.style.cssText = `position:fixed;left:0;top:0;width:${w}px;height:1000px;opacity:0;pointer-events:none`;
    f.src = `/?c=${Date.now()}#screen=${name}&role=${role}&w=${w}${more}`;
    document.body.appendChild(f);
    await new Promise((r) => { f.onload = r; });
    await new Promise((r) => setTimeout(r, 1300));
    const uneven = [], margins = {};
    for (const e of f.contentDocument.querySelectorAll('#root *')) {
      if (e.closest('svg')) continue;
      const s = f.contentWindow.getComputedStyle(e), b = e.getBoundingClientRect();
      const boxy = s.backgroundColor !== 'rgba(0, 0, 0, 0)' || parseFloat(s.borderTopWidth) > 0;
      if (!boxy || b.width < w * 0.4 || b.height < 12 || b.width >= w - 1) continue;
      // inside another card: its place there is that card's business
      let inCard = false;
      for (let p = e.parentElement; p && p.id !== 'root'; p = p.parentElement) {
        const ps = f.contentWindow.getComputedStyle(p), pb = p.getBoundingClientRect();
        if (ps.backgroundColor !== 'rgba(0, 0, 0, 0)' && pb.width < w - 1) { inCard = true; break; }
      }
      if (inCard) continue;
      const L = Math.round(b.left * 10) / 10, R = Math.round((w - b.right) * 10) / 10;
      margins[`${L}/${R}`] = (margins[`${L}/${R}`] ?? 0) + 1;
      if (Math.abs(L - R) > 1) uneven.push(`${L}|${R} ${(e.textContent || e.placeholder || '').slice(0, 28)}`);
    }
    out[`${name} ${role}${more}`] = { uneven, margins: Object.entries(margins).map(([k, n]) => `${k}×${n}`).join(' ') };
    f.remove();
  }
  return out;
}
