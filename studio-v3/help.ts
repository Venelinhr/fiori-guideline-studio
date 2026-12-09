// v3 manual page (docs/v3/help.html): the 12 steps are drawn from flow.ts, the same data as the guide in the editor.
import { STEPS, type Variant } from "./flow";

const h = (tag: string, cls = "", text = ""): HTMLElement => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };

// A small sketch of a layout: grey lines are text, the box is a picture.
function sketch(v: Variant): HTMLElement {
  const w = h("div", "wf"); w.setAttribute("aria-hidden", "true");
  const lines = (n: number) => { const d = h("div", "ln"); for (let i = 0; i < n; i++) d.append(h("i")); return d; };
  const img = (cls = "") => h("div", `im ${cls}`);
  const head = () => h("div", "hd");
  const L = v.layout;
  if (L === "cols-sub") { for (let i = 0; i < 2; i++) { const c = h("div", "cols"); c.append(lines(3), img("sm")); w.append(head(), c); } }
  else if (L === "cols-nosub") { const c = h("div", "cols"); c.append(lines(4), img("sm")); w.append(lines(2), c); }
  else if (L === "full-sub") { w.append(lines(1)); for (let i = 0; i < 2; i++) w.append(head(), lines(2), img()); }
  else if (L === "big") w.append(lines(2), lines(3), img());
  else if (L === "full-inline") { w.append(lines(1)); for (let i = 0; i < 2; i++) w.append(head(), lines(2), img()); }
  else if (/table/i.test(v.desc)) { w.append(lines(2), h("div", "tb"), lines(1)); }
  else if (/Do and Don/i.test(v.desc)) { const c = h("div", "cols"); c.append(lines(3), lines(3)); w.append(c, h("div", "tip")); }
  else if (/columns of links/i.test(v.desc)) { const c = h("div", "cols c3"); c.append(lines(3), lines(3), lines(3)); w.append(c); }
  else w.append(lines(2), img(), lines(2));
  return w;
}

const list = document.getElementById("steps")!;
STEPS.forEach((s, i) => {
  const sec = h("section", "step"); sec.id = `step-${s.id}`;
  const t = h("h3", "", `${i + 1}. ${s.title}`); if (s.optional) t.append(h("span", "opt", "You can skip it"));
  sec.append(t, h("p", "what", s.what));
  const ul = h("ul", ""); s.needs.forEach((n) => ul.append(h("li", "", n))); sec.append(ul);
  sec.append(h("p", "ex", `Example: ${s.example}`), h("p", "tip", `Tip: ${s.tip}`));
  const vs = h("div", "variants");
  for (const v of s.variants) { const c = h("figure", "var"); c.append(sketch(v)); const cap = h("figcaption", ""); cap.append(h("b", "", s.variants.length > 1 ? v.name : "Layout"), h("span", "", v.desc)); c.append(cap); vs.append(c); }
  sec.append(vs); list.append(sec);
  const a = h("a", "", `${i + 1}. ${s.title}`) as HTMLAnchorElement; a.href = `#step-${s.id}`; document.getElementById("stepnav")!.append(a);
});
