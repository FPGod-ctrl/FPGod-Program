"""Render LinkedIn carousels (1080x1350) from carousels.json via headless Edge."""
import json, os, subprocess, sys, html, pathlib, time
HERE = pathlib.Path(__file__).resolve().parent
EDGE = r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
OUT = HERE / "out"; OUT.mkdir(exist_ok=True)
e = html.escape

def md(s):  # **bold** -> <b>
    s = e(s); parts = s.split("**")
    return "".join(f"<b>{p}</b>" if i % 2 else p for i, p in enumerate(parts))

CSS = """
@page { size: 1080px 1350px; margin: 0 }
* { box-sizing: border-box; margin: 0; padding: 0 }
body { font-family: Inter, sans-serif; -webkit-print-color-adjust: exact; print-color-adjust: exact }
.s { width: 1080px; height: 1350px; position: relative; overflow: hidden; page-break-after: always; padding: 110px 96px 0 }
.dark { background: #153753; color: #fff }
.light { background: #F6F8FB; color: #153753 }
.dark::before, .light.top::before { content: ""; position: absolute; top: 0; left: 0; right: 0; height: 14px; background: #97D9EC }
.light::before { content: ""; position: absolute; top: 0; left: 0; right: 0; height: 14px; background: #153753 }
.logo { height: 100px; margin-bottom: 80px; display: block }
.kick { font-family: Montserrat; font-weight: 600; letter-spacing: 5px; font-size: 25px; color: #97D9EC; text-transform: uppercase; margin-bottom: 36px }
.light .kick { color: #2A7A96 }
h1 { font-family: Montserrat; font-weight: 800; font-size: 96px; line-height: 1.08; letter-spacing: -1px }
h1 .hl { color: #97D9EC }
h2 { font-family: Montserrat; font-weight: 800; font-size: 66px; line-height: 1.12; letter-spacing: -0.5px; margin-bottom: 70px }
.sub { font-size: 42px; line-height: 1.35; color: #C9D6E2; margin-top: 50px; max-width: 820px }
.bar { width: 120px; height: 9px; background: #97D9EC; margin-top: 70px }
.circle { position: absolute; right: -200px; top: 740px; width: 380px; height: 380px; border-radius: 50%; background: #97D9EC; opacity: .95 }
.swipe { position: absolute; left: 96px; bottom: 150px; font-family: Montserrat; font-weight: 600; font-size: 32px; color: #97D9EC }
ul { list-style: none }
li { position: relative; padding-left: 56px; font-size: 39px; line-height: 1.42; margin-bottom: 48px }
li::before { content: ""; position: absolute; left: 0; top: 18px; width: 22px; height: 22px; border-radius: 50%; background: #97D9EC }
li b { font-weight: 700 }
.call { background: #E3F3F9; border-radius: 18px; padding: 40px 44px; font-size: 36px; line-height: 1.42; margin-top: 10px }
ol { list-style: none; counter-reset: n }
ol li { padding-left: 70px; font-size: 40px; margin-bottom: 44px }
ol li::before { counter-increment: n; content: counter(n); width: 40px; height: 40px; top: 8px; font: 700 20px Montserrat; color: #153753; display: flex; align-items: center; justify-content: center }
.foot { position: absolute; left: 96px; right: 96px; bottom: 60px; border-top: 2px solid #DDE3EA; padding-top: 34px; display: flex; justify-content: space-between; align-items: center; font-size: 22px; color: #5B6B7B }
.dark .foot { border-color: #2C4C69; color: #C9D6E2 }
.foot img { height: 56px }
.tk { font-size: 44px; line-height: 1.35; margin-top: 50px }
.tk2 { font-size: 36px; line-height: 1.4; color: #C9D6E2; margin-top: 50px }
.gaw { position: absolute; left: 96px; right: 96px; bottom: 110px; border-top: 2px solid #2C4C69; padding-top: 34px; font-size: 21px; line-height: 1.5; color: #C9D6E2 }
"""
GAW = ("General advice warning: this is general information only and does not take into account your "
       "objectives, financial situation or needs. Consider whether it is appropriate for you and read the "
       "relevant Product Disclosure Statement before making any decision. [Licensee and authorised "
       "representative details to be confirmed by JD before posting.]")

def foot(src, dark=False):
    logo = "logo-rev-sm.png" if dark else "logo-full-sm.png"
    return f'<div class="foot"><img src="{logo}"><span>{e(src)}</span></div>'

def slide(s, i):
    t = s["type"]
    if t == "cover":
        return (f'<section class="s dark"><img class="logo" src="logo-rev-sm.png"><div class="kick">{e(s["kicker"])}</div>'
                f'<h1>{e(s["line1"])}<br><span class="hl">{e(s["line2"])}</span></h1><div class="sub">{e(s["sub"])}</div>'
                f'<div class="bar"></div><div class="circle"></div><div class="swipe">{e(s["swipe"])} &rarr;</div>'
                f'<div class="foot" style="border-color:#2C4C69;color:#C9D6E2"><span>Legacy Risk Advice</span><span>General information only</span></div></section>')
    if t == "point":
        call = f'<div class="call">{md(s["callout"])}</div>' if s.get("callout") else ""
        lis = "".join(f"<li>{md(b)}</li>" for b in s["bullets"])
        return (f'<section class="s light"><div class="kick">{i:02d} · {e(s["kicker"])}</div><h2>{e(s["title"])}</h2>'
                f'<ul>{lis}</ul>{call}{foot(s.get("source", "General information only"))}</section>')
    if t == "check":
        lis = "".join(f"<li>{md(b)}</li>" for b in s["items"])
        return (f'<section class="s light"><div class="kick">{i:02d} · {e(s["kicker"])}</div><h2>{e(s["title"])}</h2>'
                f'<ol>{lis}</ol>{foot("General information only")}</section>')
    if t == "takeaway":
        return (f'<section class="s dark"><img class="logo" src="logo-rev-sm.png"><div class="kick">The takeaway</div>'
                f'<h2 style="font-size:76px">{e(s["title"])}</h2><div class="tk">{e(s["body"])}</div>'
                f'<div class="tk2">{e(s["cta"])}</div><div class="gaw">{e(GAW)}</div></section>')
    raise ValueError(t)

def build(c):
    n, body = 0, []
    for s in c["slides"]:
        if s["type"] in ("point", "check"): n += 1
        body.append(slide(s, n))
    doc = (f'<!doctype html><html><head><meta charset="utf-8"><title>{e(c["title"])}</title>'
           '<link href="https://fonts.googleapis.com/css2?family=Montserrat:wght@600;700;800&family=Inter:wght@400;700&display=block" rel="stylesheet">'
           f'<style>{CSS}</style></head><body>{"".join(body)}</body></html>')
    h = HERE / f'{c["slug"]}.html'; h.write_text(doc, encoding="utf-8")
    pdf = OUT / f'{c["title"]} - LinkedIn carousel.pdf'
    subprocess.run([EDGE, "--headless=new", "--disable-gpu", f"--user-data-dir={HERE / ('edgeprof_' + c['slug'])}", "--no-pdf-header-footer", "--virtual-time-budget=8000",
                    f"--print-to-pdf={pdf}", h.as_uri()], check=True, capture_output=True, timeout=120)
    for _ in range(60):
        if pdf.exists() and pdf.stat().st_size > 0: break
        time.sleep(0.5)
    print("built" if pdf.exists() else "FAILED", pdf.name)

if __name__ == "__main__":
    data = json.loads((HERE / "carousels.json").read_text(encoding="utf-8"))
    only = sys.argv[1:]
    for c in data:
        if not only or c["slug"] in only: build(c)
