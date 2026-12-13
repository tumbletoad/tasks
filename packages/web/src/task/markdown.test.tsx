// The task's Markdown: untrusted text becomes React elements of a small allow-list, raw
// HTML shows as text, and a link opens only through an allowed scheme, with no opener and no
// referrer. Rendered to markup by React itself, so what is checked is what the page would draw.
// A version's Changes draws what came in <ins> and what went in <del>, each named for a screen
// reader, and never opens an address that went.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { Session, type SessionValue } from "../context.ts";
import type { EntryFile } from "../files/files.ts";
import { I18n } from "../i18n/intl.tsx";
import { Markdown } from "./markdown.tsx";

const html = (text: string) => renderToStaticMarkup(<Markdown text={text} />);

/** Every element name in the markup. */
const tags = (markup: string) => [...markup.matchAll(/<([a-z0-9]+)[\s>/]/gu)].map((m) => m[1]);

const ALLOWED = new Set([
  "div",
  "p",
  "br",
  "strong",
  "em",
  "code",
  "pre",
  "ul",
  "ol",
  "li",
  "blockquote",
  "a",
]);

/** Payloads of a common XSS suite, as they might arrive in an email, a ticket or a note. */
const PAYLOADS = [
  "<script>alert(1)</script>",
  '<img src=x onerror="alert(1)">',
  "<svg onload=alert(1)>",
  '<iframe src="https://evil.example"></iframe>',
  '<a href="javascript:alert(1)">x</a>',
  "[click](javascript:alert(1))",
  "[click](JAVASCRIPT:alert(1))",
  "[click](data:text/html,<script>alert(1)</script>)",
  "[click](vbscript:msgbox(1))",
  "[click](file:///etc/passwd)",
  "[t3](t3://thread/1)",
  "```\n<script>alert(1)</script>\n```",
  "**<b onmouseover=alert(1)>bold</b>**",
  '<style>body{display:none}</style><div style="position:fixed">x</div>',
  "‮evil‬ <scr<script>ipt>",
];

describe("[A5.3.26.web.markdown] task Markdown is elements of an allow-list, never HTML", () => {
  test("formatting: paragraphs and their line breaks, strong lines, lists, quotes, code, emphasis", () => {
    const out = html(
      "# Plan\nFirst line\nsecond line\n\n- one **bold**\n- two _em_ and `code`\n\n1. a\n2. b\n\n> quoted\n\n```\nconst x = 1;\n```",
    );
    expect(out).toContain("<p><strong>Plan</strong></p>");
    expect(out).toContain("<p>First line<br/>second line</p>");
    expect(out).toContain(
      "<ul><li>one <strong>bold</strong></li><li>two <em>em</em> and <code>code</code></li></ul>",
    );
    expect(out).toContain("<ol><li>a</li><li>b</li></ol>");
    expect(out).toContain("<blockquote><p>quoted</p></blockquote>");
    expect(out).toContain("<pre><code>const x = 1;</code></pre>");
    // Underscores inside words are not emphasis (CommonMark): snake_case and a__b__c stay.
    expect(html("snake_case_name, a__b__c and __bold__")).toContain(
      "snake_case_name, a__b__c and <strong>bold</strong>",
    );
    expect(tags(out).every((tag) => ALLOWED.has(tag ?? ""))).toBe(true);
  });

  test("links: https, http and mailto open in a new tab with no opener; every other scheme is text", () => {
    const out = html(
      "See [the ticket](https://tickets.example/LUM-212) and https://docs.example/a/b. Mail [Ana](mailto:ana@example.com).",
    );
    expect(out).toContain(
      '<a href="https://tickets.example/LUM-212" target="_blank" rel="noopener noreferrer"',
    );
    expect(out).toContain('href="https://docs.example/a/b"');
    // The sentence's full stop is not part of a bare link.
    expect(out).toContain("https://docs.example/a/b</a>.");
    expect(out).toContain('href="mailto:ana@example.com"');
    for (const scheme of ["javascript:", "data:", "vbscript:", "file:", "t3:"]) {
      expect(html(`[x](${scheme}whatever)`)).not.toContain("<a");
    }
  });

  test("long runs of spaces, marks and brackets parse in linear time", () => {
    // Untrusted text must not stall the page: each of these took minutes or more with a pattern
    // that could split one run of spaces between two quantifiers.
    const run = " ".repeat(20_000);
    const inputs = [
      `# a${run}b`,
      `# a${run}#${run}b`,
      `#${run}`,
      `## ${"#".repeat(20_000)}a`,
      `> a${run}b`,
      `- a${run}b`,
      `1. a${run}b`,
      `a${run}\n${run}b`,
      "**".repeat(10_000),
      "[".repeat(10_000),
      "[a](".repeat(5_000),
      `http://${".".repeat(20_000)} `,
      "_a ".repeat(10_000),
    ];
    for (const input of inputs) expect(html(input).length).toBeGreaterThan(0);
    expect(html("## Plan ##")).toBe(
      '<div dir="auto" data-md=""><p><strong>Plan</strong></p></div>',
    );
    expect(html("# C#")).toContain("<strong>C#</strong>");
    expect(html("#  ")).toContain("<p><strong></strong></p>");
  });

  test.each(PAYLOADS)(
    "payload %#: nothing but allowed elements, no handler, no blocked scheme",
    (payload) => {
      const out = html(payload);
      expect(tags(out).every((tag) => ALLOWED.has(tag ?? ""))).toBe(true);
      expect(out).not.toMatch(/<[a-z]+[^>]*\son[a-z]+=/iu);
      expect(out).not.toMatch(/href="(?:javascript|data|vbscript|file|t3):/iu);
      // Escaped text holds no "<": every "<" in the markup opens a real element.
      expect(out).not.toMatch(/<[^>]*\s(?:style|src)=/iu);
      expect(out).toContain("&lt;".repeat(payload.includes("<") ? 1 : 0));
    },
  );
});

describe("[A5.3.26.web.markdown.lists] a list keeps the numbers its writer gave it", () => {
  const list = (text: string) =>
    html(text).replace(/^<div dir="auto" data-md="">(.*)<\/div>$/su, "$1");

  test("a step appended to a checklist after a blank line is its next item", () => {
    expect(list("1. Run the tests.\n2. Tell Tom.\n\n3. Pay with a test card.")).toBe(
      "<ol><li>Run the tests.</li><li>Tell Tom.</li><li>Pay with a test card.</li></ol>",
    );
  });

  test("a list that starts at 3 is numbered from 3", () => {
    expect(list("3. Place a test order.\n4. Tell Tom.")).toBe(
      '<ol start="3"><li>Place a test order.</li><li>Tell Tom.</li></ol>',
    );
  });

  test("a paragraph between two lists parts them, and each keeps its numbers", () => {
    expect(list("1. Run the tests.\n\nThen, in the morning:\n\n2. Release.")).toBe(
      '<ol><li>Run the tests.</li></ol><p>Then, in the morning:</p><ol start="2"><li>Release.</li></ol>',
    );
  });

  test("bullets parted by blank lines are one list, and numbers after bullets are another", () => {
    expect(list("- Milk\n\n\n- Bread\n\n1. Pay.\n")).toBe(
      "<ul><li>Milk</li><li>Bread</li></ul><ol><li>Pay.</li></ol>",
    );
  });
});

describe("[A5.3.26.web.markdown.flow] a text wrapped at a fixed width flows; lines a person broke keep their breaks", () => {
  test("an agent's paragraph wrapped at 78 characters reads as one paragraph", () => {
    expect(
      html(
        "The export keeps rows up to the fold and drops the ones below it, so a report\nthat runs past the fold loses its totals. Ana asked for the totals to move to\nthe top.",
      ),
    ).toContain(
      "<p>The export keeps rows up to the fold and drops the ones below it, so a report that runs past the fold loses its totals. Ana asked for the totals to move to the top.</p>",
    );
  });

  test("a list item wrapped onto an indented second line flows, its neighbours as they are", () => {
    expect(
      html(
        "- Move the totals to the top of the export so that a report running past the\n  fold keeps them.\n- Ask Ana",
      ),
    ).toContain(
      "<ul><li>Move the totals to the top of the export so that a report running past the fold keeps them.</li><li>Ask Ana</li></ul>",
    );
  });

  test("an address, a list of things on short lines and a poem-like block keep every break", () => {
    expect(html("Ana Reyes\nKeizersgracht 12\n1015 CS Amsterdam")).toContain(
      "<p>Ana Reyes<br/>Keizersgracht 12<br/>1015 CS Amsterdam</p>",
    );
    expect(html("Call Ana about the invoice\nBook the van for Friday\nflour\nsugar")).toContain(
      "<p>Call Ana about the invoice<br/>Book the van for Friday<br/>flour<br/>sugar</p>",
    );
    expect(
      html("The rain on the shed roof\nkeeps time with the kettle\nand nobody minds the leak"),
    ).toContain(
      "<p>The rain on the shed roof<br/>keeps time with the kettle<br/>and nobody minds the leak</p>",
    );
  });

  test("long lines that each end a sentence keep their breaks", () => {
    const said =
      "I talked to the supplier and the parts arrive on Tuesday, maybe on Wednesday.\nWe need to tell the client before Friday, and ask them about the second order!\nShall I write to them?";
    expect(html(said)).toContain(
      "<p>I talked to the supplier and the parts arrive on Tuesday, maybe on Wednesday.<br/>We need to tell the client before Friday, and ask them about the second order!<br/>Shall I write to them?</p>",
    );
  });

  test("two spaces or a backslash at a line's end is a break the writer meant, also in a paragraph that flows", () => {
    const out = html(
      "The export keeps rows up to the fold and drops the ones below it, so a report\nthat runs past the fold loses its totals, which Ana wants at the top now.  \nSigned off by Ana\\\nand by Ben",
    );
    expect(out).toContain(
      "<p>The export keeps rows up to the fold and drops the ones below it, so a report that runs past the fold loses its totals, which Ana wants at the top now.  <br/>Signed off by Ana<br/>and by Ben</p>",
    );
  });
});

/** The markup of the change from `before` to `text`. */
/** No service: a picture is drawn as it is before its bytes are read. */
const OFFLINE = {} as SessionValue;

const changes = (before: string, text: string, files?: readonly EntryFile[]) => {
  const drawn = (
    <I18n>
      <Markdown text={text} before={before} headings files={files} />
    </I18n>
  );
  return renderToStaticMarkup(
    files === undefined ? drawn : <Session value={OFFLINE}>{drawn}</Session>,
  );
};

const picture = (id: string, name: string): EntryFile => ({
  id,
  name,
  type: "image/png",
  size: 1000,
});
const DRAFT = picture("at_000000000000000000000draft", "draft.png");
const FINAL = picture("at_000000000000000000000final", "final.png");

/** The text inside each <del> and each <ins>, its tags and what a screen reader hears left out. */
const marks = (markup: string) =>
  [...markup.matchAll(/<(del|ins)>(.*?)<\/\1>/gu)].map(
    ([, tag, inner]) =>
      `${tag === "del" ? "-" : "+"}${(inner ?? "")
        .replace(/<span class="visually-hidden">[^<]*<\/span>/gu, "")
        .replace(/<br\/>/gu, "\n")
        .replace(/<img[^>]*alt="([^"]*)"[^>]*>/gu, "[$1]")
        .replace(/<[^>]+>/gu, "")}`,
  );

describe("[A5.pages.web.changes] a change drawn in place: what came, what went, named for a screen reader", () => {
  test("a word replaced, a block that came and one that went, each block marked for its bar", () => {
    const out = changes("# Plan (6 min)\n\nOld note.", "# Plan (8 min)\n\nNew words here.");
    expect(out).toContain(
      '<h2 data-change="changed">Plan (<del><span class="visually-hidden">removed: </span>6</del><ins><span class="visually-hidden">added: </span>8</ins> min)</h2>',
    );
    expect(out).toContain(
      '<p data-change="removed"><del><span class="visually-hidden">removed: </span>Old note.</del></p>',
    );
    expect(out).toContain(
      '<p data-change="added"><ins><span class="visually-hidden">added: </span>New words here.</ins></p>',
    );
  });

  test("an item that went leaves the numbers of the words after the change", () => {
    const out = changes(
      "1. Run the tests.\n2. Release.\n3. Tell Tom.",
      "1. Run the tests.\n2. Tell Tom.",
    );
    expect(out).toContain('<li value="1">Run the tests.</li>');
    expect(out).toContain('<li data-change="removed">');
    expect(out).toContain('<li value="2">Tell Tom.</li>');
  });

  test("an item appended after a blank line is the only change, with its writer's number", () => {
    const list = "3. Place a test order.\n4. Tell Tom.";
    const out = changes(list, `${list}\n\n5. Pay with a test card.`);
    expect(out).toContain('<li value="4">Tell Tom.</li>');
    expect(out).toContain('<li data-change="added" value="5">');
    expect(out.match(/data-change/gu)).toHaveLength(1);
  });

  test("a link whose address changed names both addresses, and only the new one opens", () => {
    const out = changes(
      "See [the export](https://old.example/stock) first.",
      "See [the export](https://new.example/stock) first.",
    );
    expect(out).toContain("(https://old.example/stock)");
    expect(out).toContain("(https://new.example/stock)");
    expect(out).not.toContain('href="https://old.example/stock"');
    expect(out).toContain('href="https://new.example/stock"');
    const gone = changes("Read [it](https://old.example/a).\n\nKeep.", "Keep.");
    expect(gone).not.toContain("<a ");
  });

  test("a picture or a link's address swapped inside bold shows what went and what came", () => {
    const bold = (file: EntryFile) => `Use **![plan](attachment:${file.id})** today.`;
    const swapped = changes(bold(DRAFT), bold(FINAL), [DRAFT, FINAL]);
    expect(marks(swapped)).toEqual(["-draft.png · 1 KB", "+final.png · 1 KB"]);
    expect(swapped).toContain('<del><span class="visually-hidden">removed: </span><strong>');
    expect(
      marks(changes(bold(DRAFT), `**![plan](attachment:${FINAL.id})**`, [DRAFT, FINAL])),
    ).toEqual(["-Use draft.png · 1 KB today.", "+final.png · 1 KB"]);
    const guide = (url: string) => `Read **[Guide](${url})** first.`;
    expect(marks(changes(guide("https://old.example"), guide("https://new.example")))).toEqual([
      "-Guide (https://old.example)",
      "+Guide (https://new.example)",
    ]);
    // The whole paragraph replaced: the address still shows on each side.
    expect(
      marks(changes(guide("https://old.example"), "**[Guide](https://new.example)** now.")),
    ).toEqual(["-Read Guide (https://old.example) first.", "+Guide (https://new.example) now."]);
  });

  test("a line joined or split, or code spaced anew, shows the old block and the new one", () => {
    expect(marks(changes("Call today", "Call\ntoday"))).toEqual(["-Call today", "+Call\ntoday"]);
    expect(marks(changes("Call\ntoday", "Call today"))).toEqual(["-Call\ntoday", "+Call today"]);
    expect(marks(changes("```\na  b\n```", "```\na    b\n```"))).toEqual(["-a  b", "+a    b"]);
  });

  test("only spacing changed, or nothing, says so; a long unchanged run folds behind one button", () => {
    const spacing = "Only spacing, line breaks or list numbers changed.";
    expect(changes("One  line.", "One line.")).toContain(spacing);
    expect(changes("4. Tell Tom.", "5. Tell Tom.")).toContain(spacing);
    expect(changes("One line.", "One line.")).toContain("The words did not change.");
    const kept = ["A.", "B.", "C.", "D.", "E."].join("\n\n");
    const out = changes(kept, `${kept}\n\nF.`);
    expect(out).toContain(">Show unchanged text</button>");
    expect(out).not.toContain("<p>A.</p>");
    expect(out).toContain("<p>E.</p>");
  });
});
