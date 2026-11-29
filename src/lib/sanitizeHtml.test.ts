import { describe, expect, it } from "vitest";
import { sanitizeHtml } from "./sanitizeHtml";

describe("sanitizeHtml", () => {
  it("preserves safe markdown formatting, tables, classes, and checkboxes", () => {
    const html = [
      "<h1>Title</h1>",
      '<p>Hello <strong>world</strong></p>',
      '<pre class="language-ts extra-class"><code class="language-ts bad">const x = 1;</code></pre>',
      '<table><thead><tr><th align="right">Size</th></tr></thead><tbody><tr><td align="center">10</td></tr></tbody></table>',
      '<input type="checkbox" checked disabled />',
    ].join("");

    const out = sanitizeHtml(html);
    expect(out).toContain("<h1>Title</h1>");
    expect(out).toContain("<strong>world</strong>");
    expect(out).toContain('<pre class="language-ts"><code class="language-ts">const x = 1;</code></pre>');
    expect(out).toContain('<th align="right">Size</th>');
    expect(out).toContain('<td align="center">10</td>');
    expect(out).toContain('type="checkbox"');
    expect(out).toContain("checked");
    expect(out).toContain("disabled");
  });

  it("strips dangerous elements, comments, handlers, and unsafe URLs", () => {
    const dirty = [
      "<!-- comment -->",
      "<script>alert(1)</script>",
      "<iframe src=\"https://evil.test\"></iframe>",
      "<svg onload=\"alert(1)\"><circle /></svg>",
      "<style>body{display:none}</style>",
      '<p onclick="evil()" style="color:red">Safe text</p>',
      '<input type="text" value="secret" />',
      '<a href="javascript:alert(1)" title="ok">bad</a>',
      '<a href="  java&#09;script:alert(1)">obfuscated</a>',
      '<a href="https://example.com/docs" title="docs">good</a>',
      '<a href="http://swiftfile.localhost/file?path=secret">local-link</a>',
      '<a href="https://swiftfile.localhost/file?path=secret">https-local</a>',
      '<a href="http://swiftfile.localhost:80/file?path=secret">port-local</a>',
      '<a href="http://swifticon.localhost/icon?path=C:\\Windows\\notepad.exe">icon-probe</a>',
      '<a href="/\\evil.com">slash-backslash</a>',
      '<img src="http://swiftfile.localhost/file?path=img.png" alt="pic" onerror="alert(1)" />',
      '<img src="http://swiftthumb.localhost/thumb?path=secret.png" alt="thumb-probe" />',
      '<img src="\\\\evil.com\\a.png" alt="unc-leak" />',
      '<img src="data:text/html,<script>1</script>" alt="badimg" />',
      "<custom-widget>kept text</custom-widget>",
    ].join("");

    const out = sanitizeHtml(dirty);
    expect(out).not.toContain("<script");
    expect(out).not.toContain("<iframe");
    expect(out).not.toContain("<svg");
    expect(out).not.toContain("<style");
    expect(out).not.toContain("comment");
    expect(out).not.toContain("onclick");
    expect(out).not.toContain("onerror");
    expect(out).not.toContain('type="text"');
    expect(out).not.toContain("javascript:");
    expect(out).not.toContain("swiftfile.localhost/file?path=secret");
    expect(out).not.toContain("swifticon.localhost");
    expect(out).not.toContain("swiftthumb.localhost");
    expect(out).not.toContain("evil.com");
    expect(out).toContain('<p>Safe text</p>');
    expect(out).toContain('<a href="https://example.com/docs" title="docs" rel="noopener noreferrer" target="_blank">good</a>');
    expect(out).toContain('<img src="http://swiftfile.localhost/file?path=img.png" alt="pic">');
    expect(out).toContain("kept text");
    expect(out).not.toContain("<custom-widget");
  });
});
