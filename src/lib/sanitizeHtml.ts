const ALLOWED_TAGS = new Set([
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "p",
  "br",
  "hr",
  "blockquote",
  "pre",
  "code",
  "ul",
  "ol",
  "li",
  "table",
  "thead",
  "tbody",
  "tr",
  "th",
  "td",
  "strong",
  "b",
  "em",
  "i",
  "del",
  "s",
  "a",
  "img",
  "span",
  "div",
  "input",
  "sup",
  "sub",
]);

const BLOCKED_TAGS = new Set([
  "script",
  "style",
  "iframe",
  "object",
  "embed",
  "svg",
  "math",
  "form",
  "textarea",
  "button",
  "select",
  "option",
  "link",
  "meta",
  "base",
  "noscript",
]);

const BLOCKED_INTERNAL_HOSTS = new Set([
  "swifticon.localhost",
  "swiftthumb.localhost",
  "tauri.localhost",
  "ipc.localhost",
]);

function isSafeUrl(raw: string, allowMailto: boolean, allowSwiftfile: boolean): boolean {
  const compact = raw.replace(/[\u0000-\u0020]+/g, "");
  if (!compact) return false;
  if (compact.startsWith("//") || compact.startsWith("/\\") || compact.startsWith("\\")) {
    return false;
  }
  if (compact.startsWith("#")) return true;
  if (/^https?:/i.test(compact) && !/^https?:\/\//i.test(compact)) {
    return false;
  }

  let parsed: URL;
  try {
    parsed = new URL(compact, "https://swiftpane.invalid/");
  } catch {
    return false;
  }

  const protocol = parsed.protocol.toLowerCase();
  const host = parsed.hostname.toLowerCase();

  if (parsed.origin === "https://swiftpane.invalid") {
    return !/^[a-z][a-z0-9+.-]*:/i.test(compact);
  }
  if (protocol === "mailto:") {
    return allowMailto;
  }
  if (protocol !== "http:" && protocol !== "https:") {
    return false;
  }
  if (BLOCKED_INTERNAL_HOSTS.has(host) || host.endsWith(".tauri.localhost")) {
    return false;
  }
  if (host === "swiftfile.localhost") {
    return allowSwiftfile && protocol === "http:";
  }
  return true;
}

function sanitizeNodeChildren(parent: Node): void {
  const children = Array.from(parent.childNodes);
  for (const child of children) {
    if (child.nodeType === Node.COMMENT_NODE) {
      child.parentNode?.removeChild(child);
      continue;
    }
    if (child.nodeType !== Node.ELEMENT_NODE) {
      continue;
    }
    const el = child as HTMLElement;
    const tag = el.tagName.toLowerCase();

    if (BLOCKED_TAGS.has(tag)) {
      el.remove();
      continue;
    }

    sanitizeNodeChildren(el);

    if (!ALLOWED_TAGS.has(tag)) {
      const frag = el.ownerDocument.createDocumentFragment();
      while (el.firstChild) {
        frag.appendChild(el.firstChild);
      }
      el.replaceWith(frag);
      continue;
    }

    if (tag === "input" && el.getAttribute("type")?.toLowerCase() !== "checkbox") {
      el.remove();
      continue;
    }

    const attrs = Array.from(el.attributes);
    for (const attr of attrs) {
      const name = attr.name.toLowerCase();
      const val = attr.value;

      if (tag === "a") {
        if (name === "href" && isSafeUrl(val, true, false)) continue;
        if (name === "title") continue;
      } else if (tag === "img") {
        if (name === "src" && isSafeUrl(val, false, true)) continue;
        if (name === "alt" || name === "title") continue;
      } else if (tag === "input") {
        if (name === "type") {
          el.setAttribute("type", "checkbox");
          continue;
        }
        if (name === "checked" || name === "disabled") continue;
      } else if ((tag === "code" || tag === "pre") && name === "class") {
        const safeClasses = val
          .split(/\s+/)
          .filter((cls) => /^language-[a-z0-9_-]+$/i.test(cls));
        if (safeClasses.length > 0) {
          el.setAttribute("class", safeClasses.join(" "));
          continue;
        }
      } else if ((tag === "th" || tag === "td") && name === "align") {
        if (val === "left" || val === "center" || val === "right") continue;
      }

      el.removeAttribute(attr.name);
    }

    if (tag === "a" && el.hasAttribute("href")) {
      el.setAttribute("rel", "noopener noreferrer");
      el.setAttribute("target", "_blank");
    }
  }
}

export function sanitizeHtml(html: string): string {
  const doc = new DOMParser().parseFromString(html, "text/html");
  sanitizeNodeChildren(doc.body);
  return doc.body.innerHTML;
}
