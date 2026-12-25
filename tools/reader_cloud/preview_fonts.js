// Safari uses separate font and Fetch caches. Supply the original bytes to
// both the preview and CanvasKit for this one bootstrap only.
function previewFonts(faces) {
  const fallback = css => {
    const style = document.createElement("style");
    style.textContent = css;
    document.head.append(style);
  };
  if (!/AppleWebKit/.test(navigator.userAgent) ||
      /Chrome\/|Chromium\/|Edg\//.test(navigator.userAgent) ||
      !window.FontFace || !document.fonts ||
      navigator.connection?.saveData || matchMedia("(prefers-reduced-data: reduce)").matches) {
    fallback(faces.map(face => face.css).join("\n"));
    return;
  }
  const pending = new Map();
  window.tprPreviewFontsReady = Promise.all(faces.map(({url, css, family, style, weight}) => {
    const href = new URL(url, document.baseURI).href;
    const bytes = fetch(href).then(r => {
      if (!r.ok) throw Error("Font unavailable");
      return r.arrayBuffer();
    });
    pending.set(href, bytes);
    return bytes.then(data => {
      const face = new FontFace(family, data, {style, weight, display:"swap"});
      document.fonts.add(face);
      return face.loaded;
    }).catch(() => {
      pending.delete(href);
      fallback(css);
    });
  }));
  window.tprPreviewFonts = () => {
    const original = window.fetch;
    function reuse(input, options) {
      if (!options && typeof input === "string" && input.endsWith(".ttf")) {
        const href = new URL(input, document.baseURI).href;
        const bytes = pending.get(href);
        if (bytes) return bytes.then(
          data => new Response(data, {headers:{"Content-Type":"font/ttf"}}),
          () => original.call(window, input));
      }
      return original.call(window, input, options);
    }
    window.fetch = reuse;
    return () => {
      if (window.fetch === reuse) window.fetch = original;
      pending.clear();
      delete window.tprPreviewFonts;
      delete window.tprPreviewFontsReady;
    };
  };
}
module.exports = previewFonts;
