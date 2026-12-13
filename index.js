export class Node {
    constructor(type) {
        this.type = type;
        this.children = [];
    }

    append(child) {
        this.children.push(child);
        return this;
    }
}

export class TextNode extends Node {
    constructor(value = "") {
        super("text");
        this.value = value;
    }
}

export class BoldNode extends Node {
    constructor() {
        super("bold");
    }
}

export class ItalicNode extends Node {
    constructor() {
        super("italic");
    }
}

export class BoldItalicNode extends Node {
    constructor() {
        super("bold-italic");
    }
}

export class RootNode extends Node {
    constructor() {
        super("root");
    }
}

/**
 * YouTube rejects "<" and ">" in descriptions.
 * Handled cases, in this order:
 *  <https://…>   → https://…   (Markdown autolink)
 *  <br>, <br/>   → line break
 *  <b>, </div>…  → removed     (HTML tags)
 *  "> " at the start of a line → removed (Markdown blockquote, including "> > ")
 *  any remaining < or >        → removed
 */
export const AngleBrackets = {
    count: (text) => (text.match(/[<>]/g) ?? []).length,

    strip(text) {
        return text
            .replace(/<(https?:\/\/[^\s<>]+)>/gi, "$1")
            .replace(/<br\s*\/?>/gi, "\n")
            .replace(/<\/?[a-z][^<>]*>/gi, "")
            .replace(/^[ \t]*(?:>[ \t]?)+/gm, "")
            .replace(/[<>]/g, "");
    },
};


export class MarkdownParser {
    /**
     * Inline priority: ***…*** → bold-italic, **…** → bold, *…* → italic.
     * [^\n] : un segment ne peut jamais traverser un saut de ligne.
     */
    static PATTERN = /(\*\*\*([^\n]+?)\*\*\*|\*\*([^\n]+?)\*\*|\*([^\n]+?)\*)/g;

    /** Puce de liste : "* ", "- " ou "+ " en début de ligne (indentation permise). */
    static BULLET = /^(\s*)[*+-]\s+(.*)$/;

    static BULLET_CHAR = "•";

    #trimContent;

    constructor({ trimContent = true } = {}) {
        this.#trimContent = trimContent;
    }

    parse(text) {
        const root = new RootNode();
        if (!text) return root;

        text.split(/\r?\n/).forEach((line, i) => {
            if (i > 0) root.append(new TextNode("\n"));

            const bullet = line.match(MarkdownParser.BULLET);
            if (bullet) {
                root.append(new TextNode(`${bullet[1]}${MarkdownParser.BULLET_CHAR} `));
                line = bullet[2];
            }

            this.#parseInline(line, root);
        });

        return root;
    }

    #parseInline(text, root) {
        if (!text) return;

        let lastIndex = 0;
        const pattern = new RegExp(
            MarkdownParser.PATTERN.source,
            MarkdownParser.PATTERN.flags
        );

        for (const match of text.matchAll(pattern)) {
            const fullMatch = match[0];
            const start = match.index;

            if (start > lastIndex) {
                root.append(new TextNode(text.slice(lastIndex, start)));
            }

            let content = match[2] ?? match[3] ?? match[4] ?? "";
            if (this.#trimContent) content = content.trim();

            if (content.length === 0) {
                lastIndex = start + fullMatch.length;
                continue;
            }

            let node;
            if (fullMatch.startsWith("***")) node = new BoldItalicNode();
            else if (fullMatch.startsWith("**")) node = new BoldNode();
            else node = new ItalicNode();

            node.append(new TextNode(content));
            root.append(node);

            lastIndex = start + fullMatch.length;
        }

        if (lastIndex < text.length) {
            root.append(new TextNode(text.slice(lastIndex)));
        }
    }
}
/**
 * Serializes the AST into YouTube description syntax:
 * bold         → *text*
 * italic       → _text_
 * bold-italic  → *_text_*
 */
export class YouTubeSerializer {
    static OPEN_RUN = /(?:^|\s)([(\[«“{]+)$/;
    static CLOSE_RUN = /^[)\]»”}.,;:!?…]+/;

    #mode;
    #space;

    constructor({ spacingMode = "absorb", spaceChar = " " } = {}) {
        this.#mode = spacingMode;
        this.#space = spaceChar;
    }

    serialize(node) {
        if (node.type !== "root") return this.#format(node);

        const kids = node.children;
        let out = "";
        let skip = 0;

        kids.forEach((child, i) => {
            if (child.type === "text") {
                out += child.value.slice(skip);
                skip = 0;
                return;
            }

            const next = kids[i + 1];
            let before = "";
            let after = "";

            if (this.#mode === "absorb") {
                const open = out.match(YouTubeSerializer.OPEN_RUN);
                if (open) {
                    before = open[1];
                    out = out.slice(0, -before.length);
                }

                if (next?.type === "text") {
                    const close = next.value.match(YouTubeSerializer.CLOSE_RUN);
                    if (close) {
                        after = close[0];
                        skip = after.length;
                    }
                }
            }

            // before
            if (out && !/\s$/.test(out)) out += this.#space;

            out += this.#format(child, before, after);

            // after
            if (next) {
                const rest = next.type === "text" ? next.value.slice(skip) : "x";
                if (rest && !/^\s/.test(rest)) out += this.#space;
            }
        });

        return out;
    }

    #format(node, before = "", after = "") {
        const inner = before + this.#inner(node) + after;
        switch (node.type) {
            case "bold":        return `*${inner}*`;
            case "italic":      return `_${inner}_`;
            case "bold-italic": return `*_${inner}_*`;
            case "text":        return node.value;
            default:            return "";
        }
    }

    #inner(node) {
        return node.children.map((c) => this.#format(c)).join("");
    }
}

/**
 * Serializes the AST into safe HTML for the live Markdown preview.
 * Uses the same tree as the YouTube conversion so both stay in sync.
 */
export class HtmlPreviewSerializer {
    serialize(node) {
        switch (node.type) {
            case "root":
                return node.children.map((c) => this.serialize(c)).join("");

            case "text":
                return this.#escape(node.value).replace(/\n/g, "<br>");

            case "bold":
                return `<strong>${this.#inner(node)}</strong>`;

            case "italic":
                return `<em>${this.#inner(node)}</em>`;

            case "bold-italic":
                return `<strong><em>${this.#inner(node)}</em></strong>`;

            default:
                return "";
        }
    }

    #inner(node) {
        return node.children.map((c) => this.serialize(c)).join("");
    }

    #escape(text) {
        return text
            .replaceAll("&", "&amp;")
            .replaceAll("<", "&lt;")
            .replaceAll(">", "&gt;")
            .replaceAll('"', "&quot;")
            .replaceAll("'", "&#39;");
    }
}

export class MarkdownToYouTube {
    #parser;
    #youtubeSerializer;
    #htmlSerializer;
    #stripAngles;

    constructor(options = {}) {
        this.#parser = new MarkdownParser(options);
        this.#youtubeSerializer = new YouTubeSerializer(options);
        this.#htmlSerializer = new HtmlPreviewSerializer();
        this.#stripAngles = options.stripAngleBrackets ?? false;
    }

    convert(text) {
        const tree = this.#parser.parse(text);

        let result = this.#youtubeSerializer.serialize(tree);
        const angleBrackets = AngleBrackets.count(result);
        if (this.#stripAngles) result = AngleBrackets.strip(result);

        return {
            tree,
            result,
            htmlPreview: this.#htmlSerializer.serialize(tree),
            warnings: { angleBrackets },
        };
    }

    /**
     * Debug helper: pretty-print the AST.
     */
    treeToString(node, indent = 0) {
        const pad = "  ".repeat(indent);

        if (node.type === "text") {
            return `${pad}Text("${node.value.replace(/\n/g, "\\n")}")`;
        }

        const children = node.children
            .map((c) => this.treeToString(c, indent + 1))
            .join("\n");

        return `${pad}${node.type}${children ? "\n" + children : ""}`;
    }
}