// The browser sizes the toolbar popup from its content, so popup widths must not depend on the viewport or parent.
const read = async name => {
  const url = new URL('../' + name, import.meta.url);
  if (url.protocol === 'file:') return (await import('node:fs/promises')).readFile(url, 'utf8');
  return (await fetch(url, {cache:'no-store'})).text();
};

export async function runPopupTests() {
  const [html, css] = await Promise.all([read('popup.html'), read('manager.css')]);
  const rule = selector => {
    const matches = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(match => match[1].trim() === selector);
    if (matches.length !== 1) throw new Error('expected one ' + selector + ' rule, found ' + matches.length);
    return Object.fromEntries(matches[0][2].split(';').filter(Boolean).map(item => item.split(':').map(part => part.trim())));
  };
  const cases = [
    ['popup root and body use the sizing classes', () => /<html[^>]*class="popup-root"/.test(html) && /<body[^>]*class="popup-body"/.test(html)],
    ...['.popup-root', '.popup-body'].map(selector => [selector + ' has a constant intrinsic width', () => {
      const style = rule(selector);
      return style.width === '320px' && style['min-width'] === '320px' && !/%|\d(?:d|s|l)?v(?:w|min|max|i)\b/.test(Object.values(style).join(' '));
    }]),
    ['popup padding is fixed', () => rule('.popup-body').padding === '16px']
  ];
  return cases.map(([name, check]) => {
    try { return check() ? {name, passed:true} : {name, passed:false, error:'assertion failed'}; }
    catch (error) { return {name, passed:false, error:String(error.message)}; }
  });
}
