// Fonts present on Windows 10 and 11. Project fonts are added to this list at run time.
export const FONTS = ['MS Sans Serif', 'Tahoma', 'Arial', 'Verdana', 'Segoe UI', 'Trebuchet MS', 'Times New Roman', 'Georgia', 'Courier New', 'Consolas', 'Lucida Console', 'Comic Sans MS', 'Impact'];
export const fontName = (path) => path.split('/').pop().replace(/\.[^.]+$/, '');
export function fontCSS(f) {
  if (f === 'MS Sans Serif') return '"Microsoft Sans Serif", "MS Sans Serif", Tahoma, Arial, sans-serif';
  return `"${String(f).replace(/["\;]/g, '')}", Tahoma, sans-serif`;
}
/** Registers the .ttf/.otf/.woff files in Assets/Fonts under their file names. */
export function loadProjectFonts(paths, assetURL) {
  const css = paths.filter((p) => /^Assets\/Fonts\/.*\.(ttf|otf|woff2?)$/i.test(p))
    .map((p) => `@font-face{font-family:"${fontName(p).replace(/["\\]/g, '')}";src:url("${assetURL(p)}")}`).join('\n');
  let el = document.getElementById('nf-fonts');
  if (!el) { el = document.createElement('style'); el.id = 'nf-fonts'; document.head.append(el); }
  el.textContent = css;
}
