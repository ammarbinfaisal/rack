export interface MutationTotals {
  text: number
  attributes: number
  children: number
}

const demoStyles = `
  * { box-sizing: border-box; }
  html {
    background-color: #e9dcf8;
    background-image: radial-gradient(#bda1d8 .8px, transparent .8px),
      radial-gradient(ellipse at 50% 50%, #f9f1ff, #e7d6f9);
    background-size: 14px 14px, 100% 100%;
  }
  body {
    min-height: 100vh;
    margin: 0;
    display: grid;
    place-items: center;
    color: #2c204a;
    font: 15px system-ui, sans-serif;
  }
  .demo { display: grid; justify-items: center; gap: 12px; text-align: center; }
  .demo-label {
    color: #635082;
    font-size: 11px;
    font-weight: 750;
    letter-spacing: .15em;
    text-transform: uppercase;
  }
  .demo-value {
    font-size: 49px;
    line-height: 1.06;
    letter-spacing: -.07em;
    font-variant-numeric: tabular-nums;
  }
  .demo-actions { display: flex; flex-wrap: wrap; justify-content: center; gap: 7px; margin-top: 5px; }
  button, input {
    padding: 7px 14px;
    color: #372658;
    border: 1px solid #d2bdeb;
    border-radius: 6px;
    background: #f7efff;
    font: 650 13px system-ui, sans-serif;
  }
  button { min-height: 34px; min-width: 35px; cursor: pointer; }
  button:hover { background: #eedeff; }
  button:active { background: #d9bdf9; }
  :focus-visible { outline: 2px solid #8263af; outline-offset: 2px; }
`

export function previewDocument(browserCode: string, revision: number) {
  const serialized = JSON.stringify(browserCode).replaceAll('<', '\\u003c')
  return `<!doctype html>
    <meta charset="UTF-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; form-action 'none'; base-uri 'none'">
    <style>${demoStyles}</style>
    <main id="demo-root"></main>
    <script>
      const report = (type, details) => parent.postMessage({ source: 'rack-playground', type, revision: ${revision}, ...details }, '*')
      addEventListener('error', event => report('error', { error: event.message }))
      addEventListener('unhandledrejection', event => report('error', { error: String(event.reason) }))
      const javascript = document.createElement('script')
      javascript.textContent = ${serialized}
      document.body.append(javascript)
      requestAnimationFrame(() => {
        const counts = { text: 0, attributes: 0, children: 0 }
        const observer = new MutationObserver(records => {
          for (const record of records) {
            if (record.type === 'characterData') counts.text++
            if (record.type === 'attributes') counts.attributes++
            if (record.type === 'childList') counts.children++
          }
          report('mutations', { counts })
        })
        observer.observe(document.getElementById('demo-root'), {
          subtree: true, characterData: true, attributes: true, childList: true,
        })
        report('ready', { counts })
      })
    </script>`
}
