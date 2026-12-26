// Standalone styles. Native disclosure controls stay usable when scripting is disabled.
export const reviewStyles = `
:root {
  color-scheme:light;
  --paper:#f5f6f3;--ink:#132d2c;--muted:#49615e;--line:#d5dfdb;--green:#10664e;
  --mono:"SFMono-Regular",Consolas,"Liberation Mono",monospace;
  font:16px/1.48 "Segoe UI",system-ui,-apple-system,BlinkMacSystemFont,sans-serif;
  -webkit-font-smoothing:antialiased;font-variant-numeric:tabular-nums;
  background:var(--paper);color:var(--ink);overflow-wrap:anywhere
}
* {box-sizing:border-box}
body,p,h1,h2,h3,dl,dt,dd,ul {margin:0}
.frame {width:min(1012px,calc(100% - 64px));margin:auto}
.ic {display:block;flex:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;fill:none}
.symbols {position:absolute;width:0;height:0;overflow:hidden}
.pass {--accent:#0b6a4c}
.fail {--accent:#a72f26}
.unknown {--accent:#4d539a}
.skip {--accent:#526376}
.skip-link:not(:focus),.column {clip-path:inset(50%);width:1px;height:1px;position:absolute;overflow:hidden;white-space:nowrap}
.skip-link:focus {position:fixed;top:6px;left:6px;padding:12px;background:white;color:var(--ink);z-index:1}
:focus-visible {outline:3px solid #1579be;outline-offset:3px}
main:focus {outline:0}
header,.brand,h1,.metric dd,.state,.gesture,.section-heading,.caption,footer,.marks,.warning,.score {
  display:flex;align-items:center;gap:8px
}
header,.section-heading {justify-content:space-between}
header {padding:18px 0;border-bottom:1px solid var(--line)}
.brand {font-size:22px;font-weight:700;letter-spacing:-.9px;gap:11px}
#print {
  display:none;align-items:center;gap:7px;color:inherit;font:inherit;font-size:13px;font-weight:600;
  min-height:38px;padding:8px 13px;border-radius:8px;background:white;border:1px solid var(--line);cursor:pointer
}
.interactive #print {display:flex}
#print:hover {background:#f8fff9;border-color:#8cb7aa}
main {margin-top:24px}
.eyebrow {font:600 12px/1.5 var(--mono);letter-spacing:.7px;color:var(--green);text-transform:uppercase}
h1 {font-size:clamp(28px,2.8vw,36px);font-weight:670;letter-spacing:-1px;line-height:1.17;gap:10px;margin:7px 0 19px;text-wrap:balance}
h1 .ic {color:var(--accent)}
.finding {color:#36524e;margin:-9px 0 18px;font-weight:520;font-size:16px}
h2 {font-size:18px;letter-spacing:-.25px;font-weight:650}
.metrics {
  display:grid;grid-template-columns:repeat(2,minmax(0,1fr));padding:20px 0;
  background:#133e39;color:white;border-radius:14px
}
.metric {padding:0 24px}
.metric + .metric {border-inline-start:1px solid #54736e}
.metric dt {font-size:13px;line-height:1.4;font-weight:650;color:#d4ebe4}
.metric dd {flex-wrap:wrap;padding-top:5px;align-items:baseline;font-size:15px;gap:3px 10px}
.number {font-size:34px;font-weight:670;letter-spacing:-.8px;line-height:1.1}
.number span {color:#d4ebe4;font-size:22px;font-weight:550}
.metric .info {font-size:13px;color:#d4ebe4;gap:2px 18px;margin-top:3px}
.audit .metrics {display:block}
.audit .metric {display:grid;grid-template-columns:1fr auto;gap:0 18px}
.audit .metric dt {grid-column:1/-1}
.audit .metric .info {align-self:center}
.warning {padding:14px 18px;background:#fff1ca;color:#764100;border:1px solid #e9d399;border-radius:10px;margin-top:14px;align-items:flex-start;font-size:15px;font-weight:550}
.warning .ic {margin-top:2px}
.notes {margin:18px 0 0;padding:0 16px;border-inline-start:3px solid #848ccb}
.notes h2 {font-size:16px}
ul {padding-inline-start:18px}
.notes ul {margin-top:4px;font-size:14px;color:#364f4e}
.notes li + li,.observation li + li {margin-top:3px}
.section-heading {margin:23px 0 10px;flex-wrap:wrap;gap:3px}
.section-heading p {font-size:13px;color:var(--muted)}
.table {border:1px solid var(--line);border-radius:13px;overflow:hidden;background:white}
.grid {
  display:grid;column-gap:12px;align-items:center;padding:14px 18px;
  grid-template-columns:minmax(186px,1.3fr) repeat(2,minmax(0,1fr)) minmax(0,1.1fr) 16px
}
.audit .grid {grid-template-columns:minmax(186px,1.3fr) repeat(2,minmax(0,1fr)) 16px}
.labels {background:#fafbfa;color:var(--muted);font-size:12px;font-weight:600;padding-block:10px}
details {border-top:1px solid var(--line)}
summary {cursor:pointer;list-style:none;min-height:60px;font-size:14px}
summary::-webkit-details-marker {display:none}
summary::marker {display:none}
summary:focus-visible {outline-offset:-3px}
summary:hover {background:#f6faf8}
details[open] summary {background:#ebf5ef;box-shadow:inset 3px 0 #12785a}
summary>.ic {color:var(--muted);transform:rotate(-90deg)}
details[open] summary>.ic {transform:none}
.gesture {font-weight:630}
.gesture .ic {color:var(--green)}
.score {flex-wrap:wrap;gap:3px 9px}
.score b {font:600 14px/1.4 var(--mono)}
.marks {gap:2px}
.marks span,.state {color:var(--accent)}
.state {font-size:13px;font-weight:630;line-height:1.35;gap:6px}
.body {padding:0 18px}
.trial {padding:13px 0 18px}
.trial + .trial {border-top:1px dashed var(--line)}
h3 {font-size:14px;margin:0 0 8px;font-weight:640}
.trial-gaps {color:#4d539a;font-size:13px;margin:-3px 0 9px}
.pair {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
.audit .pair {display:block}
.observation {background:#f6f8f7;border-radius:9px;padding:13px 15px;font-size:13px;color:var(--muted)}
.caption {flex-wrap:wrap;margin-bottom:6px;gap:5px 14px;font-weight:650;color:var(--ink);font-size:14px}
.observation ul {margin-top:7px;color:var(--ink);font-weight:520}
footer {align-items:flex-start;margin:18px 0 25px;font-size:13px;line-height:1.55;color:var(--muted)}
footer .ic {margin-top:2px}
@media screen and (max-width:910px) {
  .frame {width:calc(100% - 40px)}
  .grid {column-gap:8px;padding-inline:15px}
  .metric {padding-inline:17px}
  .metric .info {column-gap:11px}
  .marks {gap:1px}
  .marks .ic {width:14px;height:14px}
}
@media screen and (max-width:775px) {
  .frame {width:calc(100% - 28px)}
  header {padding:13px 0}
  main {margin-top:18px}
  .brand {font-size:20px;gap:8px}
  .brand svg {width:32px;height:32px}
  #print {min-height:44px}
  h1 {font-size:26px;margin:6px 0 15px;letter-spacing:-.65px;align-items:flex-start;gap:7px}
  h1 .ic {width:25px;height:25px;margin-top:3px}
  .finding {font-size:14px;margin:-5px 0 14px}
  .metrics {padding:15px 0;border-radius:11px}
  .metric {padding-inline:14px}
  .metric .info {font-size:12px}
  .metric dd {font-size:13px}
  .number {font-size:29px}
  .number span {font-size:20px}
  .audit .metric {display:block}
  .section-heading {margin:18px 0 9px}
  .warning {padding:12px;font-size:14px}
  .notes {padding:0 12px;margin-top:15px}
  .table {border-radius:10px}
  .grid,.audit .grid {grid-template-columns:minmax(0,1fr) minmax(0,1fr) 16px;gap:9px 8px;padding:13px}
  .labels {display:none}
  details:first-of-type {border-top:0}
  .gesture {font-size:13px;gap:5px}
  .state {font-size:12px;gap:4px}
  summary .state {grid-column:2;grid-row:1;justify-content:flex-end;text-align:right}
  summary>.ic {grid-column:3;grid-row:1}
  .column {display:inline;position:static;clip-path:none;width:auto;height:auto;font-size:12px;color:var(--muted)}
  .score {gap:3px 7px}
  .score b {font-size:13px}
  .audit .score {grid-column:1/3}
  .body {padding:0 13px}
  .trial {padding-bottom:13px}
  .observation {padding:12px}
  .caption {font-size:13px}
}
@media screen and (max-width:570px) {
  .metric dd {display:block}
  .number {display:block;margin-bottom:3px}
  .metric .info {display:grid}
  .audit .metric .info,.audit .metric dd {display:flex}
  .compare .marks {display:none}
  .pair {grid-template-columns:minmax(0,1fr);gap:6px}
  .column,.score b {font-size:12px}
  .table .gesture {grid-column:1/3}
  summary .state {grid-column:1/4;grid-row:3;text-align:left;justify-content:flex-start}
  .grid,.audit .grid {row-gap:5px}
  .metric {padding-inline:12px}
  .section-heading {display:block}
}
@media(forced-colors:active) {
  .observation,.metrics,.warning,details[open] summary {outline:1px solid CanvasText;outline-offset:-1px}
}
@page {margin:12mm}
@media print {
  :root {background:white;font-size:13px;print-color-adjust:exact;-webkit-print-color-adjust:exact}
  .frame {width:100%}
  header {padding:0 0 6px}
  .brand {font-size:18px}
  .brand svg {width:28px;height:28px}
  .interactive #print,summary>.ic,.marks,.skip-link {display:none}
  main {margin-top:8px}
  h1 {font-size:22px;margin:4px 0 10px}
  h1 .ic {height:22px;width:22px}
  .finding {font-size:13px;margin:-3px 0 9px}
  .metrics {padding:7px 0;background:white;border:1px solid var(--line)}
  .metric {padding-inline:12px;color:var(--ink)}
  .metric + .metric {border-color:var(--line)}
  .metric dd,.metric dt,.number span,.metric .info {color:var(--ink);font-size:12px}
  .metric dd {padding-top:0}
  .number {font-size:22px}
  .section-heading {margin:12px 0 6px;break-after:avoid}
  .table {overflow:visible}
  details::details-content {content-visibility:visible}
  .grid,.audit .grid {padding:6px 12px;gap:7px}
  .grid {grid-template-columns:1.45fr .75fr .75fr 1.25fr}
  .audit .grid {grid-template-columns:1.4fr 1fr 1fr}
  summary {min-height:0;font-size:12px}
  summary,.labels,h3 {break-after:avoid}
  details summary {box-shadow:none}
  .trial {break-inside:avoid;padding:6px 0}
  .trial h3 {margin-bottom:4px}
  .body {padding:0 12px}
  .warning,.notes {break-inside:avoid;padding:6px 12px}
  .warning,.notes ul,.state,.score b,h3,.caption,.trial-gaps {font-size:12px}
  .pair {gap:8px}
  .observation {font-size:11px;padding:8px 10px;border:1px solid var(--line)}
  .caption {margin:0 0 3px}
  footer {break-inside:avoid;font-size:11px;margin:9px 0 0}
}
`;
