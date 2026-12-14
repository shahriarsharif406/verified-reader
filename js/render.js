// Draws a recognised document as real HTML (headings, paragraphs, lists) and exports it as a standalone page.

const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

export function wordNode(w) {
  const unsure = w.state === "unsure";
  const el = document.createElement(unsure ? "button" : "span");
  el.className = "w" + (unsure ? " unsure" : w.state === "fixed" || w.state === "confirmed" ? " checked" : "");
  el.dataset.id = String(w.id);
  el.textContent = w.text;
  if (unsure) {
    el.type = "button";
    el.setAttribute("aria-haspopup", "dialog");
    el.setAttribute("aria-label", `doubtful word: ${w.text}. Press to check it.`);
  } else if (w.state === "fixed" || w.state === "confirmed") {
    el.setAttribute("aria-label", `${w.text} (checked)`);
  }
  return el;
}

function fillWords(parent, words) {
  words.forEach((w, i) => {
    if (i) parent.appendChild(document.createTextNode(" "));
    parent.appendChild(wordNode(w));
  });
}

/** headingBase: the heading level used for the page's own top heading (h2 inside the app). */
export function renderDoc(root, doc, { headingBase = 2 } = {}) {
  const hs = doc.elements.filter((e) => e.type === "heading").map((e) => e.level || 1);
  const minLevel = hs.length ? Math.min(...hs) : 1; // never skip a heading level
  root.textContent = "";
  for (const el of doc.elements) {
    if (el.type === "heading") {
      const lvl = Math.max(1, (el.level || 1) - (minLevel - 1));
      const h = document.createElement("h" + Math.min(6, headingBase + lvl - 1));
      fillWords(h, el.words);
      root.appendChild(h);
    } else if (el.type === "paragraph") {
      const p = document.createElement("p");
      fillWords(p, el.words);
      root.appendChild(p);
    } else if (el.type === "list") {
      const list = document.createElement(el.ordered ? "ol" : "ul");
      for (const item of el.items) {
        const li = document.createElement("li");
        fillWords(li, item);
        list.appendChild(li);
      }
      root.appendChild(list);
    }
  }
}

/** Swap one word's node after the person checked it. */
export function refreshWord(root, w) {
  const old = root.querySelector(`[data-id="${w.id}"]`);
  if (old) old.replaceWith(wordNode(w));
}

function wordsHtml(words) {
  return words
    .map((w) => (w.state === "unsure" ? `<mark title="The reader was not sure about this word">${esc(w.text)}</mark>` : esc(w.text)))
    .join(" ");
}

export function exportHTML(doc, title = "Page read with Verified Reader") {
  const body = doc.elements
    .map((el) => {
      if (el.type === "heading") return `<h${el.level || 1}>${wordsHtml(el.words)}</h${el.level || 1}>`;
      if (el.type === "paragraph") return `<p>${wordsHtml(el.words)}</p>`;
      const tag = el.ordered ? "ol" : "ul";
      return `<${tag}>${el.items.map((it) => `<li>${wordsHtml(it)}</li>`).join("")}</${tag}>`;
    })
    .join("\n");
  const left = doc.words.filter((w) => w.state === "unsure").length;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>
  body { font-family: Verdana, Arial, sans-serif; font-size: 1.25rem; line-height: 1.75; background: #fff8e1; color: #1e1a2b; margin: 0; padding: 1.5rem; }
  main { max-width: 42rem; margin: 0 auto; }
  h1, h2 { line-height: 1.3; }
  mark { background: #ffd6c9; color: #1e1a2b; border-bottom: 3px solid #d63a14; padding: 0 .15em; }
  .note { font-size: 1rem; border-left: 6px solid #5b3df5; padding: .25rem .75rem; margin-bottom: 1.5rem; background: #fff; }
</style>
</head>
<body>
<main>
<p class="note">Read with Verified Reader on your own device. ${left ? `${left} word${left === 1 ? " is" : "s are"} marked because the reader was not sure what ${left === 1 ? "it says" : "they say"}. Check ${left === 1 ? "it" : "them"} against the original.` : "No doubtful words were left when this page was saved."}</p>
${body}
</main>
</body>
</html>`;
}
