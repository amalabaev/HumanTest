// The demo runs straight from the CLI bundle. All page art, fonts and styles are local.
const style = `
:root {
  color-scheme: light;
  --ink: #153736; --muted: #566e6a; --paper: #f6f6ee; --line: #dce4dc;
  --pine: #124d42; --accent: #efaa71; --hint: #edf4ec;
  background: var(--paper); color: var(--ink); font: 16px/1.45 "Segoe UI", system-ui, sans-serif;
}
* {box-sizing:border-box}
[hidden] {display:none!important}
body {margin:0}
body.notebook {--paper:#f9f4ea;--ink:#302e4a;--muted:#69657b;--pine:#484269;--accent:#f9bd80;--line:#e4dfe4;--hint:#f4eee9;background:var(--paper);color:var(--ink)}
.shell {width:min(1168px,92vw);margin:auto}
a {color:var(--pine);text-underline-offset:4px}
header {background:var(--ink);color:var(--paper)}
.masthead,.brand,.space,.heading,.card-head,.heading-actions,button,.add-link,.identity {display:flex;align-items:center}
.masthead {justify-content:space-between;height:68px}
.brand {font:normal 25px/1.1 Georgia,serif;letter-spacing:-1px;gap:11px}
.brand svg {color:var(--accent);width:34px;height:34px}
.space {gap:10px;font-size:14px;letter-spacing:.2px}
.space svg {height:19px;width:19px;color:var(--accent)}
.heading {justify-content:space-between;gap:1.25rem;min-height:154px;padding:19px 0 22px}
.heading p {color:var(--muted);margin:.5rem 0 0;max-width:38rem;text-wrap:balance}
h1,h2,p {margin:0}
h1 {font:normal clamp(40px,4.1vw,58px)/1.08 Georgia,serif;letter-spacing:-.045em}
h2 {font-size:1.16rem;line-height:1.3;letter-spacing:-.025em;font-weight:630}
.illustration {width:205px;height:110px;margin-right:2.3%;flex:none}
.columns {display:grid;grid-template-columns:minmax(290px,36%) minmax(0,1fr);gap:22px;align-items:start}
.panel {border:1px solid var(--line);border-radius:19px;background:#fff;box-shadow:0 4px 20px -14px #20332932;min-width:0}
.editor {padding:25px 27px 18px}
.card-head {justify-content:space-between;gap:12px}
.editor h2 {margin-bottom:21px}
label {display:block;font-size:14px;font-weight:600;margin-bottom:6px}
input,textarea {
  display:block;width:100%;font:inherit;font-size:16px;line-height:1.4;color:var(--ink);
  padding:11px 13px;border:1px solid #82948b;border-radius:9px;margin-bottom:16px;background:#fefefd
}
.notebook input,.notebook textarea{border-color:#94899d}
input::placeholder,textarea::placeholder{color:#63766d;opacity:1}
.notebook input::placeholder,.notebook textarea::placeholder{color:#746881}
textarea {height:153px;resize:vertical;min-height:90px}
:focus-visible {outline:3px solid #087e75;outline-offset:3px}
.notebook :focus-visible {outline-color:#7e5ab4}
button,.add-link{
  background:var(--pine);color:white;border:1px solid transparent;border-radius:10px;
  justify-content:center;gap:9px;min-height:47px;padding:10px 17px;
  cursor:pointer;font:600 .96rem/1.3 "Segoe UI",system-ui,sans-serif;text-decoration:none
}
button {width:100%;margin-top:23px}
button:hover,.add-link:hover {filter:brightness(1.13)}
button:active,.add-link:active {filter:brightness(.95)}
button svg,.add-link svg {width:19px;height:19px;flex:none}
.status {display:block;min-height:1.5em;margin-top:10px;color:var(--pine);text-align:center;font-size:14px;line-height:1.5}
.status.error {color:#982d2c}
.catalogue {padding:25px 25px 18px}
.catalogue .card-head {margin-bottom:18px}
.count {color:var(--pine);background:var(--hint);font-size:14px;min-width:30px;line-height:1.4;padding:5px 11px;border-radius:18px;text-align:center;font-variant-numeric:tabular-nums}
table {border-collapse:collapse;width:100%;table-layout:fixed;text-align:left}
th,td {overflow-wrap:anywhere;vertical-align:middle}
thead th {font-size:13px;font-weight:500;color:var(--muted);padding:10px 5px;background:var(--hint)}
thead th:first-child {width:38%;padding-left:13px;border-radius:7px 0 0 7px}
thead th:last-child {width:20%;padding-right:10px;border-radius:0 7px 7px 0}
tbody tr + tr {border-top:1px solid var(--line)}
tbody th,td {padding:18px 5px;font-size:15px}
tbody td {color:var(--muted)}
tbody th {font-weight:600}
tbody th:first-child {padding-left:9px}
.identity {gap:10px}
.identity .name{min-width:0}
.avatar {display:grid;place-items:center;border-radius:50%;font-size:13px;font-weight:650;letter-spacing:.04em;flex:none;height:38px;width:38px;background:#fae0cb;color:#713f21}
tr:nth-child(3n+2) .avatar {background:#dfe7fa;color:#384674}
tr:nth-child(3n+3) .avatar {background:#cce8df;color:#244d46}
.notice {font-size:.96rem;line-height:1.6;background:#fff4dc;border-radius:10px;color:#74511e;padding:20px}
.wait {font-size:.96rem;color:var(--muted);padding:8px 5px}
.notes {list-style:none;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px;margin:0;padding:0 0 6px}
.notes li {min-width:0;border-radius:12px;padding:20px 18px;min-height:148px;background:#f9f0d4;overflow-wrap:anywhere}
.notes li:nth-child(3n+2) {background:#f0eaf8}
.notes li:nth-child(3n+3) {background:#e3f1e6}
.notes h3 {font-size:17px;font-weight:630;margin:0 0 6px;letter-spacing:-.025em}
.notes p {white-space:pre-wrap;font-size:.95rem;color:#4c4b5e;line-height:1.6}
footer {padding:20px 0 30px;color:var(--muted);font-size:13px}
@media(max-width:1050px) {
 .columns{gap:16px}.editor,.catalogue{padding:22px 18px 13px}
 .avatar{height:32px;width:32px;font-size:11px}.identity{gap:7px}
 tbody th,td{font-size:14px}.illustration{width:170px}
}
@media(max-width:860px) {
 .shell{width:min(94vw,740px)}.heading{min-height:128px;padding:24px 0}
 .illustration{width:140px;height:85px}
 .columns{grid-template-columns:minmax(282px,40%) minmax(0,1fr)}
 .notes{grid-template-columns:1fr}
 table,tbody {display:block}
 thead{position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden}
 tbody tr {display:grid;grid-template-columns:minmax(0,1fr) minmax(0,32%);gap:4px}
 tbody th,tbody th:first-child,tbody td{padding:0;align-self:center}
 tbody th{grid-column:1;grid-row:1}.identity{gap:8px}
 tbody td:nth-child(2){grid-row:2;grid-column:1/-1;padding-left:40px}
 tbody td:last-child{grid-row:1;grid-column:2;text-align:right}
 tbody tr {padding:14px 0}
 .catalogue .card-head {margin-bottom:7px}
 .notebook .catalogue .card-head {margin-bottom:16px}
}
@media(max-width:680px) {
 .shell{width:min(92vw,540px)}.masthead{height:60px}.brand{font-size:22px;gap:8px}
 .brand svg{width:27px;height:27px}.space{font-size:13px;gap:6px}
 .heading{display:block;padding:22px 0;min-height:0}
 .heading p{font-size:15px}.illustration{display:none}
 .heading-actions{margin-top:15px}.add-link{width:100%}
 h1{font-size:clamp(34px,8.2vw,42px)}
 .columns{display:block}.editor+.catalogue{margin-top:16px}
 .editor,.catalogue{padding:20px 18px 12px;border-radius:15px}.editor h2{margin-bottom:16px}
 input,textarea{margin-bottom:12px}button{margin-top:19px}.status{margin-top:7px}
 .notes{grid-template-columns:1fr}.notes li{min-height:0}
}
@media(max-width:360px){.space svg{display:none}.space{font-size:12px}.brand{font-size:20px}}
@media(forced-colors:active){.panel,button,.add-link{border:1px solid ButtonText}}
`;

const logo = `<svg viewBox="0 0 40 40" fill="currentColor" aria-hidden="true">
  ${Array.from({ length: 10 }, (_, i) => '<ellipse cx="20" cy="9" rx="2.9" ry="8.7" transform="rotate(' + 36 * i + ' 20 20)"/>').join('')}
  <circle cx="20" cy="20" r="3.7"/>
</svg>`;

const building = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">
  <path d="M3 21V4h12v17M15 10h6v11M2 21h20M7 8h4M7 12h4M8 21v-5h2v5"/>
</svg>`;

export const plus = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 4v16M4 12h16"/></svg>`;

const paperArt = `<svg class="illustration" viewBox="0 0 210 115" aria-hidden="true">
  <g stroke="currentColor" stroke-width="2" fill="none" stroke-linejoin="round" stroke-linecap="round">
    <path fill="var(--accent)" d="M75 21 153 7l14 79-79 14z"/>
    <path fill="white" d="M44 38 140 25l10 70-97 12z"/>
    <path d="m83 58 43-6m-42 17 35-5m-58 23 69-9"/>
    <path fill="var(--accent)" d="M58 70c-2-10 12-13 15-3"/>
    <circle fill="var(--accent)" cx="64" cy="54" r="6"/>
    <path d="M165 100c-1-15 5-30 18-48"/>
    <path fill="var(--pine)" d="M178 60c-1-17 3-24 15-30 0 17-3 21-15 30ZM169 76c-2-10-6-13-14-18 0 10 4 15 14 18ZM166 90c9-13 17-16 30-14-7 11-15 15-30 14Z"/>
    <path d="M20 75h15m-7-7v14M38 21l-7-7m21 3-2-10M28 34l-10-2"/>
  </g>
</svg>`;

const sketchbook = `<svg class="illustration" viewBox="0 0 210 115" aria-hidden="true">
  <g stroke="currentColor" stroke-width="2" fill="none" stroke-linejoin="round" stroke-linecap="round">
    <g transform="rotate(-8 100 60)">
      <rect x="60" y="18" width="88" height="85" rx="4" fill="var(--pine)"/>
      <rect x="57" y="15" width="87" height="84" rx="4" fill="white"/>
      <path d="M73 9v12m18-12v12m18-12v12m18-12v12m-55 19h50M72 52h35M72 64h45M72 76h35"/>
    </g>
    <g transform="rotate(36 157 54)">
      <path fill="var(--accent)" d="M150 9h14v79l-7 15-7-15z"/>
      <path fill="white" d="M150 9h14v13h-14zM150 88h14l-7 15z"/>
      <path d="M157 22v66"/>
    </g>
    <path d="M21 70h14m-7-7v14M29 30l-8-3m17-9-5-9m140 71h15m-8-7v14"/>
  </g>
</svg>`;

export function layout(
  title: string,
  subtitle: string,
  content: string,
  options: {
    notes?: boolean;
    script?: string;
    action?: string;
    footer?: string;
  } = {},
): string {
  return `<!doctype html>
<html lang="fr"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<title>${title} · Maison Aster</title>
<style>${style}</style>
</head><body${options.notes ? ' class="notebook"' : ''}>
<header><div class="shell masthead">
  <div class="brand">${logo} Maison Aster</div><div class="space">${building}Espace équipe</div>
</div></header>
<main class="shell">
  <div class="heading">
    <div><h1>${title}</h1><p>${subtitle}</p></div>
    ${options.action ? '<div class="heading-actions">' + options.action + '</div>' : options.notes ? sketchbook : paperArt}
  </div>
  ${content}
</main>
<footer class="shell">${options.footer || ''}</footer>
${options.script ? '<script>' + options.script + '</script>' : ''}
</body></html>`;
}
